#!/usr/bin/env python3
"""Bake Prague's Safety Heatmap dataset from Policie ČR monthly grid CSV + ČSÚ SLDB 2021 population.

Usage:
  python3 cities/prague/bake/crime.py --csv <path> [--out <path>] [--cache <path>] [--refresh-pop] [--no-fetch]

Python 3 standard library only. Aggregates rows by (lon, lat), filters to city.json bounds + 1 km,
joins official residency population from ČSÚ SLDB 2021 ArcGIS services (ZSJ polygons + 1 km grid fallback),
computes the half-year trend, and writes a compact data.json atomically.
"""
from __future__ import annotations

import argparse
import csv
import json
import math
import os
import re
import sys
import urllib.parse
import urllib.request
from datetime import date
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
DEFAULT_CITY = Path(__file__).resolve().parents[1] / "city.json"
DEFAULT_OUT = REPO / "cities" / "prague" / "static" / "city" / "crime" / "data.json"
DEFAULT_CACHE = REPO / ".geo" / "prague" / "crime_pop_cache.json"
DEFAULT_WATER = Path(__file__).resolve().parent / "crime_water.json"

# Order fixed by the UI contract (weights align by index).
CLASSES = [
    "Přestupky",
    "Jiná majetková",
    "Krádeže",
    "Krádeže vloupáním",
    "Podvody",
    "Obecně nebezpečná",
    "Násilná",
    "Toxikománie",
    "Dopravní nehody",
    "Požáry výbuchy",
    "Extremismus",
    "Zbraně",
]
WEIGHTS = [0.2, 2, 2, 4, 2, 6, 10, 4, 1.5, 6, 10, 10]
BAYES_K = 500
INCIDENT_SOURCE = "Policie ČR"

CSU_BASE = "https://geodata.csu.gov.cz/server/rest/services/"
ZSJ_LAYER = "Hosted/CISZSJ/FeatureServer/46"
ZSJ_POP_LAYER = "Hosted/Vyvoj_ZSJ/FeatureServer/0"
GRID_LAYER = "Hosted/Gridy_SLDB2021/FeatureServer/0"
USER_AGENT = "living-prague-crime-bake/1.0"


def projection(center_lat: float):
    """Mirrors shared/geo.ts (and tools/bake/geo.py) local metric frame."""
    p = math.radians(center_lat)
    m_lat = 111132.954 - 559.822 * math.cos(2 * p) + 1.175 * math.cos(4 * p)
    m_lon = 111412.84 * math.cos(p) - 93.5 * math.cos(3 * p) + 0.118 * math.cos(5 * p)
    return m_lat, m_lon


def fetch_layer(ep: str, fields: str, geom: bool, envelope: dict) -> list:
    """Query an ArcGIS feature layer in WGS84, paginating with resultOffset."""
    feats = []
    offset = 0
    page = 1000
    url = CSU_BASE + ep + "/query"
    while True:
        params = {
            "where": "1=1",
            "geometry": json.dumps(envelope, separators=(",", ":")),
            "geometryType": "esriGeometryEnvelope",
            "inSR": "4326",
            "spatialRel": "esriSpatialRelIntersects",
            "outFields": fields,
            "returnGeometry": "true" if geom else "false",
            "f": "json",
            "resultOffset": str(offset),
            "resultRecordCount": str(page),
        }
        if geom:
            params["outSR"] = "4326"
            params["geometryPrecision"] = "6"
        req = urllib.request.Request(url + "?" + urllib.parse.urlencode(params), headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=60) as r:
            d = json.load(r)
        if isinstance(d, dict) and "error" in d:
            raise RuntimeError(f"ArcGIS error from {ep}: {d.get('error')}")
        batch = d.get("features", [])
        feats.extend(batch)
        if not d.get("exceededTransferLimit") or not batch:
            break
        offset += len(batch)
        if offset > 50000:
            raise RuntimeError(f"too many features in {ep}")
    return feats


def fetch_population(envelope: dict) -> dict:
    zsj_feats = fetch_layer(ZSJ_LAYER, "kod,SHAPE__Area", True, envelope)
    pop_feats = fetch_layer(ZSJ_POP_LAYER, "kod_zsj,pocobyosl2", False, envelope)
    grid_feats = fetch_layer(GRID_LAYER, "g131620000,kod", True, envelope)

    pop_by_zsj = {}
    for f in pop_feats:
        a = f.get("attributes", {})
        kod = str(a.get("kod_zsj") or "").strip()
        if not kod:
            continue
        v = a.get("pocobyosl2")
        if v is None:
            v = 0
        pop_by_zsj[kod] = max(0, int(round(float(v))))

    zsj = []
    for f in zsj_feats:
        a = f.get("attributes", {})
        kod = str(a.get("kod") or "").strip()
        rings = (f.get("geometry") or {}).get("rings") or []
        if not kod or not rings:
            continue
        zsj.append({"kod": kod, "rings": rings, "pop": pop_by_zsj.get(kod)})

    grid = []
    for f in grid_feats:
        a = f.get("attributes", {})
        rings = (f.get("geometry") or {}).get("rings") or []
        if not rings:
            continue
        v = a.get("g131620000")
        if v is None:
            v = 0
        grid.append({"rings": rings, "pop": max(0, int(round(float(v))))})

    return {"v": 1, "fetched": date.today().isoformat(), "zsj": zsj, "grid": grid}


def load_population(cache_path: Path, refresh: bool, no_fetch: bool, envelope: dict) -> dict:
    cached = None
    if not refresh and cache_path.exists():
        try:
            c = json.loads(cache_path.read_text(encoding="utf-8"))
            if (c.get("v") == 1 and isinstance(c.get("zsj"), list) and isinstance(c.get("grid"), list)
                    and (c["zsj"] or c["grid"])):
                cached = c
        except Exception as exc:  # corrupt cache is ignored
            print(f"crime.py: ignoring unreadable population cache: {exc}", file=sys.stderr)
    if cached is not None:
        return cached
    if no_fetch:
        return {"v": 1, "fetched": None, "zsj": [], "grid": []}
    try:
        fresh = fetch_population(envelope)
    except Exception as exc:
        print(f"crime.py: ČSÚ population fetch failed ({exc}); continuing with pop = 0", file=sys.stderr)
        return {"v": 1, "fetched": None, "zsj": [], "grid": []}
    if not fresh.get("zsj") and not fresh.get("grid"):
        print("crime.py: ČSÚ population response was empty; continuing with pop = 0", file=sys.stderr)
        return {"v": 1, "fetched": None, "zsj": [], "grid": []}
    try:
        cache_path.parent.mkdir(parents=True, exist_ok=True)
        tmp = cache_path.with_suffix(cache_path.suffix + ".part")
        tmp.write_text(json.dumps(fresh, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        os.replace(tmp, cache_path)
    except Exception as exc:
        print(f"crime.py: could not write population cache: {exc}", file=sys.stderr)
    return fresh


def prepare_polys(items: list, m_lat: float, m_lon: float, lat0: float, lon0: float):
    """Project lon/lat rings into local metres; bbox and signed shoelace area across all rings (holes/multiparts)."""
    out = []
    for it in items:
        rings = []
        for ring in it["rings"]:
            pts = []
            for pt in ring:
                if len(pt) < 2:
                    continue
                x = (pt[0] - lon0) * m_lon
                z = -(pt[1] - lat0) * m_lat
                pts.append((x, z))
            if len(pts) >= 3:
                rings.append(pts)
        if not rings:
            continue
        xs = [p[0] for r in rings for p in r]
        zs = [p[1] for r in rings for p in r]
        area = abs(sum(shoelace(r) for r in rings))
        out.append({
            "kod": it.get("kod"),
            "pop": it.get("pop"),
            "rings": rings,
            "bbox": (min(xs), min(zs), max(xs), max(zs)),
            "area": area,
        })
    return out


def shoelace(ring) -> float:
    s = 0.0
    n = len(ring)
    for i in range(n):
        x1, z1 = ring[i]
        x2, z2 = ring[(i + 1) % n]
        s += x1 * z2 - x2 * z1
    return s * 0.5


def point_in_rings(px: float, pz: float, rings) -> bool:
    inside = False
    for ring in rings:
        n = len(ring)
        j = n - 1
        for i in range(n):
            xi, zi = ring[i]
            xj, zj = ring[j]
            if (zi > pz) != (zj > pz) and px < (xj - xi) * (pz - zi) / (zj - zi) + xi:
                inside = not inside
            j = i
    return inside


def find_poly(x: float, z: float, polys: list):
    for p in polys:
        x0, z0, x1, z1 = p["bbox"]
        if x < x0 or x > x1 or z < z0 or z > z1:
            continue
        if point_in_rings(x, z, p["rings"]):
            return p
    return None


def catchment_pop(poly, radius_m: float) -> int:
    if poly is None or poly.get("pop") is None:
        return 0
    area = poly["area"]
    if area <= 0:
        return 0
    share = min(1.0, math.pi * radius_m * radius_m / area)
    return int(round(poly["pop"] * share))


def median_nearest(coords: list) -> float:
    """Median nearest-neighbour distance (metres), bucketed so 2,600 cells stay fast."""
    n = len(coords)
    if n < 2:
        return 250.0
    cell = 400.0
    buckets: dict[tuple[int, int], list[int]] = {}
    for i, (x, z) in enumerate(coords):
        buckets.setdefault((int(math.floor(x / cell)), int(math.floor(z / cell))), []).append(i)
    dists = []
    for i, (x, z) in enumerate(coords):
        bx, bz = int(math.floor(x / cell)), int(math.floor(z / cell))
        best = float("inf")
        span = 0
        while span <= 12:
            for dx in range(-span, span + 1):
                for dz in range(-span, span + 1):
                    if max(abs(dx), abs(dz)) != span:
                        continue
                    for j in buckets.get((bx + dx, bz + dz), ()):
                        if j == i:
                            continue
                        d = math.hypot(x - coords[j][0], z - coords[j][1])
                        if d < best:
                            best = d
            if best <= span * cell:
                break
            span += 1
        if best < float("inf"):
            dists.append(best)
    dists.sort()
    if not dists:
        return 250.0
    return dists[len(dists) // 2]


def fmt_month(m: str) -> str:
    return f"{m[:4]}-{m[4:]}"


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
    except Exception as exc:  # a missing/corrupt optional mask must not block the bake
        print(f"crime.py: ignoring unreadable water mask: {exc}", file=sys.stderr)
        return None


def bake(csv_path: Path, out_path: Path, cache_path: Path, city_path: Path, refresh: bool, no_fetch: bool, water_path: Path = DEFAULT_WATER) -> dict:
    city = json.loads(city_path.read_text(encoding="utf-8"))
    lat0 = float(city["center"]["lat"])
    lon0 = float(city["center"]["lon"])
    m_lat, m_lon = projection(lat0)
    bounds = city["bounds"]

    # local bounds + 1 km padding
    bx0 = (float(bounds["west"]) - lon0) * m_lon - 1000.0
    bx1 = (float(bounds["east"]) - lon0) * m_lon + 1000.0
    bz0 = -(float(bounds["north"]) - lat0) * m_lat - 1000.0
    bz1 = -(float(bounds["south"]) - lat0) * m_lat + 1000.0

    # WGS84 envelope for the ČSÚ population query (same local bounds + 1 km)
    envelope = {
        "xmin": bx0 / m_lon + lon0,
        "xmax": bx1 / m_lon + lon0,
        "ymin": -bz1 / m_lat + lat0,
        "ymax": -bz0 / m_lat + lat0,
    }

    class_idx = {c: i for i, c in enumerate(CLASSES)}
    month_re = re.compile(r"^\d{6}$")

    agg: dict[tuple[float, float], dict] = {}
    all_months = set()
    total_rows = 0
    with csv_path.open("r", encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        need = {"lon", "lat", "month", "class", "count"}
        if not reader.fieldnames or not need.issubset(set(reader.fieldnames)):
            raise SystemExit(f"crime.py: CSV is missing columns {sorted(need)}")
        for row in reader:
            try:
                lon = float(row["lon"])
                lat = float(row["lat"])
                month = str(row["month"]).strip()
                cls = str(row["class"]).strip()
                count = int(float(row["count"]))
            except (TypeError, ValueError):
                continue
            if not month_re.match(month):
                raise SystemExit(f"crime.py: unexpected month format {month!r}")
            if cls not in class_idx:
                raise SystemExit(f"crime.py: unknown offense class {cls!r}")
            if count <= 0:
                continue
            x = (lon - lon0) * m_lon
            z = -(lat - lat0) * m_lat
            if x < bx0 or x > bx1 or z < bz0 or z > bz1:
                continue
            k = (lon, lat)
            cell = agg.get(k)
            if cell is None:
                cell = {"x": int(round(x)), "z": int(round(z)), "classes": [0] * len(CLASSES), "months": {}, "total": 0}
                agg[k] = cell
            cell["classes"][class_idx[cls]] += count
            cell["months"][month] = cell["months"].get(month, 0) + count
            cell["total"] += count
            all_months.add(month)
            total_rows += 1

    if not agg:
        raise SystemExit("crime.py: no CSV rows inside the city bounds")

    months = sorted(all_months)
    period = [fmt_month(months[0]), fmt_month(months[-1])]
    trend_ok = len(months) >= 12
    last_months = months[-6:] if trend_ok else []
    prev_months = months[-12:-6] if trend_ok else []

    coords = [(c["x"], c["z"]) for c in agg.values()]
    if len(set(coords)) != len(coords):
        raise SystemExit("crime.py: two distinct grid points rounded to the same integer coordinate")
    radius = int(round(min(350.0, max(150.0, median_nearest(coords)))))

    pop_cache = load_population(cache_path, refresh, no_fetch, envelope)
    zsj_polys = prepare_polys(pop_cache.get("zsj", []), m_lat, m_lon, lat0, lon0)
    grid_polys = prepare_polys(pop_cache.get("grid", []), m_lat, m_lon, lat0, lon0)
    have_pop = bool(zsj_polys or grid_polys)

    cells = []
    pop_nonzero = 0
    for c in sorted(agg.values(), key=lambda q: (q["x"], q["z"])):
        x, z = c["x"], c["z"]
        pop = 0
        if have_pop:
            zp = find_poly(x, z, zsj_polys)
            if zp is not None and zp.get("pop") is not None:
                pop = catchment_pop(zp, radius)
            else:
                gp = find_poly(x, z, grid_polys)
                pop = catchment_pop(gp, radius)
        if pop > 0:
            pop_nonzero += 1
        trend = None
        if trend_ok:
            prev6 = sum(c["months"].get(m, 0) for m in prev_months)
            last6 = sum(c["months"].get(m, 0) for m in last_months)
            if prev6 >= 5 and prev6 + last6 >= 10:
                pct = int(round((last6 - prev6) / prev6 * 100.0))
                trend = max(-99, min(999, pct))
        cells.append([x, z, c["total"], pop, trend] + c["classes"])

    xs = [c[0] for c in cells]
    zs = [c[1] for c in cells]
    pad = 3 * radius
    water = load_water(water_path)
    data = {
        "v": 1,
        "period": period,
        "bounds": [min(xs) - pad, min(zs) - pad, max(xs) + pad, max(zs) + pad],
        "cellRadiusM": radius,
        "source": INCIDENT_SOURCE,
        "popSource": "ČSÚ SLDB 2021 (ZSJ + 1 km grid)" if have_pop else "unavailable",
        "bayesK": BAYES_K,
        "weights": WEIGHTS,
        "classes": CLASSES,
    }
    if water:
        data["water"] = water
    data["cells"] = cells

    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = out_path.with_suffix(out_path.suffix + ".part")
    tmp.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    os.replace(tmp, out_path)

    print(
        f"crime.py: {len(cells)} cells, {sum(c[2] for c in cells)} incidents, "
        f"period {period[0]}..{period[1]}, radius {radius} m, "
        f"pop>0 in {pop_nonzero} cells, {out_path.stat().st_size} bytes -> {out_path}"
    )
    return data


def main() -> None:
    ap = argparse.ArgumentParser(description="Bake Prague Safety Heatmap data.json")
    ap.add_argument("--csv", required=True, type=Path, help="Policie ČR monthly grid CSV")
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT, help="output data.json")
    ap.add_argument("--cache", type=Path, default=DEFAULT_CACHE, help="population geometry cache")
    ap.add_argument("--city", type=Path, default=DEFAULT_CITY, help="city.json")
    ap.add_argument("--refresh-pop", action="store_true", help="ignore and refetch population cache")
    ap.add_argument("--no-fetch", action="store_true", help="never hit the network; use cache or pop = 0")
    ap.add_argument("--water", type=Path, default=DEFAULT_WATER, help="optional river/lake mask JSON")
    args = ap.parse_args()
    if not args.csv.exists():
        raise SystemExit(f"crime.py: CSV not found: {args.csv}")
    bake(args.csv, args.out, args.cache, args.city, args.refresh_pop, args.no_fetch, args.water)


if __name__ == "__main__":
    main()
