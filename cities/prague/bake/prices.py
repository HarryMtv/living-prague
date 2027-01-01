#!/usr/bin/env python3
"""Bake Prague's Land Prices dataset from IPR Praha's Cenová mapa stavebních pozemků.

Usage:
  python3 cities/prague/bake/prices.py [--input <geojson|gpkg|zip>] [--url <arcgis-layer-url>]
                                       [--out <path>] [--cache <path>] [--city <path>]
                                       [--year <YYYY>] [--refresh] [--water <path>]

Python 3 standard library only. Defaults to the public ArcGIS Online mirror of IPR Praha's
SED_CenovaMapa_p (2021 edition, 9,447 polygons / 6,607 valued). Supports a newer official e-výdej
export via --input (GeoJSON, GeoPackage or ZIP containing either). Rasterizes building-plot
valuations (CZK/m²) onto a 200 m regular grid by row-scanline intersection, computes p05..p98
percentiles over valued cells, embeds the Vltava water mask and writes data.json atomically.
"""
from __future__ import annotations

import argparse
import json
import math
import os
import sqlite3
import struct
import sys
import tempfile
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
DEFAULT_CITY = Path(__file__).resolve().parents[1] / "city.json"
DEFAULT_OUT = REPO / "cities" / "prague" / "static" / "city" / "prices" / "data.json"
DEFAULT_CACHE = REPO / ".geo" / "prague" / "prices_cache.json"
DEFAULT_WATER = Path(__file__).resolve().parent / "crime_water.json"
DEFAULT_URL = "https://services1.arcgis.com/LPm07959azIAvFRD/arcgis/rest/services/JSTM_Cenova_mapa/FeatureServer/0"
DEFAULT_YEAR = 2021
CELL_M = 200.0
SOURCE = "IPR Praha (Cenová mapa)"
CURRENCY = "CZK"
PRICE_ATTRS = ("CenaP", "CenaNum", "CENA", "cena", "price")
USER_AGENT = "living-prague-prices-bake/1.0"


def projection(center_lat: float):
    """Mirrors shared/geo.ts (and tools/bake/geo.py) local metric frame."""
    p = math.radians(center_lat)
    m_lat = 111132.954 - 559.822 * math.cos(2 * p) + 1.175 * math.cos(4 * p)
    m_lon = 111412.84 * math.cos(p) - 93.5 * math.cos(3 * p) + 0.118 * math.cos(5 * p)
    return m_lat, m_lon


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
        print(f"prices.py: ignoring unreadable water mask: {exc}", file=sys.stderr)
        return None


def to_price(v):
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return float(v) if math.isfinite(v) and v > 0 else None
    if isinstance(v, str):
        s = v.strip().replace(" ", "").replace("\u00a0", "").replace(",", ".")
        try:
            x = float(s)
        except ValueError:
            return None
        return x if math.isfinite(x) and x > 0 else None
    return None


def extract_price(props: dict):
    if not isinstance(props, dict):
        return None
    for key in PRICE_ATTRS:
        if key in props:
            p = to_price(props[key])
            if p is not None:
                return p
    low = {str(k).lower(): v for k, v in props.items()}
    for key in PRICE_ATTRS:
        lk = key.lower()
        if lk in low:
            p = to_price(low[lk])
            if p is not None:
                return p
    return None


def geojson_rings(geom) -> list:
    if not isinstance(geom, dict):
        return []
    t = geom.get("type")
    c = geom.get("coordinates")
    if t == "Polygon" and isinstance(c, list):
        return [r for r in c if isinstance(r, list)]
    if t == "MultiPolygon" and isinstance(c, list):
        rings = []
        for poly in c:
            if isinstance(poly, list):
                rings.extend(r for r in poly if isinstance(r, list))
        return rings
    return []


def load_geojson_obj(obj) -> list:
    feats = obj.get("features") if isinstance(obj, dict) else None
    if not isinstance(feats, list):
        raise SystemExit("prices.py: GeoJSON has no features list")
    items = []
    for f in feats:
        if not isinstance(f, dict):
            continue
        price = extract_price(f.get("properties") or {})
        if price is None:
            continue
        rings = geojson_rings(f.get("geometry"))
        if rings:
            items.append((price, rings))
    return items


def _wkb_rings(buf: bytes, pos: int, endian: str):
    """Parse one WKB Polygon/MultiPolygon geometry starting at `pos`; returns (rings, new_pos)."""
    order = buf[pos]
    pos += 1
    e = "<" if order == 1 else ">"
    gtype = struct.unpack_from(e + "I", buf, pos)[0]
    pos += 4
    base = gtype % 1000
    dims_code = gtype // 1000
    extra = 0 if dims_code == 0 else (2 if dims_code == 3 else 1)
    if base == 3:  # Polygon
        nrings = struct.unpack_from(e + "I", buf, pos)[0]
        pos += 4
        rings = []
        for _ in range(nrings):
            npts = struct.unpack_from(e + "I", buf, pos)[0]
            pos += 4
            pts = []
            for _ in range(npts):
                x, y = struct.unpack_from(e + "dd", buf, pos)
                pos += 16 + 8 * extra
                pts.append((x, y))
            rings.append(pts)
        return rings, pos
    if base == 6:  # MultiPolygon
        npolys = struct.unpack_from(e + "I", buf, pos)[0]
        pos += 4
        rings = []
        for _ in range(npolys):
            sub, pos = _wkb_rings(buf, pos, e)
            rings.extend(sub)
        return rings, pos
    raise ValueError(f"unsupported WKB geometry type {gtype}")


def gpkg_blob_rings(blob: bytes) -> list:
    if not blob or len(blob) < 8 or blob[0:2] != b"GP":
        return []
    flags = blob[3]
    # OGC GeoPackage binary header: bit 0 = little-endian header, bit 4 (0x10) = empty geometry,
    # bits 1-3 = envelope indicator.
    if flags & 0x10:  # empty geometry
        return []
    header_order = "<" if (flags & 0x01) else ">"
    env_code = (flags >> 1) & 7
    env_doubles = (0, 4, 6, 6, 8)[env_code] if env_code <= 4 else 0
    pos = 8 + 8 * env_doubles  # magic(2)+version(1)+flags(1)+srs_id(4)+envelope
    try:
        rings, _ = _wkb_rings(blob, pos, header_order)
        return rings
    except Exception:
        return []


def load_gpkg(path: Path) -> list:
    # as_uri() percent-encodes reserved characters (#, ?, %) so SQLite URI parsing cannot truncate the path
    con = sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True)
    try:
        tables = []
        try:
            rows = con.execute("SELECT table_name, column_name FROM gpkg_geometry_columns").fetchall()
            for t, col in rows:
                tables.append((t, col))
        except sqlite3.Error:
            pass
        if not tables:
            for (name,) in con.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall():
                if name.startswith("gpkg_") or name.startswith("sqlite_"):
                    continue
                qt = str(name).replace('"', '""')
                cols = [r[1] for r in con.execute(f'PRAGMA table_info("{qt}")').fetchall()]
                gcols = [c for c in cols if "geom" in c.lower()]
                if gcols:
                    tables.append((name, gcols[0]))
        items = []
        for table, gcol in tables:
            qt = str(table).replace('"', '""')
            qg = str(gcol).replace('"', '""')
            cols = [r[1] for r in con.execute(f'PRAGMA table_info("{qt}")').fetchall()]
            price_col = None
            for want in PRICE_ATTRS:
                for c in cols:
                    if c == want:
                        price_col = c
                        break
                if price_col:
                    break
            if not price_col:
                low = {str(c).lower(): c for c in cols}
                for want in PRICE_ATTRS:
                    if want.lower() in low:
                        price_col = low[want.lower()]
                        break
            if not price_col:
                continue
            qp = str(price_col).replace('"', '""')
            for gblob, raw in con.execute(f'SELECT "{qg}", "{qp}" FROM "{qt}"'):
                price = to_price(raw)
                if price is None:
                    continue
                rings = gpkg_blob_rings(gblob if isinstance(gblob, (bytes, bytearray)) else b"")
                if rings:
                    items.append((price, rings))
        return items
    finally:
        con.close()


def load_input(path: Path) -> list:
    suf = path.suffix.lower()
    if suf == ".zip":
        with zipfile.ZipFile(path) as z:
            names = [n for n in z.namelist() if not n.endswith("/")]
            gpkg = next((n for n in names if n.lower().endswith(".gpkg")), None)
            if gpkg:
                data = z.read(gpkg)
                with tempfile.NamedTemporaryFile(suffix=".gpkg", delete=False) as tf:
                    tf.write(data)
                    tmp = Path(tf.name)
                try:
                    return load_gpkg(tmp)
                finally:
                    try:
                        tmp.unlink()
                    except OSError:
                        pass
            jsons = [n for n in names if n.lower().endswith((".geojson", ".json"))]
            jsons.sort(key=lambda n: (0 if ("cen" in n.lower() or "price" in n.lower()) else 1, n))
            if jsons:
                return load_geojson_obj(json.loads(z.read(jsons[0]).decode("utf-8-sig")))
            raise SystemExit("prices.py: zip contains neither .gpkg nor .geojson")
    if suf == ".gpkg":
        return load_gpkg(path)
    if suf in (".geojson", ".json"):
        return load_geojson_obj(json.loads(path.read_text(encoding="utf-8-sig")))
    raise SystemExit(f"prices.py: unsupported input format {path.suffix!r} (use GeoJSON, GPKG or ZIP)")


def arcgis_items(url: str, cache_path: Path, refresh: bool) -> list:
    raw_feats = None
    if not refresh and cache_path.exists():
        try:
            c = json.loads(cache_path.read_text(encoding="utf-8"))
            if c.get("v") == 1 and c.get("url") == url and isinstance(c.get("features"), list) and c["features"]:
                raw_feats = c["features"]
        except Exception as exc:
            print(f"prices.py: ignoring unreadable cache: {exc}", file=sys.stderr)
    if raw_feats is None:
        raw_feats = []
        offset = 0
        query_url = url.rstrip("/") + "/query"
        while True:
            params = {
                "where": "CenaP>0",
                "outFields": "CenaP,CENA",
                "returnGeometry": "true",
                "outSR": "4326",
                "geometryPrecision": "5",
                "maxAllowableOffset": "0.0002",
                "resultOffset": str(offset),
                "resultRecordCount": "1000",
                "f": "json",
            }
            req = urllib.request.Request(query_url + "?" + urllib.parse.urlencode(params), headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(req, timeout=120) as r:
                d = json.load(r)
            if isinstance(d, dict) and "error" in d:
                raise RuntimeError(f"ArcGIS error: {d.get('error')}")
            batch = d.get("features") or []
            raw_feats.extend(batch)
            if not d.get("exceededTransferLimit") or not batch:
                break
            offset += len(batch)
            if offset > 100000:
                raise RuntimeError("prices.py: too many features in ArcGIS layer")
        try:
            cache_path.parent.mkdir(parents=True, exist_ok=True)
            tmp = cache_path.with_suffix(cache_path.suffix + ".part")
            tmp.write_text(
                json.dumps({"v": 1, "url": url, "features": raw_feats}, ensure_ascii=False, separators=(",", ":")),
                encoding="utf-8",
            )
            os.replace(tmp, cache_path)
        except Exception as exc:
            print(f"prices.py: could not write cache: {exc}", file=sys.stderr)
    items = []
    for f in raw_feats:
        if not isinstance(f, dict):
            continue
        price = extract_price(f.get("attributes") or {})
        if price is None:
            continue
        rings = (f.get("geometry") or {}).get("rings") or []
        if rings:
            items.append((price, rings))
    return items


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


def percentile(sorted_vals: list, p: float) -> int:
    n = len(sorted_vals)
    if not n:
        return 0
    idx = min(n - 1, max(0, math.ceil(p * n) - 1))
    return int(sorted_vals[idx])


def bake(
    out_path: Path,
    cache_path: Path,
    city_path: Path,
    year: int,
    refresh: bool,
    water_path: Path,
    input_path: Path | None = None,
    url: str = DEFAULT_URL,
) -> dict:
    city = json.loads(city_path.read_text(encoding="utf-8"))
    lat0 = float(city["center"]["lat"])
    lon0 = float(city["center"]["lon"])
    m_lat, m_lon = projection(lat0)

    items = load_input(input_path) if input_path is not None else arcgis_items(url, cache_path, refresh)
    if not items:
        raise SystemExit("prices.py: no valued building-plot polygons found")

    sums: dict[tuple[int, int], float] = {}
    counts: dict[tuple[int, int], int] = {}
    for price, rings in items:

        def cb(cx, cz, price=price):
            k = (cx, cz)
            sums[k] = sums.get(k, 0.0) + price
            counts[k] = counts.get(k, 0) + 1

        rasterize_rings(rings, m_lat, m_lon, lat0, lon0, cb)

    if not sums:
        raise SystemExit("prices.py: no polygons intersected the 200 m grid")
    vals: dict[tuple[int, int], int] = {}
    for k, s in sums.items():
        c = counts.get(k, 0)
        if c <= 0:
            continue
        v = int(round(s / c))
        if v > 0:
            vals[k] = v
    if not vals:
        raise SystemExit("prices.py: all averaged valuations rounded to zero")

    min_cx = min(k[0] for k in vals)
    max_cx = max(k[0] for k in vals)
    min_cz = min(k[1] for k in vals)
    max_cz = max(k[1] for k in vals)
    cols = max_cx - min_cx + 1
    rows = max_cz - min_cz + 1
    price = [0] * (cols * rows)
    for (cx, cz), v in vals.items():
        price[(cz - min_cz) * cols + (cx - min_cx)] = v

    sorted_vals = sorted(vals.values())
    bounds = [min_cx * CELL_M, min_cz * CELL_M, (max_cx + 1) * CELL_M, (max_cz + 1) * CELL_M]
    water = load_water(water_path)
    data = {
        "v": 1,
        "bounds": bounds,
        "cols": cols,
        "rows": rows,
        "cellM": int(CELL_M),
        "source": SOURCE,
        "year": int(year),
        "currency": CURRENCY,
        "p05": percentile(sorted_vals, 0.05),
        "p10": percentile(sorted_vals, 0.10),
        "p50": percentile(sorted_vals, 0.50),
        "p90": percentile(sorted_vals, 0.90),
        "p98": percentile(sorted_vals, 0.98),
        "price": price,
    }
    if water:
        data["water"] = water

    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = out_path.with_suffix(out_path.suffix + ".part")
    tmp.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    os.replace(tmp, out_path)

    print(
        f"prices.py: {len(items)} polygons -> {cols}x{rows} grid, {len(vals)} valued cells, "
        f"p05={data['p05']} p50={data['p50']} p98={data['p98']} CZK/m², "
        f"{out_path.stat().st_size} bytes -> {out_path}"
    )
    return data


def main() -> None:
    ap = argparse.ArgumentParser(description="Bake Prague Land Prices data.json")
    ap.add_argument("--input", type=Path, default=None, help="GeoJSON/GPKG/ZIP export (default: ArcGIS mirror)")
    ap.add_argument("--url", default=DEFAULT_URL, help="ArcGIS FeatureServer layer URL")
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT, help="output data.json")
    ap.add_argument("--cache", type=Path, default=DEFAULT_CACHE, help="ArcGIS feature cache JSON")
    ap.add_argument("--city", type=Path, default=DEFAULT_CITY, help="city.json")
    ap.add_argument("--year", type=int, default=DEFAULT_YEAR, help="valuation edition year")
    ap.add_argument("--refresh", action="store_true", help="refetch the ArcGIS layer")
    ap.add_argument("--water", type=Path, default=DEFAULT_WATER, help="optional river/lake mask JSON")
    args = ap.parse_args()
    if args.input is not None and not args.input.exists():
        raise SystemExit(f"prices.py: input not found: {args.input}")
    bake(
        args.out,
        args.cache,
        args.city,
        args.year,
        args.refresh,
        args.water,
        input_path=args.input,
        url=args.url,
    )


if __name__ == "__main__":
    main()
