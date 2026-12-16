"""Download every leaf node of Prague's official IPR Praha 3D building SceneServer (CC BY 4.0)."""
import json, os, sys, time
import requests, concurrent.futures as cf

OUT = sys.argv[1]
S = 'https://tiles.arcgis.com/tiles/gq83QRPZyW6Vjlnn/arcgis/rest/services/budovy_ipr_4326/SceneServer/layers/0'
os.makedirs(OUT, exist_ok=True)

s = requests.Session()
s.headers.update({'User-Agent': 'open-data-client/1.0'})

def get(u):
    for k in range(5):
        try:
            r = s.get(u, timeout=60)
            if r.status_code == 200:
                return r.content
            if r.status_code == 404:
                return None
        except requests.RequestException:
            pass
        time.sleep(1 + 2 * k)
    raise SystemExit('failed ' + u)

nodes_path = f'{OUT}/nodes.json'
if os.path.exists(nodes_path):
    nodes = json.load(open(nodes_path))
else:
    nodes = []
    i = 0
    while True:
        c = get(f'{S}/nodepages/{i}')
        if not c:
            break
        try:
            page = json.loads(c).get('nodes')
        except Exception:
            break
        if not page:
            break
        nodes += page
        i += 1
        if len(page) < 64:
            break
    json.dump(nodes, open(nodes_path, 'w'))

leaf = [n for n in nodes if n.get('mesh') and not n.get('children')]
print(len(nodes), 'nodes', len(leaf), 'leaves', sum(n['mesh']['geometry'].get('vertexCount', 0) for n in leaf), 'verts', flush=True)

jobs = []
for n in leaf:
    g = n['mesh']['geometry']['resource']
    jobs.append((f'{S}/nodes/{g}/geometries/1', f'{OUT}/{g}.drc'))

done = 0
def run(j):
    global done
    u, p = j
    if os.path.exists(p) and os.path.getsize(p) > 0:
        return
    c = get(u)
    if c is not None:
        open(p + '.part', 'wb').write(c)
        os.replace(p + '.part', p)

with cf.ThreadPoolExecutor(16) as ex:
    for idx, _ in enumerate(ex.map(run, jobs), 1):
        if idx % 200 == 0 or idx == len(jobs):
            print(f'downloaded {idx}/{len(jobs)} leaves', flush=True)
print('done', len(jobs), flush=True)
