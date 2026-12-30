/**
 * Generates a binary glTF 2.0 (.glb) landmark model with embedded PNG textures
 * for Prague's Vila Tomia Okamury ("Dům Okamura" / "Takešiho hrad"), Břevnov.
 * Architect: Christian Kerez (2018–2021).
 *
 * Signature form: cluster of 16 interconnected exposed-brick cylindrical tubes
 * of varied diameters and heights (max 12.5 m) fitting the real ~18 × 17.25 m plot.
 *
 * Usage: npx tsx cities/prague/bake/build_vila_okamury.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// ---------------- Minimal PNG encoder (RGBA, zero dependencies) ----------------
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[n] = c >>> 0;
}
function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type: string, data: Uint8Array): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const body = Buffer.concat([t, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}
function encodePNG(w: number, h: number, rgba: Uint8Array): Buffer {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    raw.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 6 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------------- Deterministic noise helpers ----------------
function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function clamp8(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

/** Generate warm exposed Czech reddish-brown brick masonry texture (režné zdivo). */
function makeBrickTexture(size = 512): Buffer {
  const alb = new Uint8Array(size * size * 4);
  const rows = 48;
  const cols = 16;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const row = Math.floor(v * rows);
    const fy = v * rows - row;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const shift = (row & 1) ? 0.5 : 0;
      const col = Math.floor(u * cols + shift) % cols;
      const fx = (u * cols + shift) - Math.floor(u * cols + shift);

      const mortar = fy < 0.14 || fx < 0.045 || fx > 0.955;
      const bRand = hash2(col * 1.7 + 3.1, row * 2.3 + 5.7);
      const bWarm = hash2(col * 3.9, row * 1.3);
      const grain = (hash2(x * 0.55, y * 0.55) - 0.5) * 18;
      // Subtle vertical weathering bands
      const streak = 0.93 + 0.07 * Math.sin(u * Math.PI * 10 + bRand * 1.2);

      let r: number, g: number, b: number;
      if (mortar) {
        const m = 112 + (hash2(x * 0.4, y * 0.4) - 0.5) * 18;
        r = m * 1.02;
        g = m * 0.97;
        b = m * 0.90;
      } else {
        // Kerez House Okamura signature warm terracotta / red-brown brick
        r = (166 + bRand * 42 + bWarm * 14 + grain) * streak;
        g = (96 + bRand * 26 - bWarm * 4 + grain * 0.65) * streak;
        b = (74 + bRand * 18 - bWarm * 6 + grain * 0.5) * streak;
      }

      const o = (y * size + x) * 4;
      alb[o] = clamp8(r);
      alb[o + 1] = clamp8(g);
      alb[o + 2] = clamp8(b);
      alb[o + 3] = 255;
    }
  }
  return encodePNG(size, size, alb);
}

/** Generate weathered medium-grey concrete coping & terrace roof texture. */
function makeConcreteTexture(size = 256): Buffer {
  const alb = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n1 = (hash2(x * 0.12, y * 0.12) - 0.5) * 18;
      const n2 = (hash2(x * 0.48, y * 0.48) - 0.5) * 12;
      const base = 112 + n1 + n2;
      const o = (y * size + x) * 4;
      alb[o] = clamp8(base * 0.98);
      alb[o + 1] = clamp8(base * 0.97);
      alb[o + 2] = clamp8(base * 0.95);
      alb[o + 3] = 255;
    }
  }
  return encodePNG(size, size, alb);
}

/** Generate dark reflective window glazing + subtle warm interior night glow. */
function makeWindowTextures(size = 256): { albedo: Buffer; emissive: Buffer } {
  const alb = new Uint8Array(size * size * 4);
  const emi = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Dark bronze/charcoal slim border & horizontal floor transoms
      const frame = u < 0.08 || u > 0.92 || v < 0.06 || v > 0.94 || Math.abs(v - 0.5) < 0.025;
      let r: number, g: number, b: number;
      let er = 0, eg = 0, eb = 0;
      if (frame) {
        r = 38; g = 36; b = 34;
      } else {
        const refl = 0.8 + 0.35 * (1 - v);
        r = 30 * refl;
        g = 38 * refl;
        b = 46 * refl;
        // Warm cozy residential interior glow at night (soft vertical gradient)
        const glow = 0.58 + 0.35 * Math.sin(v * Math.PI);
        er = 232 * glow;
        eg = 176 * glow;
        eb = 104 * glow;
      }
      const o = (y * size + x) * 4;
      alb[o] = clamp8(r); alb[o + 1] = clamp8(g); alb[o + 2] = clamp8(b); alb[o + 3] = 255;
      emi[o] = clamp8(er); emi[o + 1] = clamp8(eg); emi[o + 2] = clamp8(eb); emi[o + 3] = 255;
    }
  }
  return { albedo: encodePNG(size, size, alb), emissive: encodePNG(size, size, emi) };
}

// ---------------- Geometry builder ----------------
interface PrimBuilder {
  pos: number[];
  norm: number[];
  uv: number[];
  idx: number[];
}
function newPrim(): PrimBuilder {
  return { pos: [], norm: [], uv: [], idx: [] };
}
function addQuadSmooth(
  b: PrimBuilder,
  p0: [number, number, number], n0: [number, number, number], uv0: [number, number],
  p1: [number, number, number], n1: [number, number, number], uv1: [number, number],
  p2: [number, number, number], n2: [number, number, number], uv2: [number, number],
  p3: [number, number, number], n3: [number, number, number], uv3: [number, number],
) {
  const base = b.pos.length / 3;
  b.pos.push(...p0, ...p1, ...p2, ...p3);
  b.norm.push(...n0, ...n1, ...n2, ...n3);
  b.uv.push(...uv0, ...uv1, ...uv2, ...uv3);
  b.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
}
function addTriFlat(
  b: PrimBuilder,
  p0: [number, number, number],
  p1: [number, number, number],
  p2: [number, number, number],
  uv0: [number, number],
  uv1: [number, number],
  uv2: [number, number],
) {
  const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
  const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const nl = Math.hypot(nx, ny, nz) || 1;
  nx /= nl; ny /= nl; nz /= nl;
  const base = b.pos.length / 3;
  b.pos.push(...p0, ...p1, ...p2);
  b.norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
  b.uv.push(...uv0, ...uv1, ...uv2);
  b.idx.push(base, base + 1, base + 2);
}

/** Add a vertical cylinder side wall with smooth radial normals and real-world scaled UVs. */
function addCylinderWall(
  b: PrimBuilder,
  cx: number, cz: number,
  y0: number, y1: number,
  r: number,
  segs: number,
  uTileMetres = 5.5,
  vTileMetres = 5.5,
  flipNormal = false,
) {
  const circ = 2 * Math.PI * r;
  const uMax = circ / uTileMetres;
  const vMax = (y1 - y0) / vTileMetres;
  for (let i = 0; i < segs; i++) {
    const t0 = i / segs, t1 = (i + 1) / segs;
    const a0 = t0 * Math.PI * 2, a1 = t1 * Math.PI * 2;
    const c0 = Math.cos(a0), s0 = Math.sin(a0);
    const c1 = Math.cos(a1), s1 = Math.sin(a1);
    const nSign = flipNormal ? -1 : 1;
    const n0: [number, number, number] = [c0 * nSign, 0, s0 * nSign];
    const n1: [number, number, number] = [c1 * nSign, 0, s1 * nSign];
    const p0: [number, number, number] = [cx + c0 * r, y0, cz + s0 * r];
    const p1: [number, number, number] = [cx + c1 * r, y0, cz + s1 * r];
    const p2: [number, number, number] = [cx + c1 * r, y1, cz + s1 * r];
    const p3: [number, number, number] = [cx + c0 * r, y1, cz + s0 * r];
    const u0 = t0 * uMax, u1 = t1 * uMax;
    if (flipNormal) {
      // Inward-facing (CCW from inside cylinder)
      addQuadSmooth(b, p0, n0, [u0, vMax], p1, n1, [u1, vMax], p2, n1, [u1, 0], p3, n0, [u0, 0]);
    } else {
      // Outward-facing (CCW from outside cylinder in right-handed Y-up)
      addQuadSmooth(b, p1, n1, [u1, vMax], p0, n0, [u0, vMax], p3, n0, [u0, 0], p2, n1, [u1, 0]);
    }
  }
}

/** Add a flat horizontal circular disk (top cap if up=true). */
function addDisk(b: PrimBuilder, cx: number, cz: number, y: number, r: number, segs: number, uvScale = 6.0) {
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    const x0 = Math.cos(a0) * r, z0 = Math.sin(a0) * r;
    const x1 = Math.cos(a1) * r, z1 = Math.sin(a1) * r;
    addTriFlat(
      b,
      [cx, y, cz],
      [cx + x1, y, cz + z1],
      [cx + x0, y, cz + z0],
      [0.5, 0.5],
      [0.5 + x1 / uvScale, 0.5 + z1 / uvScale],
      [0.5 + x0 / uvScale, 0.5 + z0 / uvScale],
    );
  }
}

/** Add a flat horizontal ring (annulus) between inner radius rIn and outer radius rOut. */
function addRing(b: PrimBuilder, cx: number, cz: number, y: number, rIn: number, rOut: number, segs: number, up = true) {
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    const c0 = Math.cos(a0), s0 = Math.sin(a0);
    const c1 = Math.cos(a1), s1 = Math.sin(a1);
    const n: [number, number, number] = [0, up ? 1 : -1, 0];
    const pi0: [number, number, number] = [cx + c0 * rIn, y, cz + s0 * rIn];
    const pi1: [number, number, number] = [cx + c1 * rIn, y, cz + s1 * rIn];
    const po0: [number, number, number] = [cx + c0 * rOut, y, cz + s0 * rOut];
    const po1: [number, number, number] = [cx + c1 * rOut, y, cz + s1 * rOut];
    if (up) {
      addQuadSmooth(b, pi0, n, [0, 0], pi1, n, [0, 1], po1, n, [1, 1], po0, n, [1, 0]);
    } else {
      addQuadSmooth(b, pi0, n, [0, 0], po0, n, [1, 0], po1, n, [1, 1], pi1, n, [0, 1]);
    }
  }
}

/** Add a curved vertical window panel hugging the outer wall of a cylinder. */
function addCurvedWindow(
  b: PrimBuilder,
  cx: number, cz: number,
  r: number,
  angleRad: number,
  arcWidthMetres: number,
  y0: number, y1: number,
) {
  const halfArc = (arcWidthMetres / r) * 0.5;
  const sub = 6;
  for (let i = 0; i < sub; i++) {
    const t0 = i / sub, t1 = (i + 1) / sub;
    const a0 = angleRad - halfArc + (t0 * 2 * halfArc);
    const a1 = angleRad - halfArc + (t1 * 2 * halfArc);
    const c0 = Math.cos(a0), s0 = Math.sin(a0);
    const c1 = Math.cos(a1), s1 = Math.sin(a1);
    const rr = r + 0.08; // proud enough to avoid z-fighting at distance
    // Outward-facing CCW winding matching right-handed Y-up cylinder skin
    addQuadSmooth(
      b,
      [cx + c1 * rr, y0, cz + s1 * rr], [c1, 0, s1], [t1, 1],
      [cx + c0 * rr, y0, cz + s0 * rr], [c0, 0, s0], [t0, 1],
      [cx + c0 * rr, y1, cz + s0 * rr], [c0, 0, s0], [t0, 0],
      [cx + c1 * rr, y1, cz + s1 * rr], [c1, 0, s1], [t1, 0],
    );
  }
}

/** Check whether a point on a tube's outer skin at height yMid is unobstructed by neighboring tubes. */
function isExposed(tubeIdx: number, angleRad: number, yMid: number): boolean {
  const t = TUBES[tubeIdx];
  const px = t.x + Math.cos(angleRad) * (t.r + 0.14);
  const pz = t.z + Math.sin(angleRad) * (t.r + 0.14);
  for (let j = 0; j < TUBES.length; j++) {
    if (j === tubeIdx) continue;
    const o = TUBES[j];
    if (o.h < yMid + 0.4) continue;
    const d = Math.hypot(px - o.x, pz - o.z);
    if (d < o.r + 0.15) return false;
  }
  return true;
}

// ---------------- Vila Tomia Okamury — 16 interconnected brick tubes ----------------
interface TubeSpec {
  x: number;
  z: number;
  r: number;
  h: number;
  windows?: Array<{ deg: number; w: number; y0: number; y1: number }>;
}

// Arranged tightly inside the real 18.0 × 17.25 m bounding box (x ∈ [-8.8, 8.8], z ∈ [-8.4, 8.4])
// with staggered heights up to 12.5 m matching Christian Kerez's design.
const TUBES: TubeSpec[] = [
  // Core tall central cluster (11.2 – 12.5 m)
  { x: -1.2, z: -0.9, r: 2.55, h: 12.5, windows: [{ deg: -40, w: 1.5, y0: 9.2, y1: 11.4 }] },
  { x:  2.0, z: -0.6, r: 2.35, h: 12.1, windows: [{ deg:  20, w: 1.4, y0: 9.0, y1: 11.1 }] },
  { x:  0.4, z:  2.3, r: 2.45, h: 11.6, windows: [{ deg:  95, w: 1.5, y0: 8.6, y1: 10.6 }] },
  { x: -0.3, z: -3.7, r: 2.25, h: 11.2, windows: [{ deg: -90, w: 1.4, y0: 8.2, y1: 10.2 }] },

  // Mid-ring tubes (8.8 – 11.4 m)
  { x: -4.2, z: -1.6, r: 2.25, h: 10.8, windows: [{ deg: 175, w: 1.6, y0: 3.4, y1: 5.8 }, { deg: 195, w: 1.5, y0: 7.2, y1: 9.6 }] },
  { x: -3.6, z:  1.9, r: 2.15, h: 10.4, windows: [{ deg: 145, w: 1.5, y0: 3.1, y1: 5.5 }, { deg: 125, w: 1.4, y0: 7.0, y1: 9.3 }] },
  { x:  4.6, z: -2.0, r: 2.20, h: 10.6, windows: [{ deg: -15, w: 1.5, y0: 3.5, y1: 5.9 }, { deg:   5, w: 1.4, y0: 7.2, y1: 9.5 }] },
  { x:  4.5, z:  1.6, r: 2.10, h:  9.9, windows: [{ deg:  25, w: 1.6, y0: 3.2, y1: 5.6 }, { deg:  40, w: 1.4, y0: 6.8, y1: 8.9 }] },
  { x:  2.7, z: -4.4, r: 1.95, h:  9.8, windows: [{ deg: -55, w: 1.3, y0: 3.0, y1: 5.3 }, { deg: -70, w: 1.3, y0: 6.6, y1: 8.8 }] },
  { x: -3.3, z: -4.5, r: 1.95, h:  9.4, windows: [{ deg: -125, w: 1.4, y0: 2.9, y1: 5.2 }, { deg: -115, w: 1.3, y0: 6.4, y1: 8.5 }] },
  { x:  2.9, z:  4.5, r: 2.00, h:  9.2, windows: [{ deg:  65, w: 1.4, y0: 2.8, y1: 5.1 }, { deg:  78, w: 1.3, y0: 6.2, y1: 8.3 }] },
  { x: -2.6, z:  4.8, r: 1.90, h:  8.9, windows: [{ deg: 112, w: 1.4, y0: 2.7, y1: 5.0 }, { deg: 102, w: 1.3, y0: 6.0, y1: 8.0 }] },

  // Outer lower turret tubes framing the corner silhouette (6.6 – 8.6 m)
  { x: -6.3, z:  0.2, r: 1.65, h:  8.4, windows: [{ deg: 182, w: 1.3, y0: 2.4, y1: 4.8 }, { deg: 168, w: 1.1, y0: 5.6, y1: 7.5 }] },
  { x:  6.4, z: -0.2, r: 1.70, h:  8.1, windows: [{ deg:   4, w: 1.3, y0: 2.5, y1: 4.7 }, { deg:  -8, w: 1.1, y0: 5.5, y1: 7.3 }] },
  { x:  0.2, z:  5.8, r: 1.75, h:  7.8, windows: [{ deg:  92, w: 1.4, y0: 2.3, y1: 4.6 }, { deg:  84, w: 1.2, y0: 5.4, y1: 7.0 }] },
  { x: -0.8, z: -6.0, r: 1.55, h:  7.2, windows: [{ deg: -95, w: 1.3, y0: 2.2, y1: 4.4 }, { deg: -85, w: 1.1, y0: 5.0, y1: 6.5 }] },
];

function buildVilaOkamury() {
  const brick = newPrim();
  const concrete = newPrim();
  const glass = newPrim();

  const segs = 28;
  const skirtY = -2.2; // deep foundation skirt for Břevnov slope
  const parapetH = 0.28;
  const roofDrop = 0.22;
  const copingOut = 0.11;
  const copingIn = 0.20;

  for (let idx = 0; idx < TUBES.length; idx++) {
    const t = TUBES[idx];
    // Main exposed brick cylinder
    addCylinderWall(brick, t.x, t.z, skirtY, t.h, t.r, segs, 5.2, 5.2, false);

    // Subtle interior parapet brick rim (above recessed flat concrete terrace roof)
    addCylinderWall(brick, t.x, t.z, t.h - roofDrop, t.h, t.r - copingIn, segs, 5.2, 5.2, true);

    // Overhanging concrete coping ring cap at top of tube
    const rOut = t.r + copingOut;
    const rIn = t.r - copingIn;
    addCylinderWall(concrete, t.x, t.z, t.h - parapetH, t.h + 0.04, rOut, segs, 6.0, 2.0, false);
    addRing(concrete, t.x, t.z, t.h + 0.04, rIn, rOut, segs, true);
    addRing(concrete, t.x, t.z, t.h - parapetH, t.r, rOut, segs, false);

    // Recessed flat concrete terrace roof disk
    addDisk(concrete, t.x, t.z, t.h - roofDrop, t.r - copingIn + 0.03, segs, 5.5);

    // Place curved vertical window bands strictly on unobstructed outward-facing arcs
    const baseAngle = Math.atan2(t.z, t.x);
    const floors: Array<[number, number, number]> = [
      [1.9, 4.2, 1.45],
      [5.2, 7.5, 1.40],
      [8.4, 10.6, 1.35],
    ];
    for (let f = 0; f < floors.length; f++) {
      const [y0, y1, w] = floors[f];
      if (y1 > t.h - 0.85) continue;
      // Pick the first clear angle sweeping around the outward direction
      const offsets = f % 2 === 0 ? [0, 0.35, -0.35, 0.7, -0.7] : [0.22, -0.22, 0.55, -0.55, 0];
      for (const dA of offsets) {
        const a = baseAngle + dA;
        if (isExposed(idx, a, (y0 + y1) * 0.5)) {
          addCurvedWindow(glass, t.x, t.z, t.r, a, w, y0, y1);
          break;
        }
      }
    }
  }

  return { brick, concrete, glass };
}

// ---------------- GLB 2.0 serializer ----------------
function pad4(buf: Buffer): Buffer {
  const rem = buf.length % 4;
  return rem === 0 ? buf : Buffer.concat([buf, Buffer.alloc(4 - rem)]);
}

function packGLB() {
  const { brick, concrete, glass } = buildVilaOkamury();
  const brickPng = makeBrickTexture(512);
  const concretePng = makeConcreteTexture(256);
  const { albedo: winPng, emissive: winEmiPng } = makeWindowTextures(256);

  const chunks: Buffer[] = [];
  const bufferViews: any[] = [];
  const accessors: any[] = [];
  let byteOffset = 0;

  const pushBuf = (buf: Buffer, target?: number): number => {
    const padded = pad4(buf);
    const idx = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset,
      byteLength: buf.length,
      ...(target ? { target } : {}),
    });
    chunks.push(padded);
    byteOffset += padded.length;
    return idx;
  };

  const addPrimAccessors = (b: PrimBuilder, material: number) => {
    const posArr = new Float32Array(b.pos);
    const normArr = new Float32Array(b.norm);
    const uvArr = new Float32Array(b.uv);
    const idxArr = new Uint16Array(b.idx);

    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < posArr.length; i += 3) {
      for (let j = 0; j < 3; j++) {
        if (posArr[i + j] < min[j]) min[j] = posArr[i + j];
        if (posArr[i + j] > max[j]) max[j] = posArr[i + j];
      }
    }

    const posBV = pushBuf(Buffer.from(posArr.buffer), 34962);
    const normBV = pushBuf(Buffer.from(normArr.buffer), 34962);
    const uvBV = pushBuf(Buffer.from(uvArr.buffer), 34962);
    const idxBV = pushBuf(Buffer.from(idxArr.buffer), 34963);

    const posAcc = accessors.length;
    accessors.push({ bufferView: posBV, componentType: 5126, count: posArr.length / 3, type: 'VEC3', min, max });
    const normAcc = accessors.length;
    accessors.push({ bufferView: normBV, componentType: 5126, count: normArr.length / 3, type: 'VEC3' });
    const uvAcc = accessors.length;
    accessors.push({ bufferView: uvBV, componentType: 5126, count: uvArr.length / 2, type: 'VEC2' });
    const idxAcc = accessors.length;
    accessors.push({ bufferView: idxBV, componentType: 5123, count: idxArr.length, type: 'SCALAR' });

    return { attributes: { POSITION: posAcc, NORMAL: normAcc, TEXCOORD_0: uvAcc }, indices: idxAcc, material };
  };

  const primitives = [
    addPrimAccessors(brick, 0),
    addPrimAccessors(concrete, 1),
    addPrimAccessors(glass, 2),
  ];

  const brickImgBV = pushBuf(brickPng);
  const concreteImgBV = pushBuf(concretePng);
  const winImgBV = pushBuf(winPng);
  const winEmiImgBV = pushBuf(winEmiPng);

  const gltf = {
    asset: { version: '2.0', generator: 'living-prague-landmark-builder' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'VilaTomiaOkamury', mesh: 0 }],
    meshes: [{ name: 'VilaTomiaOkamuryMesh', primitives }],
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }],
    images: [
      { bufferView: brickImgBV, mimeType: 'image/png', name: 'brick_albedo' },
      { bufferView: concreteImgBV, mimeType: 'image/png', name: 'concrete_albedo' },
      { bufferView: winImgBV, mimeType: 'image/png', name: 'window_albedo' },
      { bufferView: winEmiImgBV, mimeType: 'image/png', name: 'window_emissive' },
    ],
    textures: [
      { sampler: 0, source: 0 },
      { sampler: 0, source: 1 },
      { sampler: 0, source: 2 },
      { sampler: 0, source: 3 },
    ],
    materials: [
      {
        name: 'ExposedBrick',
        pbrMetallicRoughness: {
          baseColorTexture: { index: 0 },
          metallicFactor: 0.0,
          roughnessFactor: 0.90,
        },
      },
      {
        name: 'ConcreteCoping',
        pbrMetallicRoughness: {
          baseColorTexture: { index: 1 },
          metallicFactor: 0.04,
          roughnessFactor: 0.85,
        },
      },
      {
        name: 'WindowGlass',
        pbrMetallicRoughness: {
          baseColorTexture: { index: 2 },
          metallicFactor: 0.35,
          roughnessFactor: 0.25,
        },
        emissiveTexture: { index: 3 },
        emissiveFactor: [1.0, 1.0, 1.0],
      },
    ],
    accessors,
    bufferViews,
    buffers: [{ byteLength: byteOffset }],
  };

  const jsonBuf = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jsonPadLen = (4 - (jsonBuf.length % 4)) % 4;
  const jsonPadded = jsonPadLen ? Buffer.concat([jsonBuf, Buffer.alloc(jsonPadLen, 0x20)]) : jsonBuf;
  const binBuf = Buffer.concat(chunks);

  const totalLen = 12 + 8 + jsonPadded.length + 8 + binBuf.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); // "glTF"
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLen, 8);

  const jsonHdr = Buffer.alloc(8);
  jsonHdr.writeUInt32LE(jsonPadded.length, 0);
  jsonHdr.writeUInt32LE(0x4e4f534a, 4); // "JSON"

  const binHdr = Buffer.alloc(8);
  binHdr.writeUInt32LE(binBuf.length, 0);
  binHdr.writeUInt32LE(0x004e4942, 4); // "BIN\0"

  return Buffer.concat([header, jsonHdr, jsonPadded, binHdr, binBuf]);
}

const filename = 'prague-vila-tomia-okamury.glb';
const glb = packGLB();
for (const outPath of [
  path.resolve('cities/prague/static/landmarks', filename),
  path.resolve('web/public/city/landmarks', filename),
]) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, glb);
  console.log(`Wrote ${outPath} (${(glb.length / 1024).toFixed(1)} KB)`);
}
