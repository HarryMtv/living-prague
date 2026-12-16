/**
 * Give every vertex of Prague's baked buildings the year its building was built, so the page can show Prague through the
 * centuries (panel T -> The city in a year).      npx tsx cities/prague/bake/years.ts <OUT>
 * Reads the building tiles (b near, m middle, l far) and the records beside them (r/, made by records.py); writes
 * <OUT>/years/<kind>/<tx>_<ty>.bin.gz and <OUT>/years/meta.json. The 3D tiles themselves are not changed.
 *
 * Uses a 40 m grid over building boxes so both welded and triangle-soup meshes (IPR Praha 3D I3S) assign quickly.
 * Output is RLE pairs of uint16 [count, year] in vertex order; year 0 means unknown age, and such buildings always show.
 */
import { gunzipSync, gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodeTile } from '../../../web/src/engine/codec.ts';

const OUT = process.argv[2];
if (!OUT) throw new Error('Usage: npx tsx cities/prague/bake/years.ts <OUT>');

const tile = (kind: string, key: string) => {
  const f = join(OUT, kind, key + '.bin.gz');
  if (!existsSync(f)) return null;
  const z = gunzipSync(readFileSync(f));
  return decodeTile(z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer);
};
const records = (key: string): { p: { y?: number }[]; b: number[] } | null => {
  const f = join(OUT, 'r', key + '.json.gz');
  return existsSync(f) ? JSON.parse(gunzipSync(readFileSync(f)).toString()) : null;
};

const CELL = 40;
const cellKey = (cx: number, cy: number) => `${cx},${cy}`;

function buildGrid(boxes: Float64Array) {
  const grid = new Map<string, number[]>();
  const nb = boxes.length / 6;
  for (let b = 0; b < nb; b++) {
    const o = b * 6;
    const x0 = Math.floor((boxes[o] - 2) / CELL), x1 = Math.floor((boxes[o + 2] + 2) / CELL);
    const y0 = Math.floor((boxes[o + 1] - 2) / CELL), y1 = Math.floor((boxes[o + 3] + 2) / CELL);
    for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) {
      const k = cellKey(cx, cy);
      let l = grid.get(k);
      if (!l) grid.set(k, (l = []));
      l.push(b);
    }
  }
  return grid;
}

/** For each vertex, the year of the building it belongs to (0 when unknown). */
function years(pos: Int16Array, idx: Uint16Array | Uint32Array, boxes: Float64Array, yearOf: Uint16Array): Uint16Array {
  const n = pos.length / 4;
  const parent = new Int32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;
  const find = (a: number): number => {
    while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; }
    return a;
  };
  for (let i = 0; i < idx.length; i += 3) {
    const a = find(idx[i]), b = find(idx[i + 1]), c = find(idx[i + 2]);
    if (b !== a) parent[b] = a;
    if (c !== a) parent[c] = a;
  }

  // Extent of each connected piece in metres from tile centre: [minX, minN, maxX, maxN, maxY]
  const ext = new Map<number, [number, number, number, number, number]>();
  for (let v = 0; v < n; v++) {
    const r = find(v), x = pos[v * 4] / 16, y = pos[v * 4 + 1] / 16, nn = -pos[v * 4 + 2] / 16;
    const e = ext.get(r);
    if (!e) ext.set(r, [x, nn, x, nn, y]);
    else {
      if (x < e[0]) e[0] = x;
      if (nn < e[1]) e[1] = nn;
      if (x > e[2]) e[2] = x;
      if (nn > e[3]) e[3] = nn;
      if (y > e[4]) e[4] = y;
    }
  }

  const grid = buildGrid(boxes);
  const yr = new Map<number, number>(), T = 0.8;
  for (const [r, e] of ext) {
    const cx = (e[0] + e[2]) * 0.5, cn = (e[1] + e[3]) * 0.5;
    const cand = grid.get(cellKey(Math.floor(cx / CELL), Math.floor(cn / CELL)));
    if (!cand) { yr.set(r, 0); continue; }
    let best = -1, area = Infinity;
    for (let j = 0; j < cand.length; j++) {
      const b = cand[j], k = b * 6;
      if (e[0] < boxes[k] - T || e[1] < boxes[k + 1] - T || e[2] > boxes[k + 2] + T || e[3] > boxes[k + 3] + T || e[4] > boxes[k + 5] + 1.8) continue;
      const a = (boxes[k + 2] - boxes[k]) * (boxes[k + 3] - boxes[k + 1]);
      if (a < area) { area = a; best = b; }
    }
    if (best < 0) {
      for (let j = 0; j < cand.length; j++) {
        const b = cand[j], k = b * 6;
        if (cx < boxes[k] || cn < boxes[k + 1] || cx > boxes[k + 2] || cn > boxes[k + 3]) continue;
        if (Math.abs(e[4] - boxes[k + 5]) > Math.max(5, 0.3 * (boxes[k + 5] - boxes[k + 4]))) continue;
        const a = (boxes[k + 2] - boxes[k]) * (boxes[k + 3] - boxes[k + 1]);
        if (a < area) { area = a; best = b; }
      }
    }
    yr.set(r, best < 0 ? 0 : yearOf[best]);
  }

  const out = new Uint16Array(n);
  for (let v = 0; v < n; v++) out[v] = yr.get(find(v))!;
  return out;
}

const runs = (y: Uint16Array) => {
  const o: number[] = [];
  for (let i = 0; i < y.length;) {
    let j = i;
    while (j < y.length && y[j] === y[i] && j - i < 65535) j++;
    o.push(j - i, y[i]);
    i = j;
  }
  return new Uint16Array(o);
};

const keys = readdirSync(join(OUT, 'b')).filter((f) => f.endsWith('.bin.gz')).map((f) => f.slice(0, -7));
rmSync(join(OUT, 'years'), { recursive: true, force: true });

const hash = createHash('sha256');
let tiles = 0, verts = 0, dated = 0, bytes = 0, pieces = 0;
const have: Record<string, string[]> = {};
const by: Record<string, [number, number]> = {};

const known = new Map<string, { boxes: Float64Array; yearOf: Uint16Array } | null>();
function boxesOf(key: string) {
  if (known.has(key)) return known.get(key)!;
  const rec = records(key), b = rec ? tile('b', key) : null;
  let out: { boxes: Float64Array; yearOf: Uint16Array } | null = null;
  if (rec && b?.s.info) {
    const I = b.s.info as Int16Array, nb = I.length / 7;
    const boxes = new Float64Array(nb * 6), yearOf = new Uint16Array(nb);
    for (let k = 0; k < nb; k++) {
      boxes.set([I[k * 7] / 4, I[k * 7 + 1] / 4, I[k * 7 + 2] / 4, I[k * 7 + 3] / 4, I[k * 7 + 4] / 4, I[k * 7 + 5] / 4], k * 6);
      const r = rec.b[k];
      yearOf[k] = r >= 0 ? rec.p[r].y ?? 0 : 0;
    }
    if (yearOf.some((y) => y > 0)) out = { boxes, yearOf };
  }
  known.set(key, out);
  return out;
}

function write(kind: string, key: string, boxes: Float64Array, yearOf: Uint16Array) {
  const d = tile(kind, key);
  if (!d?.s.p) return;
  const y = years(d.s.p as Int16Array, d.s.i as Uint16Array | Uint32Array, boxes, yearOf);
  const r = runs(y);
  const body = gzipSync(Buffer.from(r.buffer, r.byteOffset, r.byteLength), { level: 9 });
  mkdirSync(join(OUT, 'years', kind), { recursive: true });
  writeFileSync(join(OUT, 'years', kind, key + '.bin.gz'), body);
  hash.update(body);
  tiles++; verts += y.length; bytes += body.length; pieces += r.length / 2;
  let got = 0;
  for (const v of y) if (v) got++;
  dated += got;
  (have[kind] ??= []).push(key);
  const k = (by[kind] ??= [0, 0]);
  k[0] += got; k[1] += y.length;
}

for (const key of keys) {
  const k = boxesOf(key);
  if (k) {
    write('b', key, k.boxes, k.yearOf);
    write('m', key, k.boxes, k.yearOf);
  }
}

// Far tiles (4 km x 4 km) combine up to 16 near tiles shifted to the far tile's centre
for (const f of existsSync(join(OUT, 'l')) ? readdirSync(join(OUT, 'l')) : []) {
  if (!f.endsWith('.bin.gz')) continue;
  const key = f.slice(0, -7), [X, Y] = key.split('_').map(Number);
  const bs: number[] = [], ys: number[] = [];
  for (let tx = X * 4; tx < X * 4 + 4; tx++) for (let ty = Y * 4; ty < Y * 4 + 4; ty++) {
    const k = boxesOf(`${tx}_${ty}`);
    if (!k) continue;
    const dx = tx * 1000 + 500 - (X * 4000 + 2000), dn = ty * 1000 + 500 - (Y * 4000 + 2000);
    for (let q = 0; q < k.yearOf.length; q++) {
      bs.push(k.boxes[q * 6] + dx, k.boxes[q * 6 + 1] + dn, k.boxes[q * 6 + 2] + dx, k.boxes[q * 6 + 3] + dn, k.boxes[q * 6 + 4], k.boxes[q * 6 + 5]);
      ys.push(k.yearOf[q]);
    }
  }
  if (ys.length) write('l', key, Float64Array.from(bs), Uint16Array.from(ys));
}

const v = hash.digest('hex').slice(0, 10);
writeFileSync(
  join(OUT, 'years', 'meta.json'),
  JSON.stringify({ v, built: new Date().toISOString().slice(0, 10), from: 1790, to: new Date().getFullYear(), tiles: have }),
);
console.log(Object.entries(by).map(([k, [d, n]]) => `${k}: ${((100 * d) / Math.max(n, 1)).toFixed(1)}% of ${n} vertices dated`).join(' | '));
console.log(`${tiles} tile files, ${verts} vertices, ${((100 * dated) / Math.max(verts, 1)).toFixed(1)}% with a year, ${pieces} runs, ${(bytes / 1024).toFixed(0)} kB, version ${v}`);
