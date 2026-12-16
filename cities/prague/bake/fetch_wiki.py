"""Which Prague buildings have a Wikipedia article, Wikimedia Commons photo, architect, style, or Czech heritage listing (Wikidata CC0).
  fetch_wiki.py <G>/records      writes <G>/records/wikidata.json, once; delete it to refresh
Only the index and core architectural facts are baked: article text and photos are fetched on demand when a building card
is opened (server/src/main.ts, /city/wiki/...). English Wikipedia is preferred when available, with Czech Wikipedia as
fallback ('cs:<title>')."""
import json, os, re, sys, time, requests
from geo import S as SOUTH, W as WEST, N as NORTH, E as EAST

OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)
P = f'{OUT}/wikidata.json'
if os.path.exists(P) and os.path.getsize(P):
    sys.exit(0)

H = requests.Session()
H.headers['User-Agent'] = 'LivingPrague/1.0 (https://geoportalpraha.cz; open-data-client)'

Q_BOX = """SELECT ?item ?nameEn ?nameCs ?loc ?artEn ?artCs ?image ?type ?inception ?uskp ?heritage WHERE {
  SERVICE wikibase:box {
    ?item wdt:P625 ?loc .
    bd:serviceParam wikibase:cornerSouthWest "Point(%f %f)"^^geo:wktLiteral .
    bd:serviceParam wikibase:cornerNorthEast "Point(%f %f)"^^geo:wktLiteral .
  }
  OPTIONAL { ?item rdfs:label ?nameEn . FILTER(LANG(?nameEn) = "en") }
  OPTIONAL { ?item rdfs:label ?nameCs . FILTER(LANG(?nameCs) = "cs") }
  OPTIONAL { ?item wdt:P18 ?image }
  OPTIONAL { ?item wdt:P31 ?type }
  OPTIONAL { ?item wdt:P571 ?inception }
  OPTIONAL { ?item wdt:P762 ?uskp }
  OPTIONAL { ?item wdt:P1435 ?heritage }
  OPTIONAL { ?artEn schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> }
  OPTIONAL { ?artCs schema:about ?item ; schema:isPartOf <https://cs.wikipedia.org/> }
}"""

HERITAGE_LABELS = {
    'Q2398990': 'National cultural monument of the Czech Republic',
    'Q385405': 'Cultural monument of the Czech Republic',
    'Q9259': 'UNESCO World Heritage Site',
    'Q43113623': 'UNESCO World Heritage Site',
}


def sparql(query, timeout=60):
    for attempt in range(4):
        try:
            r = H.get('https://query.wikidata.org/sparql', params={'query': query, 'format': 'json'}, timeout=timeout)
            if r.status_code == 200:
                return r.json()['results']['bindings']
            if r.status_code in (429, 502, 503, 504):
                time.sleep(6 * (attempt + 1))
                continue
            return None
        except requests.RequestException:
            time.sleep(5 * (attempt + 1))
    return None


def parse_year(s):
    m = re.match(r'^(-?\d{3,4})', str(s or ''))
    if not m:
        return None
    y = int(m.group(1))
    return y if 900 <= y <= 2027 else None


items = {}


def square(w, s, e, n, depth=0):
    rows = sparql(Q_BOX % (w, s, e, n))
    time.sleep(1.2)
    if rows is None:
        if depth >= 4:
            raise SystemExit(f'wikidata: no answer for {w:.4f},{s:.4f} to {e:.4f},{n:.4f}')
        mx, my = (w + e) / 2, (s + n) / 2
        time.sleep(4)
        for q in ((w, s, mx, my), (mx, s, e, my), (w, my, mx, n), (mx, my, e, n)):
            square(*q, depth + 1)
        return
    for b in rows:
        q = b['item']['value'].rsplit('/', 1)[-1]
        loc = b['loc']['value']
        if not loc.startswith('Point('):
            continue
        lon, lat = (float(v) for v in loc[6:-1].split())
        it = items.setdefault(q, {'q': q, 'n': '', 'lat': lat, 'lon': lon})
        if 'nameEn' in b:
            it['n'] = b['nameEn']['value']
        elif 'nameCs' in b and not it['n']:
            it['n'] = b['nameCs']['value']
        if 'nameCs' in b:
            it['ncs'] = b['nameCs']['value']
        if 'artEn' in b:
            it['a'] = requests.utils.unquote(b['artEn']['value'].rsplit('/wiki/', 1)[-1]).replace('_', ' ')
        if 'artCs' in b and 'acs' not in it:
            it['acs'] = requests.utils.unquote(b['artCs']['value'].rsplit('/wiki/', 1)[-1]).replace('_', ' ')
        if 'image' in b and 'i' not in it:
            it['i'] = requests.utils.unquote(b['image']['value'].rsplit('/Special:FilePath/', 1)[-1])
        if 'type' in b:
            it.setdefault('t', set()).add(b['type']['value'].rsplit('/', 1)[-1])
        if 'inception' in b and 'y' not in it:
            y = parse_year(b['inception']['value'])
            if y:
                it['y'] = y
        if 'uskp' in b and 'uskp' not in it:
            it['uskp'] = b['uskp']['value'].strip()
        if 'heritage' in b:
            hq = b['heritage']['value'].rsplit('/', 1)[-1]
            if hq in HERITAGE_LABELS:
                it.setdefault('her', set()).add(HERITAGE_LABELS[hq])


RAW = f'{OUT}/raw_items.json'
items = {}
if os.path.exists(RAW) and os.path.getsize(RAW):
    items = json.load(open(RAW, encoding='utf-8'))
    for v in items.values():
        if 't' in v:
            v['t'] = set(v['t'])
        if 'her' in v:
            v['her'] = set(v['her'])
    print(f'loaded {len(items)} cached raw items', flush=True)
else:
    # Use 4x4 grid (subdivided automatically in dense Old Town if needed)
    K = 4
    for i in range(K):
        for j in range(K):
            square(
                WEST + (EAST - WEST) * i / K,
                SOUTH + (NORTH - SOUTH) * j / K,
                WEST + (EAST - WEST) * (i + 1) / K,
                SOUTH + (NORTH - SOUTH) * (j + 1) / K,
            )
            print(f'square {i},{j}: {len(items)} items so far', flush=True)
    # Keep only items with article, image, or Czech heritage ID before saving cache
    items = {k: v for k, v in items.items() if v.get('a') or v.get('acs') or v.get('i') or v.get('uskp')}
    json.dump(
        {k: {**v, **({'t': sorted(v['t'])} if 't' in v else {}), **({'her': sorted(v['her'])} if 'her' in v else {})} for k, v in items.items()},
        open(RAW, 'w', encoding='utf-8'),
        separators=(',', ':'),
        ensure_ascii=False,
    )
    print(f'cached {len(items)} candidate items', flush=True)

# Filter to architectural structures (subclass of wd:Q811979) so streets/events/statues are not attached to buildings
kinds = sorted({t for v in items.values() for t in v.get('t', ())})
built = set()
print(f'classifying {len(kinds)} Wikidata classes...', flush=True)


def classify_batch(batch):
    q = 'SELECT ?t WHERE { VALUES ?t { %s } ?t wdt:P279* wd:Q811979 }' % ' '.join('wd:' + t for t in batch)
    rows = sparql(q, timeout=30)
    if rows is not None:
        return {b['t']['value'].rsplit('/', 1)[-1] for b in rows}
    if len(batch) <= 8:
        return set()
    mid = len(batch) // 2
    return classify_batch(batch[:mid]) | classify_batch(batch[mid:])


for k in range(0, len(kinds), 50):
    built |= classify_batch(kinds[k:k + 50])
    if (k // 50) % 5 == 0 or k + 50 >= len(kinds):
        print(f'  classified {min(k + 50, len(kinds))}/{len(kinds)} ({len(built)} structure classes)', flush=True)
    time.sleep(0.5)

for v in items.values():
    v['b'] = 1 if built & v.pop('t', set()) else 0

# Enrich architectural structures with architect (P84) and architectural style (P149)
struct_ids = sorted(q for q, v in items.items() if v['b'] and (v.get('a') or v.get('acs') or v.get('i') or v.get('uskp')))
print(f'enriching {len(struct_ids)} structures with architect & style...', flush=True)
for k in range(0, len(struct_ids), 250):
    batch = ' '.join('wd:' + q for q in struct_ids[k:k + 250])
    q = f"""SELECT ?item ?archEn ?archCs ?styleEn ?styleCs WHERE {{
      VALUES ?item {{ {batch} }}
      OPTIONAL {{ ?item wdt:P84 ?arch .
        OPTIONAL {{ ?arch rdfs:label ?archEn . FILTER(LANG(?archEn) = "en") }}
        OPTIONAL {{ ?arch rdfs:label ?archCs . FILTER(LANG(?archCs) = "cs") }}
      }}
      OPTIONAL {{ ?item wdt:P149 ?style .
        OPTIONAL {{ ?style rdfs:label ?styleEn . FILTER(LANG(?styleEn) = "en") }}
        OPTIONAL {{ ?style rdfs:label ?styleCs . FILTER(LANG(?styleCs) = "cs") }}
      }}
    }}"""
    rows = sparql(q, timeout=35)
    if rows:
        for b in rows:
            qid = b['item']['value'].rsplit('/', 1)[-1]
            it = items.get(qid)
            if not it:
                continue
            arch = (b.get('archEn') or b.get('archCs') or {}).get('value')
            style = (b.get('styleEn') or b.get('styleCs') or {}).get('value')
            if arch:
                it.setdefault('arch', set()).add(arch)
            if style:
                it.setdefault('style', set()).add(style)
    if (k // 250) % 5 == 0 or k + 250 >= len(struct_ids):
        print(f'  enriched {min(k + 250, len(struct_ids))}/{len(struct_ids)}', flush=True)
    time.sleep(0.5)

out = []
for v in items.values():
    if not (v.get('a') or v.get('acs') or v.get('i') or v.get('uskp')):
        continue
    # Choose English Wikipedia article when available, else Czech Wikipedia prefixed with 'cs:'
    art = v.get('a') or (f"cs:{v['acs']}" if v.get('acs') else None)
    rec = {
        'q': v['q'],
        'n': v['n'] or v.get('ncs') or '',
        'lat': round(v['lat'], 6),
        'lon': round(v['lon'], 6),
        'b': v['b'],
    }
    if art:
        rec['a'] = art
    if v.get('i'):
        rec['i'] = v['i']
    if v.get('y'):
        rec['y'] = v['y']
    if v.get('uskp'):
        rec['uskp'] = v['uskp']
    if v.get('her'):
        rec['her'] = '; '.join(sorted(v['her']))
    if v.get('arch'):
        rec['arch'] = sorted(v['arch'])[:6]
    if v.get('style'):
        rec['style'] = sorted(v['style'])[:4]
    out.append(rec)

json.dump(out, open(P, 'w', encoding='utf-8'), separators=(',', ':'), ensure_ascii=False)
print(
    len(kinds), 'kinds,', len(built), 'structures;',
    sum(v['b'] for v in out), 'kept structures |',
    sum(1 for v in out if v.get('a') and not str(v['a']).startswith('cs:')), 'EN articles,',
    sum(1 for v in out if str(v.get('a', '')).startswith('cs:')), 'CS articles,',
    sum(1 for v in out if v.get('i')), 'photos,',
    sum(1 for v in out if v.get('uskp')), 'Czech heritage monuments',
)
