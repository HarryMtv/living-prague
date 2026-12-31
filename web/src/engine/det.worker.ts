import { decodeTile } from './codec.ts';

// Must match PAL in ground.ts and MAT in tools/bake/bake.py
const PAL = [
  '#cdc5b3',
  '#a3b57c',
  '#869b68',
  '#adbb85',
  '#93b070',
  '#a9b68c',
  '#a6ba7d',
  '#e6d8b4',
  '#a5ad84',
  '#b3ada2',
  '#c9c4ae',
  '#d4cabb',
  '#c9c3b8',
  '#d2cfb4',
  '#b8b0a3',
  '#cdb997',
  '#b9b4aa',
  '#d9cbb3',
  '#b9bd96',
  '#bdb9b0',
  '#b39f84',
  '#a1988a',
  '#b56a50',
  '#cdb58b',
  '#9ba878',
  '#9fb07c',
  '#6fb7c4',
  '#c3bbac',
  '#d6cbb4',
  '#a19b90',
  '#86837f',
  '#7a7774',
  '#6f6d6b',
  '#6e6f72',
  '#8a8987',
  '#8d8274',
  '#9c948a',
  '#4f7f8e',
  '#b2aca2',
  '#a0685a',
  '#c8c0b0',
];

// Independent RGB mask channels (allows smooth LinearFilter + Canvas AA with zero false halos):
// R = vegetation, G = sidewalk/plaza/footpath, B = road/rail, black = urban land/yard
function maskColor(m: number): string {
  if ((m >= 1 && m <= 6) || m === 8 || m === 18 || m === 24 || m === 25) return '#f00';
  if (m === 17 || m === 27 || m === 28 || m === 40) return '#0f0';
  if ((m >= 29 && m <= 35) || m === 39) return '#00f';
  return '#000';
}

function drawMeshByMat(
  ctx: OffscreenCanvasRenderingContext2D,
  mctx: OffscreenCanvasRenderingContext2D,
  p: Int16Array,
  a: Uint8Array,
  idx: Uint16Array | Uint32Array,
  S: number,
  MS: number,
  matFilter: (m: number) => boolean,
  order: number[],
) {
  const byMat = new Map<number, number[]>();
  for (let k = 0; k + 2 < idx.length; k += 3) {
    const i0 = idx[k],
      i1 = idx[k + 1],
      i2 = idx[k + 2];
    const m = a[i0 * 4];
    if (!matFilter(m)) continue;
    let list = byMat.get(m);
    if (!list) byMat.set(m, (list = []));
    list.push(i0, i1, i2);
  }
  const mats = order.length ? order.filter((m) => byMat.has(m)) : [...byMat.keys()];
  const kS = S / 1000,
    kM = MS / 1000;
  for (const m of mats) {
    const tris = byMat.get(m)!;
    const col = PAL[m] ?? PAL[0];
    ctx.beginPath();
    mctx.beginPath();
    for (let i = 0; i < tris.length; i += 3) {
      const p0 = tris[i] * 4,
        p1 = tris[i + 1] * 4,
        p2 = tris[i + 2] * 4;
      const x0 = p[p0] * 0.0625 + 500,
        z0 = p[p0 + 2] * 0.0625 + 500;
      const x1 = p[p1] * 0.0625 + 500,
        z1 = p[p1 + 2] * 0.0625 + 500;
      const x2 = p[p2] * 0.0625 + 500,
        z2 = p[p2 + 2] * 0.0625 + 500;
      ctx.moveTo(x0 * kS, z0 * kS);
      ctx.lineTo(x1 * kS, z1 * kS);
      ctx.lineTo(x2 * kS, z2 * kS);
      ctx.closePath();
      mctx.moveTo(x0 * kM, z0 * kM);
      mctx.lineTo(x1 * kM, z1 * kM);
      mctx.lineTo(x2 * kM, z2 * kM);
      mctx.closePath();
    }
    ctx.fillStyle = col;
    ctx.fill();
    mctx.fillStyle = maskColor(m);
    mctx.fill();
  }
}

/** Extract road & rail ribbon quads from overlay geometry to paint crisp curbs, lane markings, and tram rails. */
function drawRoadDetails(
  ctx: OffscreenCanvasRenderingContext2D,
  p: Int16Array,
  a: Uint8Array,
  idx: Uint16Array | Uint32Array,
  S: number,
) {
  const kS = S / 1000;
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'round';

  // Collect strips for lane markings and tram/rail tracks
  const whiteDash: [number, number, number, number][] = [];
  const yellowCtr: [number, number, number, number][] = [];
  const edgeLines: [number, number, number, number][] = [];
  const tramRails: [number, number, number, number][] = [];
  const heavyRails: [number, number, number, number][] = [];
  const heavyTies: [number, number, number, number][] = [];

  for (let k = 0; k + 5 < idx.length; k += 3) {
    const i1 = idx[k],
      i3 = idx[k + 1],
      i0 = idx[k + 2];
    if (i1 !== i0 + 1 || i3 !== i0 + 3 || idx[k + 3] !== i0 || idx[k + 4] !== i3 || idx[k + 5] !== i0 + 2) continue;
    k += 3;
    const a0 = i0 * 4,
      a1 = i1 * 4;
    const m = a[a0];
    if ((m < 30 || m > 32) && m !== 35) continue;
    if (a[a0 + 1] !== 0 || a[a1 + 1] !== 255) continue;
    const w = a[a0 + 2] * 0.25;
    const info = a[a0 + 3];
    const p0 = i0 * 4,
      p1 = i1 * 4,
      p2 = (i0 + 2) * 4,
      p3 = i3 * 4;
    const lx0 = p[p0] * 0.0625 + 500,
      lz0 = p[p0 + 2] * 0.0625 + 500;
    const rx0 = p[p1] * 0.0625 + 500,
      rz0 = p[p1 + 2] * 0.0625 + 500;
    const lx1 = p[p2] * 0.0625 + 500,
      lz1 = p[p2 + 2] * 0.0625 + 500;
    const rx1 = p[p3] * 0.0625 + 500,
      rz1 = p[p3 + 2] * 0.0625 + 500;
    const ax = (lx0 + rx0) * 0.5,
      az = (lz0 + rz0) * 0.5;
    const bx = (lx1 + rx1) * 0.5,
      bz = (lz1 + rz1) * 0.5;
    const segLen = Math.hypot(bx - ax, bz - az);
    if (segLen < 0.4) continue;
    let rdx = rx0 - lx0 + (rx1 - lx1),
      rdz = rz0 - lz0 + (rz1 - lz1);
    const rl = Math.hypot(rdx, rdz);
    if (rl < 0.1) continue;
    rdx /= rl;
    rdz /= rl;

    if (m === 35) {
      // Standard gauge rails (±0.72 m from centerline)
      const g = 0.72;
      const list = info === 1 ? tramRails : heavyRails;
      list.push(
        [(ax - rdx * g) * kS, (az - rdz * g) * kS, (bx - rdx * g) * kS, (bz - rdz * g) * kS],
        [(ax + rdx * g) * kS, (az + rdz * g) * kS, (bx + rdx * g) * kS, (bz + rdz * g) * kS],
      );
      if (info === 0) {
        heavyTies.push([ax * kS, az * kS, bx * kS, bz * kS]);
      }
      continue;
    }

    // Roads (street / avenue / highway)
    const hw = w * 0.5;
    const n = Math.max(1, info % 16);
    const one = info % 32 >= 16;
    const lw = (hw * 2 - (m === 32 ? 2.4 : m === 31 ? 1.6 : 2.0)) / n;

    // Subtle light-stone curb rims along outer edges
    if (m >= 30 && hw > 2.2) {
      const ce = hw - 0.14;
      edgeLines.push(
        [(ax - rdx * ce) * kS, (az - rdz * ce) * kS, (bx - rdx * ce) * kS, (bz - rdz * ce) * kS],
        [(ax + rdx * ce) * kS, (az + rdz * ce) * kS, (bx + rdx * ce) * kS, (bz + rdz * ce) * kS],
      );
    }

    if (n > 1) {
      for (let li = 1; li < n; li++) {
        const c = -lw * n * 0.5 + lw * li;
        const isCtr = !one && Math.abs(li - Math.floor(n * 0.5)) < 0.1;
        if (isCtr && m >= 31) {
          for (const off of [-0.15, 0.15]) {
            const d = c + off;
            yellowCtr.push([(ax + rdx * d) * kS, (az + rdz * d) * kS, (bx + rdx * d) * kS, (bz + rdz * d) * kS]);
          }
        } else {
          whiteDash.push([(ax + rdx * c) * kS, (az + rdz * c) * kS, (bx + rdx * c) * kS, (bz + rdz * c) * kS]);
        }
      }
    }
  }

  // Paint outer curb rims
  if (edgeLines.length) {
    ctx.strokeStyle = 'rgba(205, 200, 190, 0.55)';
    ctx.lineWidth = Math.max(1, 0.24 * kS);
    ctx.setLineDash([]);
    ctx.beginPath();
    for (const [x0, y0, x1, y1] of edgeLines) {
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
    }
    ctx.stroke();
  }

  // Paint dashed white lane lines
  if (whiteDash.length) {
    ctx.strokeStyle = 'rgba(236, 232, 220, 0.78)';
    ctx.lineWidth = Math.max(0.85, 0.15 * kS);
    ctx.setLineDash([4.2 * kS, 6.8 * kS]);
    ctx.beginPath();
    for (const [x0, y0, x1, y1] of whiteDash) {
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
    }
    ctx.stroke();
  }

  // Paint double yellow centerlines on avenues & highways
  if (yellowCtr.length) {
    ctx.strokeStyle = 'rgba(220, 170, 56, 0.82)';
    ctx.lineWidth = Math.max(0.85, 0.13 * kS);
    ctx.setLineDash([]);
    ctx.beginPath();
    for (const [x0, y0, x1, y1] of yellowCtr) {
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
    }
    ctx.stroke();
  }

  // Heavy rail sleepers (subtle) + steel rails
  if (heavyTies.length) {
    ctx.strokeStyle = 'rgba(84, 74, 62, 0.55)';
    ctx.lineWidth = Math.max(1.5, 2.2 * kS);
    ctx.setLineDash([0.35 * kS, 0.95 * kS]);
    ctx.beginPath();
    for (const [x0, y0, x1, y1] of heavyTies) {
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
    }
    ctx.stroke();
  }
  if (heavyRails.length) {
    ctx.strokeStyle = 'rgba(72, 70, 68, 0.9)';
    ctx.lineWidth = Math.max(0.9, 0.16 * kS);
    ctx.setLineDash([]);
    ctx.beginPath();
    for (const [x0, y0, x1, y1] of heavyRails) {
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
    }
    ctx.stroke();
  }

  // Street tramway rails (crisp steel grooves embedded in road/cobblestone, no ladder ties)
  if (tramRails.length) {
    ctx.strokeStyle = 'rgba(62, 60, 58, 0.85)';
    ctx.lineWidth = Math.max(0.85, 0.14 * kS);
    ctx.setLineDash([]);
    ctx.beginPath();
    for (const [x0, y0, x1, y1] of tramRails) {
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
    }
    ctx.stroke();
  }
}

const MASK_SIZE = 512;

self.onmessage = async (e: MessageEvent<{ id: number; url: string; size: number }>) => {
  const { id, url, size } = e.data;
  try {
    const r = await fetch(url);
    if (!r.ok) throw new Error(String(r.status));
    const { s } = decodeTile(await r.arrayBuffer());

    const maskSize = size >= 2048 ? 1024 : 512;
    const canvas = new OffscreenCanvas(size, size);
    const ctx = canvas.getContext('2d')!;
    const mCanvas = new OffscreenCanvas(maskSize, maskSize);
    const mctx = mCanvas.getContext('2d')!;

    ctx.fillStyle = PAL[0];
    ctx.fillRect(0, 0, size, size);
    mctx.fillStyle = '#000';
    mctx.fillRect(0, 0, maskSize, maskSize);

    // 1. Base landuse polygons (excluding water, which renders as its own reflective mesh)
    if (s.bp && s.ba && s.bi) {
      drawMeshByMat(ctx, mctx, s.bp, s.ba, s.bi, size, maskSize, (m) => m !== 37, []);
    }

    // 2. Overlay surfaces in clean painter's order so parks, yards, plazas & roads merge seamlessly
    if (s.op && s.oa && s.oi) {
      // Urban landuse zones first (residential, commercial, industrial, campus, railyard, construction, etc.)
      drawMeshByMat(
        ctx,
        mctx,
        s.op,
        s.oa,
        s.oi,
        size,
        maskSize,
        (m) => (m >= 10 && m <= 15) || (m >= 18 && m <= 21) || m === 36,
        [10, 11, 12, 13, 14, 15, 18, 19, 20, 21, 36],
      );
      // Parks, woods, grass, pitches, cemeteries, golf, beach, wetlands, scrub, playgrounds, tracks, pools
      drawMeshByMat(
        ctx,
        mctx,
        s.op,
        s.oa,
        s.oi,
        size,
        maskSize,
        (m) => (m >= 1 && m <= 9) || (m >= 22 && m <= 26),
        [1, 25, 2, 24, 8, 9, 5, 6, 3, 4, 7, 23, 22, 26],
      );
      // Sidewalks, plazas, footpaths, parking, concourse
      drawMeshByMat(
        ctx,
        mctx,
        s.op,
        s.oa,
        s.oi,
        size,
        maskSize,
        (m) => m === 16 || m === 17 || m === 27 || m === 28 || m === 40,
        [16, 17, 40, 27, 28],
      );
      // Roads (service -> street -> avenue -> highway -> busway -> taxiway -> runway)
      drawMeshByMat(
        ctx,
        mctx,
        s.op,
        s.oa,
        s.oi,
        size,
        maskSize,
        (m) => (m >= 29 && m <= 34) || m === 39,
        [29, 30, 31, 32, 39, 34, 33],
      );
      // Rail / tramway base strips
      drawMeshByMat(ctx, mctx, s.op, s.oa, s.oi, size, maskSize, (m) => m === 35, [35]);
      // Crisp lane markings, curb rims & steel tram/rail tracks on top
      drawRoadDetails(ctx, s.op, s.oa, s.oi, size);
    }

    const bitmap = canvas.transferToImageBitmap();
    const maskBitmap = mCanvas.transferToImageBitmap();
    (self as any).postMessage({ id, bitmap, maskBitmap }, [bitmap, maskBitmap]);
  } catch (err) {
    (self as any).postMessage({ id, error: String(err) });
  }
};
