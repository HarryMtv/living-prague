"""Give each baked Prague building a rich record: OSM/RÚIAN addresses, use, floors, year built, Czech heritage listing,
architect, architectural style, and Wikidata/Wikipedia links with Wikimedia Commons photos.
  records.py <G> <OUT>     reads <OUT>/b/*.bin.gz, <G>/osm/region.osm.pbf, <G>/records/wikidata.json
                           writes <OUT>/r/<tx>_<ty>.json.gz, <OUT>/r/meta.json, <OUT>/r/wiki.json
The 3D tiles themselves are not changed."""
import glob, gzip, hashlib, json, os, pickle, re, struct, sys, time, requests
import numpy as np, osmium, shapely
from shapely import STRtree, wkb
from geo import S as SOUTH, W as WEST, N as NORTH, E as EAST, TILE, fwd, to_local

G, OUT = sys.argv[1], sys.argv[2]
SRC = f'{G}/records'
os.makedirs(SRC, exist_ok=True)
log = lambda *a: print(time.strftime('%H:%M:%S'), *a, flush=True)

USE_MAP = {
    'apartments': 'Apartments', 'residential': 'Residential', 'house': 'House', 'detached': 'Detached house',
    'semidetached_house': 'Semi-detached house', 'terrace': 'Row house', 'dormitory': 'Dormitory',
    'commercial': 'Commercial', 'retail': 'Retail', 'office': 'Office', 'industrial': 'Industrial',
    'warehouse': 'Warehouse', 'hotel': 'Hotel', 'school': 'School', 'kindergarten': 'Kindergarten',
    'university': 'University', 'college': 'College', 'hospital': 'Hospital', 'civic': 'Civic building',
    'public': 'Public building', 'government': 'Government', 'church': 'Church', 'cathedral': 'Cathedral',
    'chapel': 'Chapel', 'synagogue': 'Synagogue', 'monastery': 'Monastery', 'temple': 'Temple',
    'castle': 'Castle', 'palace': 'Palace', 'theatre': 'Theatre', 'museum': 'Museum', 'library': 'Library',
    'train_station': 'Railway station', 'transportation': 'Transit station', 'stadium': 'Stadium',
    'sports_hall': 'Sports hall', 'sports_centre': 'Sports centre', 'grandstand': 'Grandstand',
    'tower': 'Tower', 'water_tower': 'Water tower', 'fire_station': 'Fire station', 'garage': 'Garage',
    'garages': 'Garages', 'parking': 'Parking garage', 'greenhouse': 'Greenhouse', 'barn': 'Barn',
    'farm': 'Farm', 'farm_auxiliary': 'Farm building', 'kiosk': 'Kiosk', 'pavilion': 'Pavilion',
    'service': 'Utility building', 'transformer_tower': 'Substation', 'bridge': 'Bridge', 'ruins': 'Ruins',
    'cinema': 'Cinema', 'concert_hall': 'Concert hall', 'townhall': 'Town hall', 'courthouse': 'Courthouse',
    'embassy': 'Embassy', 'brewery': 'Brewery', 'factory': 'Factory', 'supermarket': 'Supermarket',
}

AMENITY_USE = {
    'theatre': 'Theatre', 'cinema': 'Cinema', 'library': 'Library', 'university': 'University',
    'college': 'College', 'school': 'School', 'kindergarten': 'Kindergarten', 'hospital': 'Hospital',
    'clinic': 'Clinic', 'townhall': 'Town hall', 'courthouse': 'Courthouse', 'police': 'Police station',
    'fire_station': 'Fire station', 'post_office': 'Post office', 'place_of_worship': 'Place of worship',
    'arts_centre': 'Arts centre', 'concert_hall': 'Concert hall', 'community_centre': 'Community centre',
    'marketplace': 'Market hall', 'embassy': 'Embassy', 'music_venue': 'Music venue',
}

TOURISM_USE = {
    'museum': 'Museum', 'gallery': 'Gallery', 'hotel': 'Hotel', 'hostel': 'Hostel',
    'attraction': 'Landmark', 'viewpoint': 'Lookout tower', 'zoo': 'Zoo',
}

HISTORIC_USE = {
    'castle': 'Castle', 'palace': 'Palace', 'manor': 'Manor', 'monastery': 'Monastery',
    'tower': 'Historic tower', 'fort': 'Fortress', 'city_gate': 'City gate', 'church': 'Church',
    'monument': 'Monument', 'memorial': 'Memorial', 'ruins': 'Ruins',
}


def parse_year(v):
    m = re.search(r'(?<!\d)(9\d\d|1\d{3}|20[0-2]\d)(?!\d)', str(v or ''))
    return int(m.group(1)) if m else None


def parse_floors(v):
    try:
        f = float(str(v).split(';')[0].strip())
        if 1 <= f <= 80:
            return int(f) if f == int(f) else round(f, 1)
    except Exception:
        pass
    return None


def fmt_address(t):
    street = (t.get('addr:street') or t.get('addr:place') or '').strip()
    hn = (t.get('addr:housenumber') or '').strip()
    if not hn:
        cp = (t.get('addr:conscriptionnumber') or '').strip()
        co = (t.get('addr:streetnumber') or '').strip()
        pr = (t.get('addr:provisionalnumber') or '').strip()
        if cp and co:
            hn = f'{cp}/{co}'
        elif cp:
            hn = cp
        elif co:
            hn = co
        elif pr:
            hn = f'ev. {pr}'
    if street and hn:
        return f'{street} {hn}'
    return ''


def fmt_use(t):
    for k, mp in (('historic', HISTORIC_USE), ('tourism', TOURISM_USE), ('amenity', AMENITY_USE)):
        v = t.get(k)
        if v in mp:
            return mp[v]
    b = (t.get('building') or '').strip().lower()
    if b in USE_MAP:
        return USE_MAP[b]
    if b and b not in ('yes', 'roof', 'shed', 'hut', 'cabin', 'static_caravan', 'construction'):
        return b.replace('_', ' ').capitalize()
    return ''


def fmt_style(v):
    s = re.sub(r'\s+', ' ', str(v or '').replace('_', ' ')).strip()
    if not s:
        return ''
    return '; '.join(p.strip().capitalize() for p in s.split(';') if p.strip())[:100]


# ---- 1. Baked buildings from web/public/city/b/*.bin.gz
def read_tile_info(path):
    b = gzip.open(path).read()
    assert b[:4] == b'LBT2', path
    n = struct.unpack_from('<I', b, 4)[0]
    head = json.loads(b[8:8 + n])
    o, c, _t, w = head['s']['info']
    rows = c // w
    raw = np.frombuffer(b, 'u1', rows * w * 2, 8 + n + o).reshape(w, 2, rows)
    z = raw[:, 0].astype('i4') | (raw[:, 1].astype('i4') << 8)
    d = (z >> 1) ^ -(z & 1)
    arr = np.cumsum(d, axis=1).astype('i2').T  # [x0, n0, x1, n1, base, top, name_idx]
    return arr, head.get('names') or []


TILES = {}
all_boxes = []
all_meta = []  # (tx, ty, idx, h, name)
tile_files = sorted(
    ((tuple(map(int, os.path.basename(f)[:-7].split('_'))), f) for f in glob.glob(f'{OUT}/b/*.bin.gz')),
    key=lambda item: item[0],
)
for (tx, ty), f in tile_files:
    I, names = read_tile_info(f)
    if not len(I):
        continue
    ox, oy = tx * TILE + 500.0, ty * TILE + 500.0
    x0 = ox + I[:, 0].astype('f8') / 4.0
    y0 = oy + I[:, 1].astype('f8') / 4.0
    x1 = ox + I[:, 2].astype('f8') / 4.0
    y1 = oy + I[:, 3].astype('f8') / 4.0
    h = np.maximum(1.0, (I[:, 5].astype('f8') - I[:, 4].astype('f8')) / 4.0)
    cx = (x0 + x1) * 0.5
    cy = (y0 + y1) * 0.5
    ni = I[:, 6].astype('i4')
    offset = len(all_boxes)
    TILES[tx, ty] = (offset, len(I))
    for idx in range(len(I)):
        all_boxes.append(shapely.box(x0[idx], y0[idx], x1[idx], y1[idx]))
        nm = names[ni[idx]] if 0 <= ni[idx] < len(names) else ''
        all_meta.append((tx, ty, idx, float(h[idx]), nm))

BLD_TREE = STRtree(all_boxes)
log('baked buildings:', len(all_boxes), 'across', len(TILES), 'tiles')

# ---- 2. OSM buildings & RÚIAN address nodes (cached in .geo/prague/records/osm_buildings.pkl)
OSM_PKL = f'{SRC}/osm_buildings.pkl'
if os.path.exists(OSM_PKL) and os.path.getsize(OSM_PKL):
    osm_polys, osm_attrs, addr_pts, addr_vals = pickle.load(open(OSM_PKL, 'rb'))
    log('loaded cached OSM metadata:', len(osm_polys), 'buildings,', len(addr_pts), 'address nodes')
else:
    pbf = f'{G}/osm/region.osm.pbf'
    log('extracting OSM building tags & RÚIAN addresses from', pbf)
    fab = osmium.geom.WKBFactory()
    PAD = 0.005
    inb = lambda lon, lat: WEST - PAD < lon < EAST + PAD and SOUTH - PAD < lat < NORTH + PAD
    osm_polys, osm_attrs = [], []
    addr_pts, addr_vals = [], []
    for o in osmium.FileProcessor(pbf).with_locations().with_areas():
        t = o.tags
        if not t:
            continue
        if o.is_node():
            if not ('addr:street' in t or 'addr:place' in t or 'wikidata' in t):
                continue
            if not inb(o.location.lon, o.location.lat):
                continue
            a = fmt_address(t)
            wd = (t.get('wikidata') or '').strip()
            if not a and not (wd.startswith('Q') and t.get('name')):
                continue
            x, y = fwd(o.location.lon, o.location.lat)
            addr_pts.append((float(x), float(y)))
            addr_vals.append((a, wd if wd.startswith('Q') else '', (t.get('name') or '').strip()))
            continue
        if o.is_area():
            btag = t.get('building')
            if not btag and not (t.get('wikidata') and (t.get('historic') or t.get('man_made') in ('tower', 'water_tower') or t.get('amenity') or t.get('tourism'))):
                continue
            a = fmt_address(t)
            u = fmt_use(t)
            fl = parse_floors(t.get('building:levels'))
            yr = parse_year(t.get('start_date'))
            wd = (t.get('wikidata') or '').strip()
            arch = (t.get('architect') or '').strip()
            style = fmt_style(t.get('building:architecture'))
            uskp = (t.get('heritage:ref') or t.get('ref:npu') or '').strip()
            if not (a or u or fl or yr or wd.startswith('Q') or arch or style or uskp):
                continue
            try:
                g = wkb.loads(fab.create_multipolygon(o), hex=True)
            except Exception:
                continue
            c = shapely.get_coordinates(g)
            if not len(c) or not inb(*c[0]):
                continue
            lg = to_local(g)
            if lg.is_empty:
                continue
            osm_polys.append(lg)
            osm_attrs.append({
                'a': a, 'u': u, 'f': fl, 'y': yr,
                'wd': wd if wd.startswith('Q') else '',
                'arch': arch, 'style': style, 'uskp': uskp,
                'n': (t.get('name') or '').strip(),
            })
    pickle.dump((osm_polys, osm_attrs, addr_pts, addr_vals), open(OSM_PKL, 'wb'), protocol=5)
    log('extracted OSM:', len(osm_polys), 'buildings,', len(addr_pts), 'address nodes')

# ---- 3. Build per-building record table indexed by global building index (0..len(all_boxes)-1)
RECS = [None] * len(all_boxes)
OSM_WD = {}  # qid -> list of global building indices that explicitly carry wikidata=Q...

OSM_TREE = STRtree(osm_polys)
pts_all = shapely.points(np.array([(b.bounds[0] + b.bounds[2]) * 0.5 for b in all_boxes]),
                         np.array([(b.bounds[1] + b.bounds[3]) * 0.5 for b in all_boxes]))

# Match baked building centroids inside OSM building polygons
bi, oi = OSM_TREE.query(pts_all, predicate='within')
matched_osm = np.full(len(all_boxes), -1, 'i4')
for b_idx, o_idx in zip(bi, oi):
    # If multiple polygons match (e.g. outer complex + inner building), prefer more specific (smaller area / more tags)
    prev = matched_osm[b_idx]
    if prev < 0 or osm_polys[o_idx].area < osm_polys[prev].area:
        matched_osm[b_idx] = o_idx

# Fallback: nearest OSM building within 4 m for slight IPR/OSM offsets
miss = np.flatnonzero(matched_osm < 0)
if len(miss):
    mb, mo = OSM_TREE.query_nearest(pts_all[miss], max_distance=4.0, all_matches=False)
    matched_osm[miss[mb]] = mo

for b_idx, o_idx in enumerate(matched_osm):
    if o_idx < 0:
        continue
    d = osm_attrs[o_idx]
    r = {}
    if d['a']:
        r['a'] = d['a']
    if d['y']:
        r['y'] = d['y']
    if d['u']:
        r['u'] = d['u']
    if d['f']:
        r['f'] = d['f']
    if d['arch'] or d['style'] or d['uskp']:
        r['h'] = [d['n'] or None, d['y'] or None, d['style'] or None, d['arch'] or None, d['uskp'] or '', None]
    if r:
        RECS[b_idx] = r
    if d['wd']:
        OSM_WD.setdefault(d['wd'], []).append(b_idx)

log('OSM matched:', sum(1 for r in RECS if r), 'buildings;', len(OSM_WD), 'explicit OSM wikidata tags')

# Attach RÚIAN address nodes to buildings lacking an address
if addr_pts:
    ap = np.array(addr_pts, 'f8')
    apt_geom = shapely.points(ap[:, 0], ap[:, 1])
    ai, bi2 = BLD_TREE.query(apt_geom, predicate='within')
    added_addr = 0
    for a_idx, b_idx in zip(ai, bi2):
        addr, wd, _nm = addr_vals[a_idx]
        if addr:
            r = RECS[b_idx]
            if r is None:
                RECS[b_idx] = {'a': addr}
                added_addr += 1
            elif 'a' not in r:
                r['a'] = addr
                added_addr += 1
        if wd:
            OSM_WD.setdefault(wd, []).append(b_idx)
    log('RÚIAN address nodes added:', added_addr)

# ---- 4. Attach Wikidata structures & Wikipedia / Commons links
WIKI = {}
try:
    WK_ALL = json.load(open(f'{SRC}/wikidata.json', encoding='utf-8'))
except OSError:
    WK_ALL = []
    log('no wikidata.json: run fetch_wiki.py first')

WK = [w for w in WK_ALL if w.get('b')]

if WK_ALL:
    wk_all_by_q = {w['q']: w for w in WK_ALL}
    placed_q = set()
    placed_b = {}  # b_idx -> (score, qid)

    def attach(b_idx, w, bonus=0):
        score = bonus \
              + (6 if (w.get('a') and not str(w['a']).startswith('cs:')) else (4 if w.get('a') else 0)) \
              + (2 if w.get('i') else 0) + (1 if w.get('uskp') else 0) \
              + (1 if w.get('arch') else 0) + (1 if w.get('y') else 0)
        prev = placed_b.get(b_idx)
        if prev and prev[0] >= score:
            return False
        placed_b[b_idx] = (score, w['q'])
        r = RECS[b_idx]
        if r is None:
            r = {}
            RECS[b_idx] = r
        if w.get('y') and 'y' not in r:
            r['y'] = w['y']
        arch = '; '.join(w.get('arch') or []) or None
        style = '; '.join(w.get('style') or []) or None
        uskp = w.get('uskp') or ''
        her = w.get('her') or None
        if arch or style or uskp or her:
            old_h = r.get('h') or [None, None, None, None, '', None]
            r['h'] = [
                w.get('n') or old_h[0],
                w.get('y') or old_h[1],
                style or old_h[2],
                arch or old_h[3],
                uskp or old_h[4],
                her or old_h[5],
            ]
        has_art = 1 if w.get('a') else 0
        has_img = 1 if w.get('i') else 0
        if has_art or has_img:
            r['wk'] = [w['q'], w.get('n') or str(w.get('a') or '').removeprefix('cs:'), has_art, has_img]
            WIKI[w['q']] = [w.get('a') or None, w.get('i') or None]
        placed_q.add(w['q'])
        return True

    # Pass A: exact OSM wikidata tag matches on building polygons (includes museums/theatres/institutions whose Wikidata P31 isn't Q811979)
    exact_hits = 0
    for qid, b_list in OSM_WD.items():
        w = wk_all_by_q.get(qid)
        if not w:
            continue
        for b_idx in b_list:
            if attach(b_idx, w, bonus=10):
                exact_hits += 1

    # Pass B: spatial matching for remaining Wikidata architectural structures (b == 1)
    rem = [w for w in WK if w['q'] not in placed_q]
    if rem:
        rx, ry = fwd(np.array([w['lon'] for w in rem]), np.array([w['lat'] for w in rem]))
        rpts = shapely.points(rx, ry)
        wi, bi3 = BLD_TREE.query(rpts, predicate='within')
        by_w = {}
        for w_idx, b_idx in zip(wi, bi3):
            by_w.setdefault(w_idx, []).append(b_idx)
        spatial_hits = 0
        for w_idx, b_list in by_w.items():
            # Prefer tallest/most prominent building containing the point
            best_b = max(b_list, key=lambda idx: (bool(all_meta[idx][4]), all_meta[idx][3]))
            if attach(best_b, rem[w_idx]):
                spatial_hits += 1
        # Nearest fallback (within 25 m) for items whose Wikidata pin is right outside the facade/tower base
        unmatched_w = [i for i in range(len(rem)) if i not in by_w]
        if unmatched_w:
            sub_pts = rpts[unmatched_w]
            ui, bi4 = BLD_TREE.query_nearest(sub_pts, max_distance=25.0, all_matches=False)
            for u_pos, b_idx in zip(ui, bi4):
                w_idx = unmatched_w[u_pos]
                if attach(b_idx, rem[w_idx]):
                    spatial_hits += 1
        log('Wikidata placed:', len(placed_q), 'unique items (', exact_hits, 'via OSM tag,', spatial_hits, 'spatial);', len(WIKI), 'with Wikipedia/photo')

# ---- 4b. IPR Praha Heritage Building Age Survey (Pražská památková rezervace — Stáří budov, 3,874 researched centre buildings)
PPR_FILE = f'{SRC}/ppr_stari_budov.json'
PPR_STYLES = (
    ('ST_ROMANSKY', 'Romanesque'), ('ST_GOTIKA', 'Gothic'), ('ST_RENES_MANYR', 'Renaissance'),
    ('ST_BAROK_ROKOK', 'Baroque'), ('ST_KLASICISM', 'Classicism'), ('ST_HISTOR_ELEKT', 'Historicism'),
    ('ST_SECES_MODERN', 'Art Nouveau'), ('ST_KUBIS_NAR_STYL', 'Cubism'),
    ('ST_PURIS_FUNKCIONAL', 'Functionalism'), ('ST_SORELA', 'Socialist Realism'),
    ('ST_INTER_BRUS_POZDM', 'Late Modernism'), ('ST_BRUT_SKULPT_HT', 'Brutalism / High-tech'),
    ('ST_POSTMODERNA', 'Postmodernism'), ('ST_INDUSTRIAL', 'Industrial'),
    ('ST_PANEL_DOMY', 'Panelák'), ('ST_SOUDOB_ARCH', 'Contemporary'),
)
try:
    if os.path.exists(PPR_FILE) and os.path.getsize(PPR_FILE):
        PPR = json.load(open(PPR_FILE, encoding='utf-8'))
    else:
        url = 'https://gp-dc.iprpraha.cz/arcgis/rest/services/app_ppr/ppr_stari_budov_body/MapServer/1/query'
        fields = ','.join(['OBJECTID', 'NAZEV', 'NAZEV_ALT', 'DATACE_PRESNA', 'AUTORI', *(k for k, _ in PPR_STYLES)])
        PPR, off = [], 0
        while True:
            j = requests.get(url, params=dict(
                where='1=1', outFields=fields, outSR=4326, geometryPrecision=6,
                resultOffset=off, resultRecordCount=2000, orderByFields='OBJECTID', f='json',
            ), headers={'User-Agent': 'LivingPrague/1.0'}, timeout=30).json()
            feats = j.get('features') or []
            for f in feats:
                g = f.get('geometry') or {}
                if 'x' in g and 'y' in g:
                    PPR.append({'a': f.get('attributes') or {}, 'x': g['x'], 'y': g['y']})
            off += len(feats)
            if not feats or not j.get('exceededTransferLimit'):
                break
        json.dump(PPR, open(PPR_FILE, 'w', encoding='utf-8'), separators=(',', ':'), ensure_ascii=False)
    if PPR:
        px, py = fwd(np.array([p['x'] for p in PPR]), np.array([p['y'] for p in PPR]))
        ppts = shapely.points(px, py)
        pi, bi_p = BLD_TREE.query(ppts, predicate='within')
        matched_p = {}
        for p_idx, b_idx in zip(pi, bi_p):
            matched_p.setdefault(p_idx, b_idx)
        miss_p = [i for i in range(len(PPR)) if i not in matched_p]
        if miss_p:
            ui, bi_p2 = BLD_TREE.query_nearest(ppts[miss_p], max_distance=10.0, all_matches=False)
            for u_pos, b_idx in zip(ui, bi_p2):
                matched_p[miss_p[u_pos]] = b_idx
        ppr_y = ppr_h = 0
        for p_idx, b_idx in matched_p.items():
            a = PPR[p_idx]['a']
            yr = parse_year(a.get('DATACE_PRESNA'))
            styles = [lbl for col, lbl in PPR_STYLES if a.get(col) is not None]
            style = '; '.join(styles[:4]) or None
            arch = re.sub(r'\s+', ' ', str(a.get('AUTORI') or '')).strip() or None
            nm = (a.get('NAZEV_ALT') or a.get('NAZEV') or '').strip() or None
            if not (yr or style or arch):
                continue
            r = RECS[b_idx]
            if r is None:
                r = {}
                RECS[b_idx] = r
            if yr:
                if 'y' not in r:
                    ppr_y += 1
                r['y'] = yr  # IPR archival research overrides unverified estimates
            if style or arch:
                old_h = r.get('h') or [None, None, None, None, '', None]
                r['h'] = [old_h[0] or nm, old_h[1] or yr, old_h[2] or style, old_h[3] or arch, old_h[4], old_h[5]]
                ppr_h += 1
        log(f'IPR PPR heritage survey: {len(PPR)} points, {len(matched_p)} matched ({ppr_y} new years, {ppr_h} style/architect)')
except Exception as ex:
    log('IPR PPR heritage survey skipped:', ex)

# ---- 5. Write per-tile record files <OUT>/r/<tx>_<ty>.json.gz, meta.json, wiki.json
os.makedirs(f'{OUT}/r', exist_ok=True)
for f in glob.glob(f'{OUT}/r/*'):
    os.remove(f)

tot = got = withy = withwk = withh = 0
H256 = hashlib.sha256()
for (tx, ty), (offset, n_bld) in sorted(TILES.items()):
    recs, out = [], []
    dedup = {}
    for idx in range(n_bld):
        r = RECS[offset + idx]
        if not r:
            out.append(-1)
            continue
        key = json.dumps(r, sort_keys=True, ensure_ascii=False)
        pos = dedup.get(key)
        if pos is None:
            pos = len(recs)
            dedup[key] = pos
            recs.append(r)
        out.append(pos)
        got += 1
        withy += 'y' in r
        withwk += 'wk' in r
        withh += 'h' in r
    tot += n_bld
    if recs:
        body = gzip.compress(json.dumps({'p': recs, 'b': out}, separators=(',', ':'), ensure_ascii=False).encode(), 9, mtime=0)
        H256.update(body)
        open(f'{OUT}/r/{tx}_{ty}.json.gz', 'wb').write(body)

assert tot == len(RECS), f'building count mismatch: {tot} != {len(RECS)}'
# Self-check: verify iconic Prague addresses landed in the tile & box matching their real coordinates
for ref_addr, ref_lat, ref_lon in (
    ('Rašínovo nábřeží 1981/80', 50.07541, 14.41411),
    ('Staroměstské náměstí 1/3', 50.08696, 14.42028),
):
    rx, ry = fwd(ref_lon, ref_lat)
    tx, ty = int(np.floor(rx / TILE)), int(np.floor(ry / TILE))
    ref_path = f'{OUT}/r/{tx}_{ty}.json.gz'
    if (tx, ty) in TILES and os.path.exists(ref_path):
        d = json.loads(gzip.open(ref_path).read())
        offset, _ = TILES[tx, ty]
        hits = [i for i, ri in enumerate(d['b']) if ri >= 0 and d['p'][ri].get('a') == ref_addr]
        assert hits, f'sanity check failed: {ref_addr} missing from tile {tx}_{ty}'
        box = all_boxes[offset + hits[0]]
        bx, by = (box.bounds[0] + box.bounds[2]) * 0.5, (box.bounds[1] + box.bounds[3]) * 0.5
        dist = float(np.hypot(bx - rx, by - ry))
        assert dist < 35.0, f'sanity check failed: {ref_addr} is {dist:.1f} m from expected coords'

meta = {
    'v': H256.hexdigest()[:10],
    'built': time.strftime('%Y-%m-%d'),
    'by': 'building',
    'sources': {
        'y': 'OpenStreetMap, IPR Praha (PPR) & Wikidata',
        'h': 'IPR Praha (Stáří budov PPR), Wikidata & NPÚ Památkový katalog',
    },
    'links': {
        'h': 'https://pamatkovykatalog.cz/uskp/podle-relevance/1/seznam/?uskp={id}',
    },
}
json.dump(meta, open(f'{OUT}/r/meta.json', 'w', encoding='utf-8'), separators=(',', ':'), ensure_ascii=False)
json.dump(WIKI, open(f'{OUT}/r/wiki.json', 'w', encoding='utf-8'), separators=(',', ':'), ensure_ascii=False)
log(
    f'records for {got}/{tot} buildings | {withy} with year built | {withh} with heritage/architecture | '
    f'{withwk} with Wikipedia/photo | {len(glob.glob(f"{OUT}/r/*.json.gz"))} tiles | '
    f'{sum(os.path.getsize(f) for f in glob.glob(f"{OUT}/r/*")) >> 10} kB | version {meta["v"]}'
)
