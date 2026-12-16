"""Switchable infrastructure and flood overlays baked beside Prague's 3D tiles.
  overlays.py <G> <OUT>     downloads into <G>/overlays (once each), writes <OUT>/o/meta.json and <OUT>/o/<id>.json.gz
The engine draws whatever is listed in <OUT>/o/meta.json (web/src/live/overlays.ts) under Layers -> Under the city:
  flood-q20       Vltava & Berounka 20-year flood line (Q20)                   IPR Praha / Geoportál Praha (CC BY 4.0)
  flood-q100      Vltava & Berounka 100-year flood line with barriers (Q100)   IPR Praha / Geoportál Praha (CC BY 4.0)
  flood-2002      August 2002 catastrophic flood line (Q2002)                  IPR Praha / Geoportál Praha (CC BY 4.0)
  flood-barriers  Prague mobile & permanent flood protection barriers (PPO)    IPR Praha / Geoportál Praha (CC BY 4.0)
  tunnels         Road tunnels (Blanka Complex, Strahov, Mrázovka, Zlíchov…)   OpenStreetMap (already in layers.pkl)
  rail-tunnels    Underground Metro A/B/C & railway tunnels                    OpenStreetMap (already in layers.pkl)"""
import gzip, hashlib, json, os, pickle, sys, time, requests
import numpy as np, shapely
from geo import S as SOUTH, W as WEST, N as NORTH, E as EAST, X0, N0, X1, N1, fwd

G, OUT = sys.argv[1], sys.argv[2]
SRC = f'{G}/overlays'
os.makedirs(SRC, exist_ok=True)
os.makedirs(f'{OUT}/o', exist_ok=True)

S = requests.Session()
S.headers['User-Agent'] = 'LivingPrague/1.0 (https://geoportalpraha.cz; open-data-client)'
BOX = f'{WEST},{SOUTH},{EAST},{NORTH}'
AREA = shapely.box(X0, N0, X1, N1)
log = lambda *a: print(time.strftime('%H:%M:%S'), *a, flush=True)


def layer(url, name, offset=None, page=500):
    """Fetch all features of an ArcGIS MapServer/FeatureServer layer inside Prague's bounds, cached as JSON."""
    p = f'{SRC}/{name}.json'
    if os.path.exists(p) and os.path.getsize(p):
        return json.load(open(p, encoding='utf-8'))
    meta = S.get(url, params=dict(f='json'), timeout=30).json()
    oid = meta.get('objectIdField') or next((f['name'] for f in meta.get('fields', []) if f.get('type') == 'esriFieldTypeOID'), 'OBJECTID')
    rows, off = [], 0
    while True:
        q = dict(
            where='1=1', outFields=oid, f='json',
            resultOffset=off, resultRecordCount=page, orderByFields=oid,
            outSR=4326, geometryPrecision=6,
            geometry=BOX, geometryType='esriGeometryEnvelope', inSR=4326,
            spatialRel='esriSpatialRelIntersects',
        )
        if offset:
            q['maxAllowableOffset'] = offset
        for attempt in range(4):
            try:
                j = S.get(url + '/query', params=q, timeout=90).json()
                if 'features' in j:
                    break
            except Exception as e:
                j = {'error': str(e)}
            time.sleep(3 * (attempt + 1))
        else:
            raise SystemExit(f'{name}: {str(j)[:300]}')
        for f in j['features']:
            g = f.get('geometry') or {}
            rows.append({'a': f.get('attributes', {}), 'g': g.get('paths') or g.get('rings') or []})
        off += len(j['features'])
        if not j['features'] or not j.get('exceededTransferLimit'):
            break
        time.sleep(0.2)
    json.dump(rows, open(p + '.part', 'w', encoding='utf-8'), separators=(',', ':'))
    os.replace(p + '.part', p)
    log(name, len(rows), 'features,', os.path.getsize(p) >> 10, 'kB')
    return rows


def lines(rows, tol=2.0, min_len=12.0):
    """Paths or polygon rings in WGS84 degrees -> thinned runs of [x, n, x, n, ...] in local metres."""
    out = []
    for r in rows:
        for part in r['g']:
            if len(part) < 2 or not isinstance(part[0], list):
                continue
            a = np.array(part, 'f8')
            g = shapely.linestrings(np.column_stack(fwd(a[:, 0], a[:, 1])))
            if not g.intersects(AREA):
                continue
            g = g.intersection(AREA)
            for seg in shapely.get_parts(g):
                if seg.geom_type != 'LineString':
                    continue
                seg = seg.simplify(tol)
                if seg.length >= min_len:
                    out.append([round(float(v), 1) for v in np.asarray(seg.coords).ravel()])
    return out


FLOOD_SVC = 'https://gp-dc.iprpraha.cz/arcgis/rest/services/app_limity_v2/zaplavova_uzemi/MapServer'
LAYERS = []


def add(oid, name, color, note, ln=None, pt=None):
    if not ln and not pt:
        log('skipped, empty:', oid)
        return
    body = gzip.compress(json.dumps({'lines': ln or [], 'points': pt or []}, separators=(',', ':')).encode(), 9, mtime=0)
    open(f'{OUT}/o/{oid}.json.gz', 'wb').write(body)
    LAYERS.append(dict(id=oid, name=name, color=color, note=note))
    log(oid, len(ln or []), 'lines,', len(pt or []) // 2, 'points,', len(body) >> 10, 'kB')


# 1. Vltava & Berounka flood zones (Q20, Q100, Q2002) and Prague flood protection barriers (PPO)
add('flood-q20', 'Vltava flood line (Q20 · 20-year)', '#8fd6ff', 'modelled',
    ln=lines(layer(f'{FLOOD_SVC}/3', 'flood_q20', offset=0.00002), tol=2.5))
add('flood-q100', 'Vltava flood line (Q100 · 100-year)', '#4fb0ff', 'modelled',
    ln=lines(layer(f'{FLOOD_SVC}/5', 'flood_q100', offset=0.00002), tol=2.5))
add('flood-2002', 'Vltava flood line (2002 flood · Q2002)', '#2b7bff', 'historical',
    ln=lines(layer(f'{FLOOD_SVC}/6', 'flood_2002', offset=0.00002), tol=2.5))
add('flood-barriers', 'Flood protection barriers (PPO)', '#ffe066', 'barriers',
    ln=lines(layer(f'{FLOOD_SVC}/0', 'flood_barriers'), tol=1.5, min_len=8.0))

# 2. Road tunnels (Blanka Tunnel Complex, Strahov, Mrázovka, Zlíchov, Letná, Těšnov, Lochkov, Cholupice…)
#    and underground Metro A/B/C & railway tunnels from the baked OSM extract
L = pickle.load(open(f'{G}/osm/layers.pkl', 'rb'))
road_tunnels = []
for g, cls, _link, _br, tn, *_ in L['road']:
    if tn and cls <= 4 and g.length >= 25 and g.intersects(AREA):
        seg = g.simplify(1.5)
        if seg.length >= 25:
            road_tunnels.append([round(float(v), 1) for v in np.asarray(seg.coords).ravel()])
add('tunnels', 'Road tunnels (Blanka, Strahov, Mrázovka)', '#ff7f6e', 'underground', ln=road_tunnels)

rail_tunnels = []
for g, kind, _br, tn, *_ in L['rail']:
    if tn and kind in ('subway', 'rail', 'light_rail', 'tram') and g.length >= 25 and g.intersects(AREA):
        seg = g.simplify(2.0)
        if seg.length >= 25:
            rail_tunnels.append([round(float(v), 1) for v in np.asarray(seg.coords).ravel()])
add('rail-tunnels', 'Metro & rail tunnels', '#c77dff', 'underground', ln=rail_tunnels)

H = hashlib.sha256()
for l in LAYERS:
    H.update(open(f"{OUT}/o/{l['id']}.json.gz", 'rb').read())
meta = {'v': H.hexdigest()[:10], 'built': time.strftime('%Y-%m-%d'), 'overlays': LAYERS}
json.dump(meta, open(f'{OUT}/o/meta.json', 'w', encoding='utf-8'), separators=(',', ':'), ensure_ascii=False)
log('overlays:', [l['id'] for l in LAYERS], sum(os.path.getsize(f'{OUT}/o/' + f) for f in os.listdir(f'{OUT}/o')) >> 10, 'kB | version', meta['v'])
