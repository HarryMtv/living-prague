"""Maps and air photographs of Prague in earlier years, as a list the engine can lay on the ground.
  pastmaps.py <G> <OUT>     queries IPR Praha ImageServer extents, writes <OUT>/past/maps.json
Nothing is copied but the list: each map stays where IPR Praha serves it, and the server relays tiles on request
(server/src/main.ts, /city/past/...) substituting Web Mercator {bbox} into ArcGIS ImageServer exportImage.
Historic plans (1791-1944) use transparent PNG32 from gs-pub.praha.eu; aerial orthophotos (1938-2025) use JPEG
from gp-dc.iprpraha.cz. All layers are public IPR Praha / Geoportál Praha open data (CC BY 4.0)."""
import hashlib, json, os, re, sys, time, requests
from rasterio.warp import transform_bounds
from geo import S as SOUTH, W as WEST, N as NORTH, E as EAST

G, OUT = sys.argv[1], sys.argv[2]
SRC = f'{G}/past'
os.makedirs(SRC, exist_ok=True)
os.makedirs(f'{OUT}/past', exist_ok=True)

H = requests.Session()
H.headers['User-Agent'] = 'living-prague/1.0'

ARCH = 'https://gs-pub.praha.eu/imgs/rest/services/arch'
ORT = 'https://gp-dc.iprpraha.cz/arcgis/rest/services/ort'

# (id, year, photo, service_base, name, credit, min_z, max_z)
CATALOG = [
    # Georeferenced historic plans of Prague (1791-1944)
    ('herget-1791', 1791, False, f'{ARCH}/plan_herget_1791/ImageServer',
     'Hergetův plán Prahy (1791)', 'IPR Praha / Geoportál Praha (CC BY 4.0)', 12, 19),
    ('juttner-1816', 1816, False, f'{ARCH}/plan_juttner_1816/ImageServer',
     'Jüttnerův plán Prahy (1816)', 'IPR Praha / Geoportál Praha (CC BY 4.0)', 12, 19),
    ('mayr-1869', 1869, False, f'{ARCH}/plan_mayr_1869/ImageServer',
     'Mayrův plán Prahy (1869)', 'IPR Praha / Geoportál Praha (CC BY 4.0)', 12, 19),
    ('poloh-1884', 1884, False, f'{ARCH}/plan_poloh_1884/ImageServer',
     'Polohopisný plán Prahy (1884)', 'IPR Praha / Geoportál Praha (CC BY 4.0)', 12, 19),
    ('pav-1889', 1889, False, f'{ARCH}/plan_pav_1889/ImageServer',
     'Plán Prahy a okolí (1889)', 'IPR Praha / Geoportál Praha (CC BY 4.0)', 12, 19),
    ('orient-1909', 1909, False, f'{ARCH}/plan_orient_1909/ImageServer',
     'Orientační plán král. hl. města Prahy (1909)', 'IPR Praha / Geoportál Praha (CC BY 4.0)', 12, 19),
    ('vysko-1920', 1920, False, f'{ARCH}/plan_vysko_1920/ImageServer',
     'Výškopisný plán Velké Prahy (1920)', 'IPR Praha / Geoportál Praha (CC BY 4.0)', 12, 19),
    ('orient-1938', 1938, False, f'{ARCH}/plan_orient_1938/ImageServer',
     'Orientační plán Prahy (1938)', 'IPR Praha / Geoportál Praha (CC BY 4.0)', 12, 19),
    ('plan-1944', 1944, False, f'{ARCH}/plan_prahy_1944/ImageServer',
     'Plán hlavního města Prahy (1944)', 'IPR Praha / Geoportál Praha (CC BY 4.0)', 12, 18),

    # Historical aerial orthophotos of Prague (1938-2025)
    ('orto-1938', 1938, True, f'{ORT}/ort_hist_1938/ImageServer',
     'Ortofotomapa Prahy 1938 (B&W, 50 cm)', 'VGHMÚř Dobruška / IPR Praha', 11, 18),
    ('orto-1945', 1945, True, f'{ORT}/ort_hist_1945/ImageServer',
     'Ortofotomapa Prahy 1945 — Allied survey (B&W, 25 cm)', 'IPR Praha / Geoportál Praha', 11, 19),
    ('orto-1953', 1953, True, f'{ORT}/ort_hist_1953/ImageServer',
     'Ortofotomapa Prahy 1953 (B&W, 50 cm)', 'VGHMÚř Dobruška / IPR Praha', 11, 18),
    ('orto-1966', 1966, True, f'{ORT}/ort_hist_1966/ImageServer',
     'Ortofotomapa Prahy 1966 (B&W, 30 cm)', 'VGHMÚř Dobruška / IPR Praha', 11, 19),
    ('orto-1975', 1975, True, f'{ORT}/ort_hist_1975/ImageServer',
     'Ortofotomapa Prahy 1975 (B&W, 50 cm)', 'VGHMÚř Dobruška / IPR Praha', 11, 18),
    ('orto-1988', 1988, True, f'{ORT}/ort_hist_1988_9/ImageServer',
     'Ortofotomapa Prahy 1988–89 (B&W, 50 cm)', 'VGHMÚř Dobruška / IPR Praha', 11, 18),
    ('orto-1996', 1996, True, f'{ORT}/ort_hist_1996/ImageServer',
     'Ortofotomapa Prahy 1996 (color, 40 cm)', 'IPR Praha / Geoportál Praha (CC BY 4.0)', 11, 18),
    ('orto-2002-flood', 2002, True, f'{ORT}/ort_hist_2002_zaplavy/ImageServer',
     'Zaplavená území 2002 — August Vltava flood (20 cm)', 'IPR Praha / Geoportál Praha (CC BY 4.0)', 11, 19),
    ('orto-2003', 2003, True, f'{ORT}/ort_hist_2003/ImageServer',
     'Ortofotomapa Prahy 2003 (20 cm)', 'IPR Praha / Geoportál Praha (CC BY 4.0)', 11, 19),
    ('orto-2007', 2007, True, f'{ORT}/ort_hist_2007/ImageServer',
     'Ortofotomapa Prahy 2007 (10 cm)', 'IPR Praha / Geoportál Praha (CC BY 4.0)', 11, 19),
    ('orto-2010', 2010, True, f'{ORT}/ort_hist_2010/ImageServer',
     'Ortofotomapa Prahy 2010 (10 cm)', 'IPR Praha / Geoportál Praha (CC BY 4.0)', 11, 19),
    ('orto-2013', 2013, True, f'{ORT}/ort_hist_2013/ImageServer',
     'Ortofotomapa Prahy 2013 (10 cm)', 'IPR Praha / Geoportál Praha (CC BY 4.0)', 11, 19),
    ('orto-2016', 2016, True, f'{ORT}/ort_hist_2016/ImageServer',
     'Ortofotomapa Prahy 2016 (10 cm)', 'IPR Praha / Geoportál Praha (CC BY 4.0)', 11, 19),
    ('orto-2020', 2020, True, f'{ORT}/ort_hist_2020/ImageServer',
     'Ortofotomapa Prahy 2020 (10 cm)', 'IPR Praha / Geoportál Praha (CC BY 4.0)', 11, 19),
    ('orto-2022', 2022, True, f'{ORT}/ort_hist_2022/ImageServer',
     'Ortofotomapa Prahy 2022 (10 cm)', 'IPR Praha / Geoportál Praha (CC BY 4.0)', 11, 19),
    ('orto-2024', 2024, True, f'{ORT}/ort_hist_2024/ImageServer',
     'Ortofotomapa Prahy 2024 (10 cm)', 'IPR Praha / Geoportál Praha (CC BY 4.0)', 11, 19),
    ('orto-2025', 2025, True, f'{ORT}/ort_hist_2025/ImageServer',
     'Ortofotomapa Prahy 2025 (10 cm)', 'IPR Praha / Geoportál Praha (CC BY 4.0)', 11, 19),
]


def meta(base_url, map_id):
    p = f'{SRC}/{map_id}.json'
    if not (os.path.exists(p) and os.path.getsize(p)):
        r = H.get(f'{base_url}?f=json', timeout=30)
        r.raise_for_status()
        open(p, 'wb').write(r.content)
        time.sleep(0.1)
    return json.load(open(p))


def bounds_wgs84(info):
    ext = info.get('extent') or info.get('fullExtent')
    if not ext:
        return [WEST, SOUTH, EAST, NORTH]
    sr = ext.get('spatialReference') or {}
    wkid = sr.get('latestWkid') or sr.get('wkid') or 5514
    if wkid == 102067:
        wkid = 5514
    w, s, e, n = transform_bounds(f'EPSG:{wkid}', 'EPSG:4326', ext['xmin'], ext['ymin'], ext['xmax'], ext['ymax'])
    return [max(WEST, w), max(SOUTH, s), min(EAST, e), min(NORTH, n)]


maps = []
for mid, year, photo, base, name, credit, zmin, zmax in CATALOG:
    assert re.fullmatch(r'[a-z0-9-]{3,40}', mid), f'invalid id: {mid}'
    try:
        info = meta(base, mid)
        if 'error' in info:
            print('skipped (service error):', mid, info['error'])
            continue
        b = bounds_wgs84(info)
    except Exception as ex:
        print('skipped (fetch failed):', mid, ex)
        continue
    if b[2] <= b[0] or b[3] <= b[1]:
        print('skipped (outside Prague bounds):', mid, b)
        continue
    fmt = 'format=jpg' if photo else 'format=png32&transparent=true'
    url = f'{base}/exportImage?bbox={{bbox}}&bboxSR=3857&imageSR=3857&size=256,256&{fmt}&f=image'
    maps.append(dict(
        id=mid,
        year=year,
        name=name,
        credit=credit,
        url=url,
        b=[round(v, 5) for v in b],
        z=[zmin, zmax],
        photo=photo,
    ))

maps.sort(key=lambda m: (m['year'], m['photo'], m['id']))
v = hashlib.sha256(json.dumps(maps, sort_keys=True).encode()).hexdigest()[:10]
out_path = f'{OUT}/past/maps.json'
json.dump({'v': v, 'maps': maps}, open(out_path, 'w', encoding='utf-8'), separators=(',', ':'), ensure_ascii=False)
print(
    len(maps), 'maps,', maps[0]['year'], 'to', maps[-1]['year'], '|',
    sum(m['photo'] for m in maps), 'air photograph sets,',
    sum(not m['photo'] for m in maps), 'historic plans |',
    os.path.getsize(out_path), 'B | version', v,
)
