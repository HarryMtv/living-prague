"""Prague transit lines with elevation and underground tunnel flags -> city/shapes.json(.gz).
  shapes.py <G> <OUT>
Differences from generic tools/bake/shapes.py:
  - Keeps up to 4 distinct shapes per (route, direction), including full-length branches (e.g. Tram 22 to Nádraží Hostivař).
  - Resamples tram routes every 20 m (simplify 2 m) so curved streets and terminal loops align accurately.
  - Marks underground Metro A/B/C and railway tunnel points (u=1) using OSM rail tunnels from layers.pkl."""
import sys, os, re, json, csv, io, glob, zipfile, gzip, pickle, collections
import numpy as np, shapely
from shapely import STRtree
from shapely.geometry import box
from scipy import ndimage
from geo import *

GEO, OUT = sys.argv[1:3]
_h = gzip.open(OUT + '/height.bin.gz').read()
if _h[:4] == b'LBH2':
    _n = GH * GW
    _z = np.frombuffer(_h, 'u1', _n, 4).astype('i4') | (np.frombuffer(_h, 'u1', _n, 4 + _n).astype('i4') << 8)
    _d = ((_z >> 1) ^ -(_z & 1)).astype('i2').astype('i4')
    HG = np.cumsum(np.cumsum(_d).astype('i2').astype('i4').reshape(GH, GW), axis=1).astype('i2') / 16
else:
    HG = np.frombuffer(_h, '<i2').reshape(GH, GW) / 16


def height(x, n):
    fx = np.clip((np.asarray(x) - GX0) / CELL, 0, GW - 1.001)
    fn = np.clip((np.asarray(n) - GN0) / CELL, 0, GH - 1.001)
    i, j = fx.astype(int), fn.astype(int)
    a, b = fx - i, fn - j
    return (HG[j, i] * (1 - a) + HG[j, i + 1] * a) * (1 - b) + (HG[j + 1, i] * (1 - a) + HG[j + 1, i + 1] * a) * b


# Load OSM rail/subway tunnels so Metro A/B/C and railway tunnel stretches get u=1 (underground)
tunnel_tree = None
osm_pkl = os.path.join(GEO, 'osm', 'layers.pkl')
if os.path.exists(osm_pkl):
    L = pickle.load(open(osm_pkl, 'rb'))
    tns = [g for g, kind, _br, tn, *_ in L.get('rail', []) if tn and kind in ('subway', 'rail', 'light_rail', 'tram') and g.length >= 20]
    if tns:
        tunnel_tree = STRtree(tns)
        print('loaded', len(tns), 'OSM rail/metro tunnel segments', flush=True)


def underground_flags(pts_xy, mode):
    # Prague trams (lightrail) run on the surface; checking them against Metro tunnels falsely marks street trams as u=1
    if mode not in ('subway', 'commuter') or tunnel_tree is None:
        return np.zeros(len(pts_xy), int)
    # Metro A/B/C is mostly underground; check distance to OSM tunnel segments (22 m tolerance for dual tracks)
    qpts = shapely.points(pts_xy[:, 0], pts_xy[:, 1])
    hit = tunnel_tree.query_nearest(qpts, max_distance=22.0 if mode == 'subway' else 15.0, all_matches=False)
    u = np.zeros(len(pts_xy), int)
    if len(hit[0]):
        u[hit[0]] = 1
    return u


LIMIT = box(X0 - 2000, N0 - 2000, X1 + 2000, N1 + 2000)
rail, bus = {}, {}


def clip_ls(g):
    r = shapely.intersection(g, LIMIT)
    for p in shapely.get_parts(r):
        if p.geom_type == 'LineString' and p.length > 80:
            yield p
        elif p.geom_type in ('MultiLineString', 'GeometryCollection'):
            yield from clip_ls(p)


def kind(t):
    t = int(t or 3)
    if t in (0, 5, 7, 12) or 900 <= t < 1000:
        return 'lightrail'
    if t == 1 or 400 <= t < 500:
        return 'subway'
    if t == 2 or 100 <= t < 200:
        return 'commuter'
    if t in (3, 11) or 200 <= t < 300 or 700 <= t < 900:
        return 'bus'
    return None


DEFAULT = dict(lightrail='#7A0603', subway='#00A562', commuter='#251E62')


def load_gtfs(zip_path):
    if not os.path.exists(zip_path):
        return
    z = zipfile.ZipFile(zip_path)
    if 'shapes.txt' not in z.namelist():
        return
    rd = lambda f: csv.DictReader(io.TextIOWrapper(z.open(f), 'utf-8-sig'))
    routes = {r['route_id']: r for r in rd('routes.txt')}

    # Count trips per (route, direction, shape_id) and keep up to 4 candidate shapes for rail/tram (2 for bus)
    by_rd = collections.defaultdict(collections.Counter)
    for t in rd('trips.txt'):
        sid = t.get('shape_id')
        if not sid or t['route_id'] not in routes:
            continue
        r = routes[t['route_id']]
        m = kind(r.get('route_type'))
        if not m:
            continue
        key = (r.get('route_short_name') or r.get('route_long_name') or t['route_id'], t.get('direction_id') or '0', t['route_id'], m)
        by_rd[key][sid] += 1

    want = collections.defaultdict(list)
    for (rname, d, rid, m), cnt in by_rd.items():
        cap = 5 if m != 'bus' else 2
        for sid, _n in cnt.most_common(cap):
            want[sid].append((rname, int(d) if d.isdigit() else 0, rid))

    pts = collections.defaultdict(list)
    for r in rd('shapes.txt'):
        sid = r['shape_id']
        if sid in want:
            pts[sid].append((int(r['shape_pt_sequence']), float(r['shape_pt_lon']), float(r['shape_pt_lat'])))

    # Sort shapes longest-first so full-length branches (like Tram 22 to Nádraží Hostivař) are never shadowed by short-turns
    ordered = sorted(pts.items(), key=lambda kv: -len(kv[1]))
    seen = collections.defaultdict(list)
    for sid, v in ordered:
        if len(v) < 2:
            continue
        a = np.array(sorted(v))
        if a[:, 1].max() < W - 0.05 or a[:, 1].min() > E + 0.05 or a[:, 2].max() < S - 0.05 or a[:, 2].min() > N + 0.05:
            continue
        x, n = fwd(a[:, 1], a[:, 2])
        raw = shapely.LineString(np.column_stack([x, n]))
        for seg in clip_ls(raw):
            for rname, d, rid in want[sid]:
                r = routes[rid]
                mode = kind(r.get('route_type'))
                tol = 2.0 if mode == 'lightrail' else 4.0
                g = seg.simplify(tol)
                max_branches = 4 if mode != 'bus' else 3
                if any(g.hausdorff_distance(o) < 60 for o in seen[rname, d]) or len(seen[rname, d]) >= max_branches:
                    continue
                seen[rname, d].append(g)
                if mode != 'bus':
                    step = 20.0 if mode == 'lightrail' else 35.0
                    m = max(2, int(g.length / step) + 1)
                    p = shapely.get_coordinates(shapely.line_interpolate_point(g, np.linspace(0, g.length, m)))
                    yy = ndimage.gaussian_filter1d(height(p[:, 0], p[:, 1]) + 0.4, 1.5, mode='nearest')
                    uu = underground_flags(p, mode)
                    col = '#' + r['route_color'] if re.fullmatch(r'[0-9A-Fa-f]{6}', r.get('route_color') or '') else DEFAULT[mode]
                    R = rail.setdefault(rid, dict(color=col, name=r.get('route_long_name') or r.get('route_short_name') or rid, type=mode, lines=[]))
                    R['lines'].append([round(float(val), 1) if idx < 3 else int(val) for row in zip(p[:, 0], -p[:, 1], yy, uu) for idx, val in enumerate(row)])
                else:
                    coords = shapely.get_coordinates(g)
                    L_ = []
                    for cx, cy in coords:
                        L_ += [int(round(cx)), int(round(-cy)), -1]
                    bus.setdefault(rname, []).append([d] + L_)


for f in sorted(glob.glob(GEO + '/misc/gtfs_*.zip')):
    load_gtfs(f)

raw_json = json.dumps(dict(rail=rail, bus=bus), separators=(',', ':')).encode()
open(OUT + '/shapes.json', 'wb').write(raw_json)
open(OUT + '/shapes.json.gz', 'wb').write(gzip.compress(raw_json, 9, mtime=0))
os.remove(OUT + '/shapes.json')
under_pts = sum(sum(1 for i in range(3, len(l), 4) if l[i] == 1) for r in rail.values() for l in r['lines'])
print('shapes baked:', len(rail), 'rail routes,', sum(len(r['lines']) for r in rail.values()), 'rail branches,', len(bus), 'bus routes,', under_pts, 'underground pts,', os.path.getsize(OUT + '/shapes.json.gz') >> 10, 'kB', flush=True)
