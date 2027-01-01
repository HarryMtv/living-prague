#!/usr/bin/env python3
"""Bake Prague's Noise Map dataset from IPR Praha's 2024/2025 surface-transport noise map (EKOLA)
plus Ruzyně airport noise zones and designated quiet areas.

Usage:
  python3 cities/prague/bake/noise.py [--out <path>] [--cache <path>] [--city <path>] [--refresh] [--water <path>]

Python 3 standard library only. Fetches official public CC BY ArcGIS layers:
  day      mp.iprpraha.cz/.../HM_CUR_HM_EKOLA_DEN_P/FeatureServer/0   db_lo/db_hi -> band midpoint dB (6:00–22:00)
  night    mp.iprpraha.cz/.../HM_CUR_HM_EKOLA_NOC_P/FeatureServer/0   db_lo/db_hi -> band midpoint dB (22:00–6:00)
  airport  gp-dc.iprpraha.cz/.../hluk_ovzdusi/MapServer/5             Ochranné hlukové zóny letiště Ruzyně -> flags bit 1
  quiet    gp-dc.iprpraha.cz/.../hluk_ovzdusi/MapServer/6             Tiché oblasti -> flags bit 2
Rasterizes polygons onto a 200 m regular grid by row-scanline intersection, trims to non-zero
bounds, embeds the Vltava water mask (crime_water.json), and writes data.json atomically.
"""
from __future__ import annotations

import argparse
import json
import math
import os
import sys
import urllib.parse
import urllib.request
from datetime import date
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
DEFAULT_CITY = Path(__file__).resolve().parents[1] / "city.json"
DEFAULT_OUT = REPO / "cities" / "prague" / "static" / "city" / "noise" / "data.json"
DEFAULT_CACHE = REPO / ".geo" / "prague" / "noise_cache.json"
DEFAULT_WATER = Path(__file__).resolve().parent / "crime_water.json"

EKOLA_BASE = "https://mp.iprpraha.cz/arcgis/rest/services/Hosted"
LIMITY_BASE = "https://gp-dc.iprpraha.cz/arcgis/rest/services/app_limity_v2/hluk_ovzdusi/MapServer"
CELL_M = 200.0
SOURCE = "IPR Praha"
PERIOD = "2024"
USER_AGENT = "living-prague-noise-bake/1.0"

# (kind, layer_url, out_fields, maxAllowableOffset)
SOURCES = [
    ("day", f"{EKOLA_BASE}/HM_CUR_HM_EKOLA_DEN_P/FeatureServer/0", "db_lo,db_hi", "0.0004"),
    ("night", f"{EKOLA_BASE}/HM_CUR_HM_EKOLA_NOC_P/FeatureServer/0", "db_lo,db_hi", "0.0004"),
    ("airport", f"{LIMITY_BASE}/5", "LEVEL_,HLUKZONA", "0.0002"),
    ("quiet", f"{LIMITY_BASE}/6", "NAZEV", "0.0002"),
]


def projection(center_lat: float):
    """Mirrors shared/geo.ts (and tools/bake/geo.py) local metric frame."""
    p = math.radians(center_lat)
    m_lat = 111132.954 - 559.822 * math.cos(2 * p) + 1.175 * math.cos(4 * p)
    m_lon = 111412.84 * math.cos(p) - 93.5 * math.cos(3 * p) + 0.118 * math.cos(5 * p)
    return m_lat, m_lon


def query_layer(layer_url: str, params: dict) -> dict:
    url = f"{layer_url}/query?" + urllib.parse.urlencode({**params, "f": "json"})
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=120) as r:
        d = json.load(r)
    if isinstance(d, dict) and "error" in d:
        raise RuntimeError(f"ArcGIS error from {layer_url}: {d.get('error')}")
    return d


def layer_oids(layer_url: str) -> list[int]:
    d = query_layer(layer_url, {"where": "1=1", "returnIdsOnly": "true"})
    return [int(o) for o in (d.get("objectIds") or [])]


def fetch_feature(layer_url: str, oid: int, fields: str, offset: str):
    d = query_layer(
        layer_url,
        {
            "objectIds": str(oid),
            "outFields": fields,
            "returnGeometry": "true",
            "outSR": "4326",
            "geometryPrecision": "5",
            "maxAllowableOffset": offset,
        },
    )
    feats = d.get("features") or []
    return feats[0] if feats else None


def write_cache(cache_path: Path, cache: dict) -> None:
    try:
        cache_path.parent.mkdir(parents=True, exist_ok=True)
        tmp = cache_path.with_suffix(cache_path.suffix + ".part")
        tmp.write_text(json.dumps(cache, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        os.replace(tmp, cache_path)
    except Exception as exc:
        print(f"noise.py: could not write cache: {exc}", file=sys.stderr)


def load_features(cache_path: Path, refresh: bool) -> dict:
    cache: dict = {"v": 2, "fetched": date.today().isoformat(), "features": {}}
    if not refresh and cache_path.exists():
        try:
            c = json.loads(cache_path.read_text(encoding="utf-8"))
            if c.get("v") == 2 and isinstance(c.get("features"), dict):
                cache["features"] = c["features"]
        except Exception as exc:
            print(f"noise.py: ignoring unreadable cache: {exc}", file=sys.stderr)
    feats = cache["features"]
    for kind, layer_url, fields, offset in SOURCES:
        missing = []
        for oid in layer_oids(layer_url):
            key = f"{kind}:{oid}"
            if refresh or key not in feats:
                missing.append((oid, key))
        if not missing:
            continue
        for oid, key in missing:
            print(f"noise.py: fetching {kind} feature {oid}", file=sys.stderr)
            feat = fetch_feature(layer_url, oid, fields, offset)
            if feat is not None:
                feats[key] = feat
        write_cache(cache_path, cache)
    return feats


def load_water(path: Path):
    """Optional river/lake mask (512-grid run-length rows) extracted from Prague's baked ground tiles."""
    if not path.exists():
        return None
    try:
        w = json.loads(path.read_text(encoding="utf-8"))
        if w.get("v") != 1:
            return None
        box = w.get("box")
        size = w.get("size")
        runs = w.get("runs")
        if not (isinstance(box, list) and len(box) == 4 and all(isinstance(v, (int, float)) for v in box)):
            return None
        if not (box[2] > box[0] and box[3] > box[1]):
            return None
        if not (isinstance(size, int) and 8 <= size <= 2048):
            return None
        if not isinstance(runs, list) or not runs:
            return None
        clean = []
        for r in runs:
            if isinstance(r, list) and len(r) == 3 and all(isinstance(v, int) for v in r):
                y, x0, x1 = r
                if 0 <= y < size and 0 <= x0 <= x1 < size:
                    clean.append([y, x0, x1])
        if not clean:
            return None
        return {"v": 1, "box": box, "size": size, "runs": clean}
    except Exception as exc:
        print(f"noise.py: ignoring unreadable water mask: {exc}", file=sys.stderr)
        return None


def rasterize_rings(rings: list, m_lat: float, m_lon: float, lat0: float, lon0: float, cb) -> None:
    """Row-scanline fill: call cb(cx, cz) for every 200 m cell whose centre is inside the projected rings."""
    buckets: dict[int, list] = {}
    for ring in rings:
        pts = []
        for pt in ring:
            if len(pt) < 2:
                continue
            pts.append(((pt[0] - lon0) * m_lon, -(pt[1] - lat0) * m_lat))
        n = len(pts)
        if n < 3:
            continue
        for i in range(n):
            x1, z1 = pts[i]
            x2, z2 = pts[(i + 1) % n]
            if z1 == z2:
                continue
            zlo, zhi = (z1, z2) if z1 < z2 else (z2, z1)
            # rows whose centre z = (cz + 0.5) * CELL_M lies in [zlo, zhi)
            r0 = math.ceil(zlo / CELL_M - 0.5)
            r1 = math.ceil(zhi / CELL_M - 0.5) - 1
            if r1 < r0:
                continue
            edge = (x1, z1, x2, z2)
            for r in range(r0, r1 + 1):
                bucket = buckets.get(r)
                if bucket is None:
                    buckets[r] = [edge]
                else:
                    bucket.append(edge)
    for cz, edges in buckets.items():
        zc = (cz + 0.5) * CELL_M
        xs = []
        for x1, z1, x2, z2 in edges:
            if (z1 <= zc < z2) or (z2 <= zc < z1):
                xs.append(x1 + (zc - z1) * (x2 - x1) / (z2 - z1))
        if not xs:
            continue
        xs.sort()
        for i in range(0, len(xs) - 1, 2):
            xa, xb = xs[i], xs[i + 1]
            if xb <= xa:
                continue
            c0 = math.ceil(xa / CELL_M - 0.5)
            c1 = math.floor(xb / CELL_M - 0.5)
            for cx in range(c0, c1 + 1):
                cb(cx, cz)


def band_value(attrs: dict):
    lo = attrs.get("db_lo") if attrs.get("db_lo") is not None else attrs.get("DB_LO")
    hi = attrs.get("db_hi") if attrs.get("db_hi") is not None else attrs.get("DB_HI")
    if lo is None or hi is None:
        return None
    try:
        v = int(round((float(lo) + float(hi)) / 2.0))
    except (TypeError, ValueError):
        return None
    return v if v > 0 else None


def bake(out_path: Path, cache_path: Path, city_path: Path, refresh: bool, water_path: Path) -> dict:
    city = json.loads(city_path.read_text(encoding="utf-8"))
    lat0 = float(city["center"]["lat"])
    lon0 = float(city["center"]["lon"])
    m_lat, m_lon = projection(lat0)

    feats = load_features(cache_path, refresh)
    day: dict[tuple[int, int], int] = {}
    night: dict[tuple[int, int], int] = {}
    flags: dict[tuple[int, int], int] = {}

    for key, feat in feats.items():
        kind = key.split(":", 1)[0]
        attrs = feat.get("attributes") or {}
        rings = (feat.get("geometry") or {}).get("rings") or []
        if not rings:
            continue
        if kind in ("day", "night"):
            value = band_value(attrs)
            if value is None:
                continue
            target = day if kind == "day" else night

            def cb(cx, cz, target=target, value=value):
                k = (cx, cz)
                prev = target.get(k, 0)
                if value > prev:
                    target[k] = value

            rasterize_rings(rings, m_lat, m_lon, lat0, lon0, cb)
        elif kind in ("airport", "quiet"):
            bit = 1 if kind == "airport" else 2

            def cb(cx, cz, bit=bit):
                k = (cx, cz)
                flags[k] = flags.get(k, 0) | bit

            rasterize_rings(rings, m_lat, m_lon, lat0, lon0, cb)

    keys = set(day) | set(night) | set(flags)
    if not keys:
        raise SystemExit("noise.py: no noise polygons intersected the grid")
    min_cx = min(k[0] for k in keys)
    max_cx = max(k[0] for k in keys)
    min_cz = min(k[1] for k in keys)
    max_cz = max(k[1] for k in keys)
    cols = max_cx - min_cx + 1
    rows = max_cz - min_cz + 1

    def dense(src: dict) -> list:
        arr = [0] * (cols * rows)
        for (cx, cz), v in src.items():
            if min_cx <= cx <= max_cx and min_cz <= cz <= max_cz:
                arr[(cz - min_cz) * cols + (cx - min_cx)] = v
        return arr

    bounds = [min_cx * CELL_M, min_cz * CELL_M, (max_cx + 1) * CELL_M, (max_cz + 1) * CELL_M]
    water = load_water(water_path)
    data = {
        "v": 1,
        "bounds": bounds,
        "cols": cols,
        "rows": rows,
        "cellM": int(CELL_M),
        "source": SOURCE,
        "period": PERIOD,
        "day": dense(day),
        "night": dense(night),
        "flags": dense(flags),
    }
    if water:
        data["water"] = water

    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = out_path.with_suffix(out_path.suffix + ".part")
    tmp.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    os.replace(tmp, out_path)

    print(
        f"noise.py: {cols}x{rows} cells ({len(day)} day / {len(night)} night / {len(flags)} flagged), "
        f"{out_path.stat().st_size} bytes -> {out_path}"
    )
    return data


def main() -> None:
    ap = argparse.ArgumentParser(description="Bake Prague Noise Map data.json")
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT, help="output data.json")
    ap.add_argument("--cache", type=Path, default=DEFAULT_CACHE, help="raw feature cache JSON")
    ap.add_argument("--city", type=Path, default=DEFAULT_CITY, help="city.json")
    ap.add_argument("--refresh", action="store_true", help="refetch every feature from the ArcGIS service")
    ap.add_argument("--water", type=Path, default=DEFAULT_WATER, help="optional river/lake mask JSON")
    args = ap.parse_args()
    bake(args.out, args.cache, args.city, args.refresh, args.water)


if __name__ == "__main__":
    main()
