"""Decode IPR Praha I3S Draco leaves into per-tile lists of welded 3D building meshes in local metres (x, n, z)."""
import sys, os, json, struct, pickle, collections
import numpy as np, DracoPy
from multiprocessing import Pool

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..', '..', 'tools', 'bake'))
from geo import *

SRC, OUT = sys.argv[1], sys.argv[2]

def dbl(b, key, d):
    i = b.find(key)
    return struct.unpack_from('<d', b, i + len(key) + 1)[0] if i >= 0 else d

def leaf(n):
    g = n['mesh']['geometry']['resource']
    p = f'{SRC}/{g}.drc'
    if not os.path.exists(p):
        return []
    raw = open(p, 'rb').read()
    m = DracoPy.decode(raw)
    sx, sy = dbl(raw[:400], b'i3s-scale_x', 1 / M_LON), dbl(raw[:400], b'i3s-scale_y', 1 / M_LAT)
    c = n['obb']['center']
    P = np.asarray(m.points, 'f8')
    if not len(P):
        return []
    x, nn = fwd(P[:, 0] * sx + c[0], P[:, 1] * sy + c[1])
    z = P[:, 2] + c[2]
    Q = np.column_stack([x, nn, z])
    fi_attr = [t for t in m.attributes if t['num_components'] == 1]
    if not fi_attr:
        return []
    fi = np.asarray(fi_attr[0]['data']).reshape(-1)
    F = np.asarray(m.faces)
    if not len(F):
        return []
    ff = fi[F[:, 0]]
    order = np.argsort(ff, kind='stable')
    F = F[order]
    ff = ff[order]
    uniq, starts = np.unique(ff, return_index=True)
    ends = np.append(starts[1:], len(ff))
    out = []
    for s, e in zip(starts, ends):
        if e <= s:
            continue
        f = F[s:e]
        key = np.round(Q[f.ravel()] * 16).astype('i8')
        u, inv_ = np.unique(key, axis=0, return_inverse=True)
        f2 = inv_.reshape(-1, 3)
        ok = (f2[:, 0] != f2[:, 1]) & (f2[:, 1] != f2[:, 2]) & (f2[:, 0] != f2[:, 2])
        f2 = f2[ok]
        if len(f2) < 2:
            continue
        srt = np.sort(f2, axis=1)
        _, ui = np.unique(srt, axis=0, return_index=True)
        f2 = f2[np.sort(ui)]
        v = u / 16.0
        # drop downward-facing bottom caps
        z0 = v[:, 2].min()
        tri = v[f2]
        nz = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
        flat = np.abs(nz[:, 2]) > 0.98 * (np.linalg.norm(nz, axis=1) + 1e-9)
        bot = flat & (tri[:, :, 2].max(1) < z0 + 0.4) & (v[:, 2].max() - z0 > 2.0)
        f2 = f2[~bot]
        if len(f2) < 2:
            continue
        out.append((v.astype('f4'), f2.astype('i4')))
    return out

if __name__ == '__main__':
    nodes = [n for n in json.load(open(f'{SRC}/nodes.json')) if n.get('mesh') and not n.get('children')]
    T = collections.defaultdict(list)
    n_mod = 0
    tris = 0
    seen = set()
    ncpu = min(16, max(4, (os.cpu_count() or 8) - 1))
    with Pool(ncpu) as pool:
        for L in pool.imap_unordered(leaf, nodes, chunksize=4):
            for v, f in L:
                lo, hi = v.min(0), v.max(0)
                c = (lo + hi) / 2
                if not (X0 <= c[0] <= X1 and N0 <= c[1] <= N1):
                    continue
                key = (round(float(c[0]), 1), round(float(c[1]), 1), round(float(hi[2]), 1), len(f))
                if key in seen:
                    continue
                seen.add(key)
                n_mod += 1
                tris += len(f)
                T[(int(c[0] // TILE), int(c[1] // TILE))].append((v, f))
    print(f'{n_mod} Prague 3D buildings, {tris} tris across {len(T)} tiles', flush=True)
    pickle.dump(dict(T), open(OUT, 'wb'), protocol=5)
