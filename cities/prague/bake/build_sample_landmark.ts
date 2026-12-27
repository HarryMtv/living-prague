/**
 * Generates a real binary glTF 2.0 (.glb) landmark model with embedded PNG textures
 * for Prague's Old Town Bridge Tower (Staroměstská mostecká věž).
 *
 * Usage: npx tsx cities/prague/bake/build_sample_landmark.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// ---------------- Minimal PNG encoder (RGBA, no dependencies) ----------------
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

/** Generate plain weathered Prague sandstone texture (no windows, for buttresses/piers/cornices). */
function makePlainSandstone(size = 256): Buffer {
  const alb = new Uint8Array(size * size * 4);
  const rows = 16, cols = 8;
  for (let y = 0; y < size; y++) {
    const v = y / size, row = Math.floor(v * rows), fy = v * rows - row;
    for (let x = 0; x < size; x++) {
      const u = x / size, shift = (row & 1) ? 0.5 : 0, col = Math.floor(u * cols + shift), fx = (u * cols + shift) - col;
      const mortar = (fx < 0.05 || fx > 0.95 || fy < 0.07 || fy > 0.93) ? 0.64 : 1.0;
      const base = (92 + hash2(col, row) * 32 + (hash2(x * 0.4, y * 0.4) - 0.5) * 14) * mortar;
      const o = (y * size + x) * 4;
      alb[o] = clamp8(base * 1.06); alb[o + 1] = clamp8(base * 0.97); alb[o + 2] = clamp8(base * 0.84); alb[o + 3] = 255;
    }
  }
  return encodePNG(size, size, alb);
}

/** Generate Prague Gothic sandstone facade texture (albedo + emissive). */
function makeSandstoneTextures(size = 512): { albedo: Buffer; emissive: Buffer } {
  const alb = new Uint8Array(size * size * 4);
  const emi = new Uint8Array(size * size * 4);
  const rows = 32;
  const cols = 16;

  for (let y = 0; y < size; y++) {
    const v = y / size; // 0 = top, 1 = bottom
    const row = Math.floor(v * rows);
    const fy = (v * rows) - row;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const shift = (row & 1) ? 0.5 : 0;
      const col = Math.floor(u * cols + shift);
      const fx = (u * cols + shift) - col;

      const stoneRand = hash2(col, row);
      const fine = hash2(x * 0.35, y * 0.35);
      const mortar = (fx < 0.045 || fx > 0.955 || fy < 0.07 || fy > 0.93) ? 1 : 0;

      // Weathered Prague dark sandstone (darker near top soot & bottom splash)
      const soot = 0.78 + 0.22 * Math.sin(v * Math.PI);
      const base = (86 + stoneRand * 34 + (fine - 0.5) * 14) * soot;
      let r = base * 1.06;
      let g = base * 0.97;
      let b = base * 0.84;
      if (mortar) { r *= 0.62; g *= 0.60; b *= 0.56; }

      // Decorative Gothic blind tracery / string courses at v ≈ 0.16, 0.48, 0.78
      const band = Math.min(Math.abs(v - 0.16), Math.abs(v - 0.48), Math.abs(v - 0.78));
      if (band < 0.018) {
        const k = 1.24 - band * 12;
        r *= k; g *= k; b *= k;
      }

      // Three lancet Gothic windows across facade on upper & middle tiers
      let er = 0, eg = 0, eb = 0;
      for (const wy of [0.32, 0.63]) {
        for (const wx of [0.22, 0.50, 0.78]) {
          const dx = Math.abs(u - wx);
          const dy = v - wy;
          const arch = dy < 0 ? Math.sqrt((dx / 0.068) ** 2 + (dy / 0.075) ** 2) : Math.max(dx / 0.068, dy / 0.095);
          if (arch < 1.18 && dy < 0.105 && dy > -0.09) {
            if (arch >= 0.92) {
              // Carved sandstone window surround
              r = 132; g = 122; b = 106;
            } else {
              // Recessed dark glass + stone mullion cross
              const mul = dx < 0.008 || Math.abs(dy - 0.01) < 0.008;
              if (mul) {
                r = 95; g = 88; b = 78;
              } else {
                r = 26; g = 30; b = 36;
                // Warm interior lantern glow at night
                const glow = 0.65 + 0.35 * (1 - arch);
                er = 235 * glow;
                eg = 175 * glow;
                eb = 96 * glow;
              }
            }
          }
        }
      }

      // Subtle heraldic shield accents below upper cornice (Czech lion / imperial eagle motif)
      if (Math.abs(v - 0.54) < 0.032) {
        for (const sx of [0.22, 0.36, 0.50, 0.64, 0.78]) {
          if (Math.abs(u - sx) < 0.024) {
            r = sx === 0.50 ? 156 : 138;
            g = sx === 0.50 ? 124 : 74;
            b = sx === 0.50 ? 58 : 54;
          }
        }
      }

      const o = (y * size + x) * 4;
      alb[o] = clamp8(r); alb[o + 1] = clamp8(g); alb[o + 2] = clamp8(b); alb[o + 3] = 255;
      emi[o] = clamp8(er); emi[o + 1] = clamp8(eg); emi[o + 2] = clamp8(eb); emi[o + 3] = 255;
    }
  }
  return { albedo: encodePNG(size, size, alb), emissive: encodePNG(size, size, emi) };
}

/** Generate dark Bohemian slate roof tile texture. */
function makeSlateTexture(size = 256): Buffer {
  const rgba = new Uint8Array(size * size * 4);
  const rows = 24, cols = 20;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    const row = Math.floor(v * rows);
    const fy = (v * rows) - row;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const shift = (row & 1) ? 0.5 : 0;
      const col = Math.floor(u * cols + shift);
      const fx = (u * cols + shift) - col;
      const rnd = hash2(col * 1.3, row * 2.1);
      const seam = (fy < 0.10 || fx < 0.06 || fx > 0.94) ? 0.68 : 1.0;
      const shade = (46 + rnd * 22 + fy * 10) * seam;
      const o = (y * size + x) * 4;
      rgba[o] = clamp8(shade * 0.92);
      rgba[o + 1] = clamp8(shade * 0.98);
      rgba[o + 2] = clamp8(shade * 1.12);
      rgba[o + 3] = 255;
    }
  }
  return encodePNG(size, size, rgba);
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
function addQuad(
  b: PrimBuilder,
  p0: [number, number, number],
  p1: [number, number, number],
  p2: [number, number, number],
  p3: [number, number, number],
  uv0: [number, number],
  uv1: [number, number],
  uv2: [number, number],
  uv3: [number, number],
) {
  const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
  const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const nl = Math.hypot(nx, ny, nz) || 1;
  nx /= nl; ny /= nl; nz /= nl;
  const base = b.pos.length / 3;
  for (const p of [p0, p1, p2, p3]) {
    b.pos.push(p[0], p[1], p[2]);
    b.norm.push(nx, ny, nz);
  }
  b.uv.push(uv0[0], uv0[1], uv1[0], uv1[1], uv2[0], uv2[1], uv3[0], uv3[1]);
  b.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
}
function addTri(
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
  for (const p of [p0, p1, p2]) {
    b.pos.push(p[0], p[1], p[2]);
    b.norm.push(nx, ny, nz);
  }
  b.uv.push(uv0[0], uv0[1], uv1[0], uv1[1], uv2[0], uv2[1]);
  b.idx.push(base, base + 1, base + 2);
}

/** Axis-aligned box centered at (cx, y0..y1, cz) with width sx, depth sz. */
function addBox(b: PrimBuilder, cx: number, cz: number, y0: number, y1: number, sx: number, sz: number, uvScale = 1) {
  const x0 = cx - sx / 2, x1 = cx + sx / 2;
  const z0 = cz - sz / 2, z1 = cz + sz / 2;
  const uX = uvScale, uZ = uvScale, vH = uvScale;
  // +Z front
  addQuad(b, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, vH], [uX, vH], [uX, 0], [0, 0]);
  // -Z back
  addQuad(b, [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, vH], [uX, vH], [uX, 0], [0, 0]);
  // +X right
  addQuad(b, [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [0, vH], [uZ, vH], [uZ, 0], [0, 0]);
  // -X left
  addQuad(b, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [0, vH], [uZ, vH], [uZ, 0], [0, 0]);
  // +Y top
  addQuad(b, [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1], [1, 1], [1, 0], [0, 0]);
}

/** Tapered pyramid/spire from (cx, y0, cz) base (sx, sz) to apex (tx, tz) at y1. */
function addHipRoof(b: PrimBuilder, cx: number, cz: number, y0: number, y1: number, sx: number, sz: number, tx: number, tz: number, uvRep = 2) {
  const bx0 = cx - sx / 2, bx1 = cx + sx / 2, bz0 = cz - sz / 2, bz1 = cz + sz / 2;
  const tx0 = cx - tx / 2, tx1 = cx + tx / 2, tz0 = cz - tz / 2, tz1 = cz + tz / 2;
  addQuad(b, [bx0, y0, bz1], [bx1, y0, bz1], [tx1, y1, tz1], [tx0, y1, tz1], [0, uvRep], [uvRep, uvRep], [uvRep * 0.8, 0], [uvRep * 0.2, 0]);
  addQuad(b, [bx1, y0, bz0], [bx0, y0, bz0], [tx0, y1, tz0], [tx1, y1, tz0], [0, uvRep], [uvRep, uvRep], [uvRep * 0.8, 0], [uvRep * 0.2, 0]);
  addQuad(b, [bx1, y0, bz1], [bx1, y0, bz0], [tx1, y1, tz0], [tx1, y1, tz1], [0, uvRep], [uvRep, uvRep], [uvRep * 0.8, 0], [uvRep * 0.2, 0]);
  addQuad(b, [bx0, y0, bz0], [bx0, y0, bz1], [tx0, y1, tz1], [tx0, y1, tz0], [0, uvRep], [uvRep, uvRep], [uvRep * 0.8, 0], [uvRep * 0.2, 0]);
  if (tx > 0.05 && tz > 0.05) {
    addQuad(b, [tx0, y1, tz1], [tx1, y1, tz1], [tx1, y1, tz0], [tx0, y1, tz0], [0, 1], [1, 1], [1, 0], [0, 0]);
  }
}

/** Octagonal spire / finial cone. */
function addOctSpire(b: PrimBuilder, cx: number, cz: number, y0: number, y1: number, r0: number, r1 = 0) {
  const segs = 8;
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    const p0: [number, number, number] = [cx + Math.cos(a0) * r0, y0, cz + Math.sin(a0) * r0];
    const p1: [number, number, number] = [cx + Math.cos(a1) * r0, y0, cz + Math.sin(a1) * r0];
    if (r1 <= 0.01) {
      addTri(b, p0, p1, [cx, y1, cz], [0, 1], [1, 1], [0.5, 0]);
    } else {
      const p2: [number, number, number] = [cx + Math.cos(a1) * r1, y1, cz + Math.sin(a1) * r1];
      const p3: [number, number, number] = [cx + Math.cos(a0) * r1, y1, cz + Math.sin(a0) * r1];
      addQuad(b, p0, p1, p2, p3, [0, 1], [1, 1], [1, 0], [0, 0]);
    }
  }
}

function buildTower() {
  const stone = newPrim();
  const trim = newPrim();
  const roof = newPrim();
  const gold = newPrim();

  // 1. Ground-floor twin piers with open Gothic carriage archway along X (Charles Bridge axis)
  addBox(trim, 0, -5.2, 0, 9.2, 13.8, 4.6, 1.0);
  addBox(trim, 0, 5.2, 0, 9.2, 13.8, 4.6, 1.0);
  // Arch spandrels / lintel closing top of passage (y = 7.6..10.6)
  addBox(trim, 0, 0, 7.6, 10.6, 13.8, 15.0, 1.0);

  // 2. Main 3-tier Gothic tower body (y = 10.6..29.5) — textured facade with lancet windows
  addBox(stone, 0, 0, 10.6, 29.5, 13.2, 14.4, 1.0);

  // Projecting stone string courses & upper gallery cornice
  addBox(trim, 0, 0, 10.2, 11.1, 14.2, 15.4, 0.5);
  addBox(trim, 0, 0, 19.6, 20.4, 14.0, 15.2, 0.5);
  addBox(trim, 0, 0, 28.6, 29.8, 14.8, 16.0, 0.5);

  // Gothic corner buttresses & gallery parapet crenellations
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      addBox(trim, sx * 6.7, sz * 7.3, 0, 29.2, 1.5, 1.5, 0.6);
      // Corner turret bases at gallery level (y = 29.5..36.4)
      addOctSpire(trim, sx * 6.5, sz * 7.1, 29.5, 36.4, 1.35, 1.25);
      // Corner turret slate spires (y = 36.4..44.2)
      addOctSpire(roof, sx * 6.5, sz * 7.1, 36.4, 44.2, 1.45, 0);
      // Gilded finial spheres & spikes on turrets
      addOctSpire(gold, sx * 6.5, sz * 7.1, 44.0, 45.6, 0.24, 0);
    }
  }

  // Gallery parapet walls around roof perimeter
  addBox(trim, 0, 7.55, 29.8, 31.4, 14.6, 0.65, 0.5);
  addBox(trim, 0, -7.55, 29.8, 31.4, 14.6, 0.65, 0.5);
  addBox(trim, 6.95, 0, 29.8, 31.4, 0.65, 15.6, 0.5);
  addBox(trim, -6.95, 0, 29.8, 31.4, 0.65, 15.6, 0.5);

  // 3. Steep Gothic slate hip roof (y = 29.8..49.5)
  addHipRoof(roof, 0, 0, 29.8, 40.5, 13.4, 14.6, 6.2, 7.4, 3);
  addHipRoof(roof, 0, 0, 40.5, 49.5, 6.2, 7.4, 0.45, 2.2, 2);

  // 4. Twin gilded ridge finials at top of roof (y = 49.4..52.4)
  for (const dz of [-0.95, 0.95]) {
    addOctSpire(gold, 0, dz, 49.4, 52.4, 0.26, 0);
    addBox(gold, 0, dz, 49.9, 50.5, 0.55, 0.55, 1);
  }

  return { stone, trim, roof, gold };
}

// ---------------- GLB 2.0 serializer ----------------
function pad4(buf: Buffer): Buffer {
  const rem = buf.length % 4;
  return rem === 0 ? buf : Buffer.concat([buf, Buffer.alloc(4 - rem)]);
}

function packGLB() {
  const { stone, trim, roof, gold } = buildTower();
  const { albedo: stonePng, emissive: emissivePng } = makeSandstoneTextures(512);
  const trimPng = makePlainSandstone(256);
  const slatePng = makeSlateTexture(256);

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
    addPrimAccessors(stone, 0),
    addPrimAccessors(roof, 1),
    addPrimAccessors(gold, 2),
    addPrimAccessors(trim, 3),
  ];

  const stoneImgBV = pushBuf(stonePng);
  const emiImgBV = pushBuf(emissivePng);
  const slateImgBV = pushBuf(slatePng);
  const trimImgBV = pushBuf(trimPng);

  const gltf = {
    asset: { version: '2.0', generator: 'living-prague-landmark-builder' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'OldTownBridgeTower', mesh: 0 }],
    meshes: [{ name: 'OldTownBridgeTowerMesh', primitives }],
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }],
    images: [
      { bufferView: stoneImgBV, mimeType: 'image/png', name: 'stone_albedo' },
      { bufferView: emiImgBV, mimeType: 'image/png', name: 'stone_emissive' },
      { bufferView: slateImgBV, mimeType: 'image/png', name: 'slate_roof' },
      { bufferView: trimImgBV, mimeType: 'image/png', name: 'stone_trim' },
    ],
    textures: [
      { sampler: 0, source: 0 },
      { sampler: 0, source: 1 },
      { sampler: 0, source: 2 },
      { sampler: 0, source: 3 },
    ],
    materials: [
      {
        name: 'GothicSandstone',
        pbrMetallicRoughness: {
          baseColorTexture: { index: 0 },
          metallicFactor: 0.0,
          roughnessFactor: 0.88,
        },
        emissiveTexture: { index: 1 },
        emissiveFactor: [1.0, 1.0, 1.0],
      },
      {
        name: 'BohemianSlate',
        pbrMetallicRoughness: {
          baseColorTexture: { index: 2 },
          metallicFactor: 0.08,
          roughnessFactor: 0.62,
        },
      },
      {
        name: 'GildedSpire',
        pbrMetallicRoughness: {
          baseColorFactor: [0.95, 0.78, 0.28, 1.0],
          metallicFactor: 0.92,
          roughnessFactor: 0.24,
        },
      },
      {
        name: 'GothicSandstoneTrim',
        pbrMetallicRoughness: {
          baseColorTexture: { index: 3 },
          metallicFactor: 0.0,
          roughnessFactor: 0.90,
        },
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

const outPath = path.resolve('web/public/city/landmarks/old-town-bridge-tower.glb');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
const glb = packGLB();
fs.writeFileSync(outPath, glb);
console.log(`Wrote ${outPath} (${(glb.length / 1024).toFixed(1)} KB)`);
