/** Fetches and decodes tiles off the main thread, including grounding floating OSM building components. */
import { decodeTile } from './codec.ts';

const post = postMessage as unknown as (m: unknown, t?: Transferable[]) => void;

interface HeightGrid {
  data: Float32Array;
  gx0: number;
  gn0: number;
  cell: number;
  gw: number;
  gh: number;
}
let hg: HeightGrid | null = null;

function sampleHeight(x: number, z: number): number {
  const m = hg!;
  const fx = Math.min(Math.max((x - m.gx0) / m.cell, 0), m.gw - 1.001);
  const fn = Math.min(Math.max((-z - m.gn0) / m.cell, 0), m.gh - 1.001);
  const i = fx | 0,
    j = fn | 0,
    a = fx - i,
    b = fn - j,
    H = m.data,
    o = j * m.gw + i;
  return (H[o] * (1 - a) + H[o + 1] * a) * (1 - b) + (H[o + m.gw] * (1 - a) + H[o + m.gw + 1] * a) * b;
}

/**
 * Grounds floating building components caused by erroneous OSM `min_height` tags on steep hills
 * (e.g. Prague Castle wings floating ~20 m above the courtyard). Runs off the main thread.
 */
function groundFloatingBuildings(cx: number, cz: number, p: Int16Array, idx: Uint16Array | Uint32Array) {
  const nV = p.length / 4;
  if (!nV || !idx.length || !hg) return;
  const parent = new Int32Array(nV);
  for (let i = 0; i < nV; i++) parent[i] = i;
  const find = (x: number) => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  for (let k = 0; k < idx.length; k += 3) {
    const a = idx[k],
      b = idx[k + 1],
      c = idx[k + 2];
    if (a === b && b === c) continue;
    const ra = find(a),
      rb = find(b),
      rc = find(c);
    if (ra !== rb) parent[rb] = ra;
    if (ra !== rc) parent[rc] = ra;
  }

  interface Comp {
    verts: number[];
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
    minY: number;
    maxY: number;
    sumGH: number;
  }
  const map = new Map<number, Comp>();
  for (let v = 0; v < nV; v++) {
    const r = find(v);
    const o = v * 4;
    const x = cx + p[o] * 0.0625,
      y = p[o + 1] * 0.0625,
      z = cz + p[o + 2] * 0.0625;
    const gh = sampleHeight(x, z);
    let c = map.get(r);
    if (!c) {
      c = { verts: [], minX: x, maxX: x, minZ: z, maxZ: z, minY: y, maxY: y, sumGH: 0 };
      map.set(r, c);
    }
    c.verts.push(v);
    if (x < c.minX) c.minX = x;
    if (x > c.maxX) c.maxX = x;
    if (z < c.minZ) c.minZ = z;
    if (z > c.maxZ) c.maxZ = z;
    if (y < c.minY) c.minY = y;
    if (y > c.maxY) c.maxY = y;
    c.sumGH += gh;
  }

  const comps = Array.from(map.values());
  comps.sort((a, b) => a.minY - b.minY);

  const CELL = 4,
    G = 264,
    X0 = cx - 528,
    Z0 = cz - 528;
  const topY = new Float32Array(G * G).fill(-1e9);
  const dropAt = new Float32Array(G * G);
  const dropped: [number, number, number, number, number, number, number][] = [];

  for (const c of comps) {
    if (c.verts.length < 4) continue;
    const avgGH = c.sumGH / c.verts.length;
    let supported = 0,
      inhSum = 0,
      inhN = 0;
    for (let i = 0; i < c.verts.length; i++) {
      const o = c.verts[i] * 4;
      const gx = Math.floor((cx + p[o] * 0.0625 - X0) / CELL);
      const gz = Math.floor((cz + p[o + 2] * 0.0625 - Z0) / CELL);
      if (gx < 0 || gx >= G || gz < 0 || gz >= G) continue;
      const gi = gz * G + gx;
      if (topY[gi] >= c.minY - 3.5) {
        supported++;
        if (dropAt[gi] > 0) {
          inhSum += dropAt[gi];
          inhN++;
        }
      }
    }
    const supRatio = supported / c.verts.length;
    const span = Math.max(c.maxX - c.minX, c.maxZ - c.minZ);
    const midX = (c.minX + c.maxX) * 0.5,
      midZ = (c.minZ + c.maxZ) * 0.5;
    let drop = 0;
    if (supRatio >= 0.2) {
      if (inhN > 0) drop = inhSum / inhN;
    } else {
      let parentDrop = 0;
      for (let d = dropped.length - 1; d >= 0; d--) {
        const b = dropped[d];
        if (
          midX >= b[0] - 2 &&
          midX <= b[1] + 2 &&
          midZ >= b[2] - 2 &&
          midZ <= b[3] + 2 &&
          c.minY >= b[4] - 4 &&
          c.minY <= b[5] + 20
        ) {
          parentDrop = b[6];
          break;
        }
      }
      if (parentDrop > 0) drop = parentDrop;
      else if (span > 10 && c.minY > avgGH + 4.5) drop = c.minY - (avgGH - 1.5);
    }

    if (drop > 0.5) {
      const dy = Math.round(drop * 16);
      const dvh = Math.round(drop * 8);
      for (let i = 0; i < c.verts.length; i++) {
        const o = c.verts[i] * 4;
        p[o + 1] = Math.max(-32767, p[o + 1] - dy);
        p[o + 3] = Math.max(-32767, p[o + 3] - dvh);
      }
      if (span > 10) dropped.push([c.minX, c.maxX, c.minZ, c.maxZ, c.minY, c.maxY, drop]);
    }

    for (let i = 0; i < c.verts.length; i++) {
      const o = c.verts[i] * 4;
      const gx = Math.floor((cx + p[o] * 0.0625 - X0) / CELL);
      const gz = Math.floor((cz + p[o + 2] * 0.0625 - Z0) / CELL);
      if (gx < 0 || gx >= G || gz < 0 || gz >= G) continue;
      const gi = gz * G + gx;
      if (c.maxY > topY[gi]) {
        topY[gi] = c.maxY;
        dropAt[gi] = drop;
      }
    }
  }
}

onmessage = async (
  e: MessageEvent<{
    type?: string;
    id?: number;
    url?: string;
    kind?: string;
    cx?: number;
    cz?: number;
    hg?: HeightGrid;
  }>,
) => {
  if (e.data.type === 'height' && e.data.hg) {
    hg = e.data.hg;
    return;
  }
  const { id, url, kind, cx, cz } = e.data;
  try {
    const r = await fetch(url!);
    if (!r.ok) throw new Error(String(r.status));
    const { head, s } = decodeTile(await r.arrayBuffer());
    if ((kind === 'b' || kind === 'm') && hg && s.p && s.i && typeof cx === 'number' && typeof cz === 'number') {
      groundFloatingBuildings(cx, cz, s.p, s.i);
    }
    let bytes = 0;
    const t = Object.values(s).map((a: any) => {
      bytes += a.byteLength;
      return a.buffer as ArrayBuffer;
    });
    post({ id, head, s, bytes }, t);
  } catch (err) {
    post({ id, error: String(err) });
  }
};
