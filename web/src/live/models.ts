import * as THREE from 'three';
import { COMMON_FRAG, COMMON_VERT, U } from '../engine/env.ts';

/** Procedural miniatures. Forward is -Z, origin on the ground at the centre, metres.
 *  Vertex colour alpha = how much the instance livery tints that part; `glow`: 0 none, 1 cabin windows, 2 headlamp, 3 tail, 4/5 red/green nav, 6 strobe, 7 deck lights */
class B {
  p: number[] = [];
  n: number[] = [];
  c: number[] = [];
  g: number[] = [];
  private tri(a: number[], b: number[], c: number[], col: number[], tint: number, glow: number) {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]],
      v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]],
      n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]],
      l = Math.hypot(n[0], n[1], n[2]) || 1;
    for (const q of [a, b, c]) {
      this.p.push(...q);
      this.n.push(n[0] / l, n[1] / l, n[2] / l);
      this.c.push(...col, tint);
      this.g.push(glow);
    }
  }
  quad(a: number[], b: number[], c: number[], d: number[], col: number[], tint = 0, glow = 0) {
    this.tri(a, b, c, col, tint, glow);
    this.tri(a, c, d, col, tint, glow);
    return this;
  }
  /** box with optional taper of the top: tx,tz shrink the top face, dz shifts it */
  box(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    l: number,
    hex: string,
    o: { tint?: number; glow?: number; tx?: number; tz?: number; dz?: number } = {},
  ) {
    const k = new THREE.Color(hex),
      col = [k.r, k.g, k.b],
      { tint = 0, glow = 0, tx = 0, tz = 0, dz = 0 } = o,
      X = w / 2,
      Z = l / 2,
      a = [x - X, y, z - Z],
      b = [x + X, y, z - Z],
      c = [x + X, y, z + Z],
      d = [x - X, y, z + Z],
      A = [x - X + tx, y + h, z - Z + tz + dz],
      B_ = [x + X - tx, y + h, z - Z + tz + dz],
      C = [x + X - tx, y + h, z + Z - tz + dz],
      D = [x - X + tx, y + h, z + Z - tz + dz];
    this.quad(A, D, C, B_, col, tint, glow);
    this.quad(a, A, B_, b, col, tint, glow);
    this.quad(b, B_, C, c, col, tint, glow);
    this.quad(c, C, D, d, col, tint, glow);
    this.quad(d, D, A, a, col, tint, glow);
    return this;
  }
  /** lathe along Z: rings of [z, radius, yCentre, squash] */
  tube(
    x: number,
    rings: [number, number, number, number?][],
    seg: number,
    hex: string | ((i: number, j: number) => string),
    o: { tint?: number | ((i: number, j: number) => number); glow?: (i: number, j: number) => number } = {},
  ) {
    for (let i = 0; i < rings.length - 1; i++)
      for (let j = 0; j < seg; j++) {
        const P = (r: [number, number, number, number?], k: number) => {
            const a = (k / seg) * Math.PI * 2;
            return [x + Math.sin(a) * r[1], r[2] + Math.cos(a) * r[1] * (r[3] ?? 1), r[0]];
          },
          k = new THREE.Color(typeof hex === 'string' ? hex : hex(i, j));
        this.quad(
          P(rings[i], j),
          P(rings[i + 1], j),
          P(rings[i + 1], j + 1),
          P(rings[i], j + 1),
          [k.r, k.g, k.b],
          typeof o.tint === 'function' ? o.tint(i, j) : (o.tint ?? 0),
          o.glow?.(i, j) ?? 0,
        );
      }
    return this;
  }
  flat(pts: number[][], th: number, hex: string, tint = 0) {
    const k = new THREE.Color(hex),
      c = [k.r, k.g, k.b];
    for (let i = 1; i < pts.length - 1; i++) {
      this.tri(pts[0], pts[i + 1], pts[i], c, tint, 0);
      const D = (q: number[]) => [q[0], q[1] - th, q[2]];
      this.tri(D(pts[0]), D(pts[i]), D(pts[i + 1]), c, tint, 0);
    }
    return this;
  }
  fin(pts: number[][], hex: string, tint = 0) {
    const k = new THREE.Color(hex),
      c = [k.r, k.g, k.b];
    for (let i = 1; i < pts.length - 1; i++) {
      this.tri(pts[0], pts[i], pts[i + 1], c, tint, 0);
      this.tri(pts[0], pts[i + 1], pts[i], c, tint, 0);
    }
    return this;
  }
  /** octagonal wheel with metallic hubcap, axle along X */
  wheel(x: number, y: number, z: number, r: number, w: number, tire = '#1a1c1e', rim = '#9da3a8') {
    const seg = 8,
      tc = new THREE.Color(tire),
      rc = new THREE.Color(rim),
      cT = [tc.r, tc.g, tc.b],
      cR = [rc.r, rc.g, rc.b];
    const x0 = x - w / 2,
      x1 = x + w / 2,
      ox = x >= 0 ? x1 : x0,
      ix = x >= 0 ? x0 : x1,
      s = x >= 0 ? 1 : -1;
    const pt = (xi: number, rad: number, k: number) => {
      const a = (k / seg) * Math.PI * 2;
      return [xi, y + Math.cos(a) * rad, z + Math.sin(a) * rad];
    };
    for (let i = 0; i < seg; i++) {
      const a0 = pt(x0, r, i),
        a1 = pt(x0, r, i + 1),
        b0 = pt(x1, r, i),
        b1 = pt(x1, r, i + 1);
      this.quad(a0, b0, b1, a1, cT, 0, 0);
      const o0 = pt(ox, r, i),
        o1 = pt(ox, r, i + 1),
        h0 = pt(ox + s * 0.015, r * 0.56, i),
        h1 = pt(ox + s * 0.015, r * 0.56, i + 1),
        oc = [ox + s * 0.025, y, z];
      if (s > 0) {
        this.quad(o0, h0, h1, o1, cT, 0, 0);
        this.tri(oc, h0, h1, cR, 0, 0);
      } else {
        this.quad(o1, h1, h0, o0, cT, 0, 0);
        this.tri(oc, h1, h0, cR, 0, 0);
      }
      const i0 = pt(ix, r, i),
        i1 = pt(ix, r, i + 1),
        ic = [ix, y, z];
      if (s > 0) this.tri(ic, i1, i0, cT, 0, 0);
      else this.tri(ic, i0, i1, cT, 0, 0);
    }
    return this;
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('col', new THREE.Float32BufferAttribute(this.c, 4));
    g.setAttribute('glow', new THREE.Float32BufferAttribute(this.g, 1));
    g.computeBoundingBox();
    return g;
  }
}
const glass = '#20262c',
  dark = '#2b2d30',
  steel = '#b9bec2',
  white = '#f1efe9';
function railcar(
  l: number,
  w: number,
  h: number,
  body: string,
  band: 'full' | 'stripe',
  roof = '#8d9194',
  panto = false,
) {
  const b = new B();
  b.box(0, 0.3, 0, w * 0.8, 0.8, l * 0.94, dark);
  b.box(0, 1.0, 0, w, h - 1.25, l, body, { tint: band === 'full' ? 0.85 : 0 });
  b.box(0, h - 0.25, 0, w, 0.45, l, roof, { tx: 0.45, tz: 0.2 });
  b.box(0, h * 0.5, 0, w + 0.06, h * 0.24, l * 0.95, glass, { glow: 1 });
  if (band === 'stripe') b.box(0, 1.15, 0, w + 0.08, 0.5, l * 0.995, '#ffffff', { tint: 1 });
  b.box(0, h * 0.46, -l / 2 - 0.04, w * 0.8, h * 0.3, 0.1, glass);
  b.box(-w * 0.3, 1.2, -l / 2 - 0.06, 0.4, 0.3, 0.14, '#fff', { glow: 2 }).box(
    w * 0.3,
    1.2,
    -l / 2 - 0.06,
    0.4,
    0.3,
    0.14,
    '#fff',
    { glow: 2 },
  );
  b.box(-w * 0.3, 1.2, l / 2 + 0.06, 0.4, 0.3, 0.14, '#a00', { glow: 3 }).box(
    w * 0.3,
    1.2,
    l / 2 + 0.06,
    0.4,
    0.3,
    0.14,
    '#a00',
    { glow: 3 },
  );
  for (const z of [-0.28, 0, 0.28]) b.box(0, h + 0.12, z * l, w * 0.5, 0.28, l * 0.12, '#73777a');
  if (panto) {
    const py = h + 0.2,
      pz = -l * 0.16;
    b.box(0, py, pz, 1.1, 0.18, 1.4, '#44484c');
    b.box(0, py + 0.18, pz + 0.25, 0.18, 1.05, 0.18, '#3a3e42', { dz: -0.55 });
    b.box(0, py + 1.15, pz - 0.3, 1.75, 0.12, 0.22, '#2d3135');
  }
  return b;
}
/** Detailed modern/classic streetcar tram with bogies, doors, window pillars, LED displays, mirrors and Z-pantograph. */
function tram(l: number, w: number, h: number) {
  const b = new B();
  // Undercarriage & 2 bogies with steel wheelsets
  b.box(0, 0.26, 0, w * 0.78, 0.48, l * 0.92, dark);
  for (const bz of [-l * 0.29, l * 0.29]) {
    b.box(0, 0.18, bz, w * 0.88, 0.44, 2.7, '#222427');
    for (const wz of [-0.85, 0.85])
      for (const sx of [-w * 0.43, w * 0.43]) b.wheel(sx, 0.34, bz + wz, 0.33, 0.16, '#34373b', '#8d9297');
  }
  // Lower tinted body skirt + upper white/cream cabin + tapered roof shroud
  b.box(0, 0.52, 0, w, 0.88, l * 0.96, '#ffffff', { tint: 0.92, tz: 0.15 });
  b.box(0, 1.4, 0, w, h - 1.65, l * 0.95, '#f0eee8', { tint: 0.18, tz: 0.22 });
  b.box(0, h - 0.28, 0, w * 0.96, 0.34, l * 0.92, '#dfe0dc', { tx: 0.34, tz: 0.35 });
  // Lower bumper & anti-climber skirt at front and rear
  b.box(0, 0.34, -l / 2 + 0.04, w * 0.96, 0.42, 0.32, '#272a2e', { tx: 0.08 });
  b.box(0, 0.34, l / 2 - 0.04, w * 0.96, 0.42, 0.32, '#272a2e', { tx: 0.08 });
  b.box(0, 0.42, -l / 2 - 0.24, 0.28, 0.22, 0.42, '#44484d');
  // Continuous side window glazing + vertical window pillars + 3 framed passenger doors
  b.box(0, 1.44, 0, w + 0.04, 1.24, l * 0.88, glass, { glow: 1 });
  const bays = 8;
  for (let i = 0; i <= bays; i++) {
    const pz = -l * 0.41 + (i / bays) * l * 0.82;
    b.box(0, 1.42, pz, w + 0.08, 1.28, 0.14, '#e6e4de', { tint: 0.18 });
  }
  // 3 double passenger doors with full-height dark frames and tall glazing
  for (const dz of [-l * 0.27, 0, l * 0.27]) {
    b.box(0, 0.62, dz, w + 0.06, 2.08, 1.38, '#2a2e33');
    b.box(0, 0.78, dz, w + 0.09, 1.82, 1.22, glass, { glow: 1 });
    b.box(0, 0.62, dz, w + 0.11, 2.08, 0.08, '#202327');
  }
  // Front & rear raked windshields, LED route displays, side mirrors & light clusters
  b.box(0, 1.26, -l / 2 + 0.04, w * 0.86, 1.48, 0.16, glass, { glow: 1, dz: 0.22 });
  b.box(0, 1.32, l / 2 - 0.04, w * 0.84, 1.36, 0.14, glass, { glow: 1, dz: -0.16 });
  b.box(0, 2.74, -l / 2 + 0.18, w * 0.68, 0.28, 0.12, '#f5a623', { glow: 1 });
  b.box(w / 2 + 0.03, 2.52, -l * 0.34, 0.06, 0.22, 1.05, '#f5a623', { glow: 1 });
  // Side mirrors on cab
  for (const sx of [-1, 1]) {
    b.box(sx * (w / 2 + 0.16), 2.15, -l / 2 + 0.45, 0.26, 0.06, 0.06, '#23262a');
    b.box(sx * (w / 2 + 0.27), 1.92, -l / 2 + 0.42, 0.08, 0.38, 0.18, '#23262a');
  }
  // Headlights, fog lamps, top markers & rear brake/tail lamps
  for (const sx of [-w * 0.33, w * 0.33]) {
    b.box(sx, 0.92, -l / 2 - 0.06, 0.34, 0.24, 0.12, '#fff', { glow: 2 });
    b.box(sx * 0.82, 0.62, -l / 2 - 0.06, 0.22, 0.14, 0.1, '#ffe8b0', { glow: 2 });
    b.box(sx, 0.96, l / 2 + 0.06, 0.34, 0.28, 0.12, '#b00', { glow: 3 });
  }
  b.box(0, h - 0.12, -l / 2 + 0.28, 0.4, 0.12, 0.12, '#fff', { glow: 2 });
  // Roof equipment: AC pods, resistor bank, side roof skirts & detailed Z-pantograph
  b.box(-w * 0.4, h - 0.02, 0, 0.12, 0.26, l * 0.84, '#d2d4d0', { tint: 0.2 });
  b.box(w * 0.4, h - 0.02, 0, 0.12, 0.26, l * 0.84, '#d2d4d0', { tint: 0.2 });
  b.box(0, h + 0.02, -l * 0.26, w * 0.62, 0.32, 2.4, '#8b9094', { tx: 0.12, tz: 0.15 });
  b.box(0, h + 0.02, l * 0.06, w * 0.58, 0.28, 3.2, '#7c8185', { tx: 0.1, tz: 0.12 });
  b.box(0, h + 0.02, l * 0.3, w * 0.56, 0.26, 2.0, '#858a8e', { tx: 0.1, tz: 0.12 });
  const py = h + 0.06,
    pz = -l * 0.1;
  b.box(0, py, pz, 1.05, 0.14, 1.35, '#3b3f44');
  for (const ix of [-0.42, 0.42])
    for (const iz of [-0.52, 0.52]) b.box(ix, py + 0.12, pz + iz, 0.12, 0.14, 0.12, '#8b3a2b');
  b.box(0, py + 0.22, pz + 0.36, 0.14, 0.62, 0.14, '#363a3f', { dz: -0.78 });
  b.box(0, py + 0.82, pz - 0.42, 0.12, 0.56, 0.12, '#363a3f', { dz: 0.52 });
  b.box(0, py + 1.36, pz + 0.04, 1.82, 0.09, 0.1, '#2a2e33');
  b.box(0, py + 1.36, pz + 0.22, 1.82, 0.09, 0.1, '#2a2e33');
  return b;
}
/** Detailed city bus (standard, articulated or shuttle) with octagonal wheels, window pillars, doors, mirrors & AC unit. */
function bus(l: number, artic: boolean, tint: number) {
  const b = new B(),
    seg = artic
      ? [
          [-l * 0.21, l * 0.56],
          [l * 0.295, l * 0.39],
        ]
      : [[0, l]];
  if (artic) {
    // Ribbed accordion bellows joint
    b.box(0, 0.52, l * 0.085, 2.28, 2.38, 1.28, '#26292d');
    for (let k = -2; k <= 2; k++) b.box(0, 0.5, l * 0.085 + k * 0.24, 2.38, 2.44, 0.08, '#34383e');
  }
  for (const [z, L] of seg) {
    b.box(0, 0.3, z, 2.28, 0.52, L * 0.95, dark);
    b.box(0, 0.66, z, 2.54, 2.24, L, white, { tint: 0, tz: 0.14, dz: 0.06 });
    b.box(0, 0.72, z, 2.59, 0.78, L * 1.002, '#ffffff', { tint });
    // Glazing band + vertical window mullions
    b.box(0, 1.54, z, 2.61, 0.98, L * 0.92, glass, { glow: 1 });
    const nPil = Math.max(3, Math.round(L / 2.1));
    for (let i = 0; i <= nPil; i++) {
      const pz = z - L * 0.44 + (i / nPil) * L * 0.88;
      b.box(0, 1.52, pz, 2.64, 1.02, 0.12, '#e8e6e0');
    }
    // Roof fairing + AC pod + roof hatch
    b.box(0, 2.9, z, 2.34, 0.22, L * 0.9, '#ffffff', { tint: tint * 0.85, tx: 0.22, tz: 0.18 });
    b.box(0, 3.1, z + L * 0.06, 1.52, 0.32, L * 0.28, '#8a8e92', { tx: 0.16, tz: 0.16 });
    b.box(0, 3.12, z - L * 0.22, 0.78, 0.08, 0.78, '#c5c8cb');
  }
  // Passenger doors on the right (+X) curb side
  const doors = artic ? [-l * 0.41, -l * 0.05, l * 0.24] : l > 10 ? [-l * 0.37, l * 0.02] : [-l * 0.3];
  for (const dz of doors) {
    b.box(1.27, 0.56, dz, 0.1, 2.02, 1.24, '#24272b');
    b.box(1.3, 0.7, dz, 0.08, 1.78, 1.08, glass, { glow: 1 });
    b.box(1.32, 0.56, dz, 0.06, 2.02, 0.06, '#1e2024');
  }
  // Wheel arch cutouts & octagonal wheels with metallic hubs
  const axles = artic ? [-l * 0.35, l * 0.01, l * 0.34] : [-l * 0.3, l * 0.3];
  for (const az of axles) {
    b.box(0, 0.38, az, 2.6, 0.66, 1.18, '#16181a');
    for (const sx of [-1.18, 1.18]) b.wheel(sx, 0.48, az, 0.48, 0.3);
  }
  // Front bumper, radiator grille, raked windshield, LED route board & mirrors
  b.box(0, 0.38, -l / 2 - 0.04, 2.52, 0.38, 0.24, '#25282c', { tx: 0.06 });
  b.box(0, 0.8, -l / 2 - 0.03, 1.45, 0.42, 0.08, '#1c1f23');
  b.box(0, 1.3, -l / 2 - 0.01, 2.34, 1.38, 0.14, glass, { glow: 1, dz: 0.16 });
  b.box(0, 2.58, -l / 2 + 0.06, 1.76, 0.3, 0.1, '#f5a623', { glow: 1 });
  b.box(1.31, 2.38, -l * 0.22, 0.05, 0.22, 0.96, '#f5a623', { glow: 1 });
  for (const sx of [-1, 1]) {
    b.box(sx * 1.42, 2.28, -l / 2 + 0.22, 0.28, 0.06, 0.06, '#23262a');
    b.box(sx * 1.54, 2.04, -l / 2 + 0.18, 0.08, 0.4, 0.16, '#23262a');
  }
  // Rear bumper, engine louvres, rear window & light clusters
  b.box(0, 0.4, l / 2 + 0.03, 2.52, 0.36, 0.2, '#25282c');
  b.box(0, 0.92, l / 2 + 0.02, 1.6, 0.56, 0.08, '#32363b');
  b.box(0, 1.72, l / 2 + 0.02, 2.05, 0.78, 0.08, glass, { glow: 1 });
  for (const s of [-0.94, 0.94]) {
    b.box(s, 0.76, -l / 2 - 0.07, 0.38, 0.24, 0.12, '#fff', { glow: 2 });
    b.box(s, 0.92, l / 2 + 0.06, 0.28, 0.44, 0.1, '#b00', { glow: 3 });
  }
  return b;
}
/** Detailed 3D passenger car (sedan/hatchback) for close-up street traffic. Forward is -Z. */
function car() {
  const b = new B();
  // Undercarriage & lower body with tapered hood/trunk
  b.box(0, 0.22, 0, 1.64, 0.24, 4.1, dark);
  b.box(0, 0.34, 0, 1.82, 0.54, 4.36, '#ffffff', { tint: 1, tx: 0.08, tz: 0.12 });
  // Sculpted cabin / greenhouse + dark window bands
  b.box(0, 0.86, 0.16, 1.54, 0.54, 2.18, '#ffffff', { tint: 1, tx: 0.16, tz: 0.36 });
  b.box(0, 0.9, 0.16, 1.56, 0.42, 1.92, glass, { glow: 1, tx: 0.14, tz: 0.3 });
  b.box(0, 0.88, -0.82, 1.44, 0.46, 0.14, glass, { glow: 1, dz: 0.28 });
  b.box(0, 0.88, 1.14, 1.4, 0.44, 0.14, glass, { glow: 1, dz: -0.22 });
  // Bumpers, front grille & side mirrors
  b.box(0, 0.26, -2.18, 1.76, 0.24, 0.16, '#23262a', { tx: 0.06 });
  b.box(0, 0.26, 2.18, 1.76, 0.24, 0.16, '#23262a', { tx: 0.06 });
  b.box(0, 0.52, -2.18, 0.86, 0.2, 0.08, '#1a1d21');
  for (const sx of [-1, 1]) b.box(sx * 0.96, 0.92, -0.58, 0.16, 0.1, 0.12, '#ffffff', { tint: 1 });
  // 4 octagonal wheels with silver hubs
  for (const az of [-1.32, 1.32]) for (const sx of [-0.84, 0.84]) b.wheel(sx, 0.33, az, 0.33, 0.22);
  // Dual headlights & dual taillights
  for (const sx of [-0.62, 0.62]) {
    b.box(sx, 0.58, -2.2, 0.3, 0.14, 0.08, '#fff', { glow: 2 });
    b.box(sx, 0.6, 2.2, 0.32, 0.15, 0.08, '#b00', { glow: 3 });
  }
  return b;
}
/** Detailed 3D delivery van / box truck for close-up street traffic. Forward is -Z. */
function truck() {
  const b = new B();
  b.box(0, 0.3, 0, 1.92, 0.36, 6.4, dark);
  // Tinted cab in front (-Z)
  b.box(0, 0.52, -2.25, 2.08, 1.62, 1.85, '#ffffff', { tint: 1, tx: 0.08, tz: 0.14, dz: 0.06 });
  b.box(0, 1.24, -3.14, 1.92, 0.78, 0.12, glass, { glow: 1, dz: 0.14 });
  b.box(0, 1.28, -2.25, 2.12, 0.66, 1.35, glass, { glow: 1 });
  b.box(0, 0.66, -3.2, 1.25, 0.42, 0.08, '#1d2024');
  b.box(0, 0.34, -3.22, 2.12, 0.26, 0.18, '#25282c');
  for (const sx of [-1, 1]) b.box(sx * 1.16, 1.56, -2.62, 0.1, 0.3, 0.14, '#23262a');
  // White/cream cargo box behind cab (+Z)
  b.box(0, 0.72, 0.92, 2.2, 1.96, 4.42, '#eceae4', { tx: 0.04, tz: 0.04 });
  b.box(0, 2.66, 0.92, 2.12, 0.08, 4.32, '#d6d4ce');
  b.box(0, 0.42, 3.14, 2.16, 0.24, 0.14, '#25282c');
  // 4 octagonal wheels
  for (const az of [-2.18, 1.72]) for (const sx of [-0.98, 0.98]) b.wheel(sx, 0.42, az, 0.42, 0.28);
  // Dual headlights & taillights
  for (const sx of [-0.76, 0.76]) {
    b.box(sx, 0.64, -3.24, 0.34, 0.18, 0.1, '#fff', { glow: 2 });
    b.box(sx, 0.6, 3.18, 0.32, 0.2, 0.1, '#b00', { glow: 3 });
  }
  return b;
}
function airliner(
  L: number,
  span: number,
  r: number,
  engines: number,
  o: { tProp?: boolean; tTail?: boolean; hump?: boolean } = {},
) {
  const b = new B(),
    y = r + 1.2;
  b.tube(
    0,
    [
      [-L / 2, r * 0.08, y - r * 0.18],
      [-L * 0.47, r * 0.55, y - r * 0.08],
      [-L * 0.42, r * 0.88, y],
      [-L * 0.36, r, y],
      [L * 0.22, r, y],
      [L * 0.38, r * 0.62, y + r * 0.25],
      [L / 2, r * 0.12, y + r * 0.55],
    ],
    10,
    (i, j) => (i === 1 && (j === 0 || j === 9) ? glass : j >= 4 && j <= 5 ? '#c9cdd0' : white),
    { tint: (i) => (i >= 5 ? 0.9 : 0), glow: (i, j) => ((j === 2 || j === 7) && i >= 2 && i <= 4 ? 1 : 0) },
  );
  const rc = L * 0.17,
    tc = rc * 0.3,
    sw = span * 0.23,
    z0 = -L * 0.1;
  for (const s of [-1, 1]) {
    b.flat(
      s > 0
        ? [
            [0, y - r * 0.5, z0],
            [0, y - r * 0.5, z0 + rc],
            [(s * span) / 2, y + r * 0.15, z0 + sw + tc],
            [(s * span) / 2, y + r * 0.15, z0 + sw],
          ]
        : [
            [0, y - r * 0.5, z0],
            [(s * span) / 2, y + r * 0.15, z0 + sw],
            [(s * span) / 2, y + r * 0.15, z0 + sw + tc],
            [0, y - r * 0.5, z0 + rc],
          ],
      r * 0.14,
      '#cdd1d4',
    );
    b.box((s * span) / 2, y + r * 0.1, z0 + sw + tc * 0.4, 0.5, 0.5, 0.8, '#fff', { glow: s < 0 ? 4 : 5 });
    const ty = o.tTail ? y + r * 3.1 : y + r * 0.5,
      ts = span * 0.17,
      tz = L * 0.37;
    b.flat(
      s > 0
        ? [
            [0, ty, tz],
            [0, ty, tz + rc * 0.5],
            [s * ts, ty, tz + rc * 0.7],
            [s * ts, ty, tz + rc * 0.45],
          ]
        : [
            [0, ty, tz],
            [s * ts, ty, tz + rc * 0.45],
            [s * ts, ty, tz + rc * 0.7],
            [0, ty, tz + rc * 0.5],
          ],
      r * 0.1,
      '#cdd1d4',
    );
    if (o.tProp) {
      b.tube(
        s * span * 0.2,
        [
          [z0 - 2.2, 0.15, y + r * 0.2],
          [z0 - 1.6, r * 0.42, y + r * 0.2],
          [z0 + rc * 0.5, r * 0.36, y + r * 0.2],
        ],
        8,
        '#d9dcde',
      );
      b.tube(
        s * span * 0.2,
        [
          [z0 - 1.9, 1.9, y + r * 0.2],
          [z0 - 1.85, 0.1, y + r * 0.2],
        ],
        10,
        '#7c8084',
      );
    } else if (o.tTail)
      b.tube(
        s * r * 1.5,
        [
          [L * 0.2, r * 0.4, y + r * 0.5],
          [L * 0.26, r * 0.48, y + r * 0.5],
          [L * 0.36, r * 0.3, y + r * 0.5],
        ],
        8,
        '#d4d7d9',
        { tint: 0.4 },
      );
    else
      for (let e = 0; e < engines / 2; e++) {
        const ex = s * span * (0.17 + e * 0.13),
          ez = z0 + sw * (0.36 + e * 0.26) - L * 0.03;
        b.tube(
          ex,
          [
            [ez - r * 0.95, r * 0.5, y - r * 0.85],
            [ez - r * 0.5, r * 0.58, y - r * 0.85],
            [ez + r * 0.6, r * 0.46, y - r * 0.85],
            [ez + r * 1.1, r * 0.2, y - r * 0.85],
          ],
          9,
          '#d9dcdf',
          { tint: 0.35 },
        );
      }
  }
  b.fin(
    [
      [0, y + r * 0.5, L * 0.28],
      [0, y + r * 3.3, L * 0.44],
      [0, y + r * 3.3, L * 0.5],
      [0, y + r * 0.6, L * 0.45],
    ],
    white,
    1,
  );
  b.box(0, y - r - 0.15, 0, 0.5, 0.3, 0.8, '#f33', { glow: 6 }).box(0, y + r, -L * 0.05, 0.4, 0.3, 0.6, '#fff', {
    glow: 6,
  });
  b.box(0, y - r * 0.3, -L * 0.49, r * 0.5, 0.3, 0.4, '#fff', { glow: 2 });
  if (o.hump) b.box(0, y + r * 0.55, -L * 0.3, r * 1.2, r * 0.75, L * 0.26, white, { tx: r * 0.3, tz: 2.5 });
  return b;
}
function hull(b: B, L: number, W: number, H: number, hex: string, tint = 0, bow = 0.28) {
  const k = new THREE.Color(hex),
    c = [k.r, k.g, k.b],
    st = L / 2,
    n = 6,
    rail: number[][] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    rail.push([(W / 2) * Math.sqrt(1 - (1 - t) ** 2), H * (1 + 0.28 * (1 - t) ** 2), -L / 2 + t * L * bow]);
  }
  rail.push([W / 2, H, st]);
  for (let i = 0; i < rail.length - 1; i++) {
    const [a, d] = [rail[i], rail[i + 1]],
      lo = (q: number[]) => [q[0] * 0.8, -1.5, q[2] + (q[2] < -L / 2 + L * bow ? L * 0.02 : 0)];
    b.quad(a, d, lo(d), lo(a), c, tint);
    const m = (q: number[]) => [-q[0], q[1], q[2]];
    b.quad(m(d), m(a), m(lo(a)), m(lo(d)), c, tint);
    b.quad(a, m(a), m(d), d, [0.42, 0.38, 0.33], 0);
  }
  b.quad([W / 2, H, st], [-W / 2, H, st], [-W * 0.4, -1.5, st], [W * 0.4, -1.5, st], c, tint);
}
function ferry() {
  const b = new B();
  for (const s of [-2.9, 2.9]) b.box(s, -1, 0, 2, 2.6, 30, '#1f3d63', { tz: 0.6 });
  b.box(0, 1.2, 0.5, 8.6, 0.7, 29, '#e9e7e0', { tz: -0.4 });
  b.box(0, 1.9, 1.5, 7.8, 2.5, 22, '#f3f1ea', { tint: 0.0 });
  b.box(0, 2.5, 1.5, 7.9, 1.1, 20.5, glass, { glow: 1 });
  b.box(0, 4.4, 3, 6.8, 0.3, 18, '#ffffff', { tint: 1 });
  b.box(0, 4.7, -3.2, 5.2, 2.1, 6, '#f3f1ea', { tz: 0.5, tx: 0.2 });
  b.box(0, 5.3, -3.4, 5.3, 1, 5.6, glass, { glow: 1 });
  b.box(0, 6.8, -2.5, 0.25, 3, 0.25, '#ddd').box(0, 9.6, -2.5, 0.5, 0.4, 0.5, '#fff', { glow: 6 });
  b.box(-4.2, 2.6, -10, 0.4, 0.4, 0.6, '#f00', { glow: 4 }).box(4.2, 2.6, -10, 0.4, 0.4, 0.6, '#0f0', { glow: 5 });
  return b;
}
function container() {
  const b = new B(),
    L = 100;
  hull(b, L, 15, 5, '#27374a', 0.5);
  const pal = ['#9a4434', '#35627f', '#c08a3a', '#4b7256', '#7d8387', '#a8a294', '#5d3f55'];
  let k = 0;
  for (let z = -34; z < 34; z += 6.2)
    for (let x = -5.2; x <= 5.3; x += 2.6) {
      const h = 2 + ((k * 7) % 4);
      for (let y = 0; y < h; y++) b.box(x, 5 + y * 1.35, z, 2.4, 1.25, 5.6, pal[(k * 5 + y * 3) % pal.length]);
      k++;
    }
  b.box(0, 5, 40, 13, 12, 5, '#efeadf').box(0, 14, 39.6, 14.5, 1.6, 5, glass, { glow: 7 });
  b.box(0, 17, 41, 2.6, 4, 2.6, '#27374a', { tint: 1 });
  b.box(0, 8, -46, 0.4, 4, 0.4, '#ddd').box(0, 12, -46, 0.8, 0.8, 0.8, '#fff', { glow: 6 });
  return b;
}
function tanker() {
  const b = new B();
  hull(b, 100, 16, 5, '#5c2b26', 0.4);
  b.box(0, 5.3, -6, 13, 0.6, 72, '#7c4a3d');
  b.box(0, 5.9, -6, 1.2, 1, 70, '#8d8d86');
  for (let z = -38; z < 28; z += 11) b.box(0, 5.8, z, 11, 0.5, 0.7, '#8d8d86');
  b.box(0, 5, 38, 13.5, 10, 8, '#efeadf').box(0, 12.6, 37.4, 15, 1.6, 8, glass, { glow: 7 });
  b.box(0, 15, 41, 2.6, 3.4, 2.6, '#333', { tint: 0.7 });
  b.box(0, 6, -44, 0.4, 5, 0.4, '#ddd').box(0, 11, -44, 0.8, 0.8, 0.8, '#fff', { glow: 6 });
  return b;
}
function cruise() {
  const b = new B();
  hull(b, 100, 13, 5, '#f4f3ee');
  for (let i = 0; i < 6; i++) {
    b.box(0, 5 + i * 1.9, 2 + i * 0.6, 12.2 - i * 0.25, 1.9, 80 - i * 3.5, '#f7f5ef');
    b.box(0, 5.6 + i * 1.9, 2 + i * 0.6, 12.4 - i * 0.25, 0.75, 78 - i * 3.5, glass, { glow: 7 });
  }
  b.box(0, 16.4, 18, 4, 4.6, 7, '#2f5d8c', { tint: 1, tz: 1 });
  b.box(0, 16.4, -20, 8, 0.4, 26, '#5fb2c2');
  return b;
}
function tug() {
  const b = new B();
  hull(b, 28, 10, 3.2, '#23262b', 0.2);
  b.box(0, 3.2, 0, 7, 3, 12, '#a33f2c', { tint: 0.5 })
    .box(0, 6.2, -2, 5, 2.8, 5.5, '#efe9dc')
    .box(0, 7, -2, 5.1, 1.1, 5.2, glass, { glow: 1 })
    .box(0, 6, 4, 2, 4, 2, '#23262b');
  b.box(0, 9, -1, 0.3, 4, 0.3, '#ddd').box(0, 13, -1, 0.6, 0.6, 0.6, '#fff', { glow: 6 });
  return b;
}
function sail() {
  const b = new B();
  hull(b, 14, 4, 1.3, '#f2efe6');
  b.box(0, 1.3, 1, 2.4, 0.8, 5, '#d8c9a8');
  b.box(0, 1.3, -0.6, 0.25, 17, 0.25, '#ddd');
  b.fin(
    [
      [0.05, 2.6, 0],
      [0.05, 17.5, -0.4],
      [0.5, 2.6, 6.2],
    ],
    '#f7f4ea',
    0,
  );
  b.fin(
    [
      [-0.05, 16, -0.8],
      [-0.4, 1.8, -6.4],
      [-0.1, 2.2, -0.8],
    ],
    '#f1ede0',
    0.25,
  );
  return b;
}
function boat() {
  const b = new B();
  hull(b, 20, 6, 2, '#f0ede4', 0.35);
  b.box(0, 2, 1, 4.2, 2.2, 8, '#f4f1e9')
    .box(0, 2.7, 0.8, 4.3, 0.9, 7.6, glass, { glow: 1 })
    .box(0, 4.2, 1.6, 3, 1.2, 4, '#e6e2d6');
  b.box(0, 5.4, 1, 0.2, 2.2, 0.2, '#ddd').box(0, 7.5, 1, 0.5, 0.5, 0.5, '#fff', { glow: 6 });
  return b;
}
function fishing() {
  const b = new B();
  hull(b, 24, 7, 2.6, '#2d5f6e', 0.3);
  b.box(0, 2.6, -4, 4.6, 3.4, 6, '#efe9dc').box(0, 4.2, -4.2, 4.7, 1.1, 5.7, glass, { glow: 1 });
  for (const s of [-2.4, 2.4]) b.box(s, 2.6, 6, 0.3, 8, 0.3, '#c9b27a');
  b.box(0, 10.2, 6, 5.2, 0.3, 0.3, '#c9b27a');
  b.box(0, 6, -4, 0.25, 6, 0.25, '#ddd').box(0, 12, -4, 0.6, 0.6, 0.6, '#fff', { glow: 6 });
  return b;
}
function heli() {
  const b = new B();
  b.tube(
    0,
    [
      [-5, 0.2, 2],
      [-4, 1.1, 2.1],
      [-1.5, 1.5, 2.4],
      [1.5, 1.3, 2.5],
      [3, 0.5, 2.9],
      [8, 0.18, 3.2],
    ],
    8,
    (i) => (i === 1 ? glass : '#e7e4dc'),
    { tint: (i) => (i > 2 ? 0.8 : 0.2) },
  );
  b.fin(
    [
      [0, 3.1, 6.8],
      [0, 4.8, 8],
      [0, 4.8, 8.6],
      [0, 2.8, 8.2],
    ],
    '#ddd',
    1,
  );
  b.box(0, 3.8, 0, 0.4, 0.8, 0.4, dark);
  b.box(0, 4.5, 0, 0.35, 0.1, 13.5, '#50555a').box(0, 4.5, 0, 13.5, 0.1, 0.35, '#50555a');
  for (const s of [-1.1, 1.1])
    b.box(s, 0.2, -0.5, 0.2, 0.2, 5.5, dark)
      .box(s, 0.3, -1.5, 0.15, 0.9, 0.15, dark)
      .box(s, 0.3, 1, 0.15, 0.9, 0.15, dark);
  b.box(0, 1.1, 0, 0.5, 0.3, 0.5, '#f33', { glow: 6 });
  return b;
}
function ga() {
  const b = new B();
  b.tube(
    0,
    [
      [-4, 0.25, 1.4],
      [-3.6, 0.6, 1.5],
      [-1, 0.75, 1.8],
      [1, 0.55, 1.8],
      [4.2, 0.14, 1.9],
    ],
    7,
    white,
    { tint: (i) => (i > 1 ? 0.5 : 0) },
  );
  for (const s of [-1, 1])
    b.flat(
      s > 0
        ? [
            [0, 2.5, -1.3],
            [0, 2.5, 0.3],
            [5.4, 2.7, 0.2],
            [5.4, 2.7, -1],
          ]
        : [
            [0, 2.5, -1.3],
            [-5.4, 2.7, -1],
            [-5.4, 2.7, 0.2],
            [0, 2.5, 0.3],
          ],
      0.15,
      '#e8e6df',
    );
  b.flat(
    [
      [-1.7, 2, 3.4],
      [-1.7, 2, 4.2],
      [1.7, 2, 4.2],
      [1.7, 2, 3.4],
    ],
    0.1,
    '#e8e6df',
  );
  b.fin(
    [
      [0, 1.9, 3],
      [0, 3.4, 4],
      [0, 3.4, 4.4],
      [0, 1.9, 4.3],
    ],
    white,
    1,
  );
  b.box(0, 1.35, -4.1, 1.9, 0.1, 0.1, dark);
  b.box(0, 2.8, 0, 0.3, 0.2, 0.3, '#f33', { glow: 6 });
  return b;
}
export const MODELS: Record<string, { geo: THREE.BufferGeometry; len: number }> = Object.fromEntries(
  Object.entries({
    subway: [railcar(20, 3, 3.7, '#c9cccd', 'stripe'), 20],
    trolley: [tram(17, 2.5, 3.5), 17],
    coach: [railcar(25.5, 3.1, 4.7, '#b4b8ba', 'stripe'), 25.5],
    loco: [
      (() => {
        const b = new B();
        b.box(0, 0.4, 0, 2.7, 1, 17.5, dark);
        b.box(0, 1.3, 0.8, 3.05, 3.1, 16, '#b9b6c2', { tint: 0.55 });
        b.box(0, 1.3, -8.2, 3.05, 2.4, 2.4, '#80276C', { tint: 0.6, tz: 0.5, dz: 0.5 });
        b.box(0, 3, -7.2, 2.8, 0.9, 1.2, glass);
        b.box(0, 4.4, 2, 1.8, 0.4, 8, '#6f6f73');
        b.box(0, 4.8, 3.5, 0.2, 1.0, 0.2, '#3a3e42', { dz: -0.5 });
        b.box(0, 5.75, 3.0, 1.8, 0.12, 0.22, '#2d3135');
        for (const s of [-0.9, 0.9]) b.box(s, 1.6, -9.4, 0.4, 0.3, 0.2, '#fff', { glow: 2 });
        return b;
      })(),
      18.5,
    ],
    bus: [bus(12.2, false, 1), 12.2],
    artic: [bus(18.3, true, 1), 18.3],
    shuttle: [bus(8, false, 0.9), 8],
    ferry: [ferry(), 30],
    car: [car(), 4.45],
    truck: [truck(), 6.8],
    narrow: [airliner(39, 35, 1.95, 2), 39],
    wide: [airliner(64, 60, 3, 2), 64],
    quad: [airliner(71, 66, 3.1, 4, { hump: true }), 71],
    regional: [airliner(32, 27, 1.4, 2, { tTail: true }), 32],
    prop: [airliner(22, 27, 1.2, 2, { tProp: true }), 22],
    bizjet: [airliner(20, 19, 1.05, 2, { tTail: true }), 20],
    ga: [ga(), 9],
    heli: [heli(), 13],
    container: [container(), 100],
    tanker: [tanker(), 100],
    cruise: [cruise(), 100],
    tug: [tug(), 28],
    sail: [sail(), 14],
    boat: [boat(), 20],
    fishing: [fishing(), 24],
  } as Record<string, [B, number]>).map(([k, [b, l]]) => [k, { geo: b.build(), len: l }]),
);

const VS =
  COMMON_VERT +
  /* glsl */ `attribute vec4 col; attribute float glow; attribute vec3 iTint; attribute vec2 iState; varying vec3 vW; varying vec3 vN; varying vec4 vC; varying float vG; varying vec3 vT; varying vec2 vS; varying float vLy;
void main(){ vec4 w=modelMatrix*instanceMatrix*vec4(position,1.); vW=w.xyz; vN=normalize(mat3(instanceMatrix)*normal); vC=col; vG=glow; vT=iTint; vS=iState; vLy=position.y; gl_Position=projectionMatrix*viewMatrix*w; }`;
const FS =
  COMMON_FRAG +
  /* glsl */ `varying vec3 vW; varying vec3 vN; varying vec4 vC; varying float vG; varying vec3 vT; varying vec2 vS; varying float vLy; uniform float uGhost;
void main(){ vec3 N=normalize(vN); vec3 alb=mix(vC.rgb,vC.rgb*vT,vC.a); float g=floor(vG+.5); float ao=mix(.64,1.,N.y*.5+.5)*mix(.76,1.,smoothstep(0.,1.1,vLy)); vec3 c=lit(alb,N,vW,ao); vec3 V=normalize(cameraPosition-vW); vec3 R=reflect(-V,N); float fr=pow(1.-max(dot(N,V),0.),2.4); c+=sky(vec3(R.x,abs(R.y),R.z))*(g==1.?.42:.09)*fr+uSunCol*pow(max(dot(R,uSunDir),0.),56.)*(g==1.?.38:.16)*(1.-uCloud);
  c+=vT*vC.a*.10*(uSkyCol+.05); float L=uLamps; if(g==1.) c+=vec3(1.,.80,.50)*L*1.35; else if(g==7.) c+=vec3(1.,.78,.48)*L*1.5; else if(g==2.) c+=vec3(1.,.95,.82)*(L*7.+.25); else if(g==3.) c+=vec3(1.,.05,.02)*(L*3.+.1); else if(g==4.) c+=vec3(1.,.05,.04)*(L*6.+.3); else if(g==5.) c+=vec3(.1,1.,.3)*(L*5.+.3); else if(g==6.){ float s=smoothstep(.9,1.,sin(uTime*5.+vS.x*40.)); c+=vec3(1.,.9,.85)*s*(L*14.+2.); }
  c+=alb*L*.10*vC.a*vT; c+=(vec3(1.,.90,.62)*.9+c*.25)*vS.y*pow(1.-max(dot(N,V),0.),2.2);
  if(uGhost>.5){ float f=pow(1.-max(dot(N,V),0.),1.4); gl_FragColor=vec4(vT*(.40+.7*f)*(1.+uLamps*.35+uXray*1.4),(.26+.4*f)*(1.+uXray)); return; }
  gl_FragColor=vec4(fog(c,vW,cameraPosition),1.); }`;
export const vehicleMat = new THREE.ShaderMaterial({
  uniforms: { ...U, uGhost: { value: 0 } },
  vertexShader: VS,
  fragmentShader: FS,
});
export const ghostMat = new THREE.ShaderMaterial({
  uniforms: { ...U, uGhost: { value: 1 } },
  vertexShader: VS,
  fragmentShader: FS,
  transparent: true,
  depthTest: false,
  depthWrite: false,
  blending: THREE.NormalBlending,
});
export const vehicleDepth = new THREE.ShaderMaterial({
  vertexShader: 'void main(){ gl_Position=projectionMatrix*viewMatrix*modelMatrix*instanceMatrix*vec4(position,1.); }',
  fragmentShader: 'void main(){}',
  colorWrite: false,
  polygonOffset: true,
  polygonOffsetFactor: 1.5,
  polygonOffsetUnits: 2,
});

/** One GPU-instanced batch per miniature. */
export class Batch {
  mesh: THREE.InstancedMesh;
  n = 0;
  private tint: THREE.InstancedBufferAttribute;
  private state: THREE.InstancedBufferAttribute;
  cap: number;
  constructor(
    private geo: THREE.BufferGeometry,
    private ghost: boolean,
    private parent: THREE.Group,
    private reg: (o: THREE.Object3D) => void,
    cap = 32,
  ) {
    this.cap = cap;
    this.mesh = null!;
    this.tint = null!;
    this.state = null!;
    this.make();
  }
  private make() {
    const g = new THREE.BufferGeometry();
    for (const k of ['position', 'normal', 'col', 'glow']) g.setAttribute(k, this.geo.getAttribute(k));
    this.tint = new THREE.InstancedBufferAttribute(new Float32Array(this.cap * 3), 3);
    this.state = new THREE.InstancedBufferAttribute(new Float32Array(this.cap * 2), 2);
    g.setAttribute('iTint', this.tint);
    g.setAttribute('iState', this.state);
    const m = new THREE.InstancedMesh(g, this.ghost ? ghostMat : vehicleMat, this.cap);
    m.frustumCulled = false;
    m.renderOrder = this.ghost ? 40 : 10;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.userData.depth = vehicleDepth;
    m.matrixAutoUpdate = false;
    if (this.mesh) {
      (m.instanceMatrix.array as Float32Array).set(this.mesh.instanceMatrix.array as Float32Array);
      this.parent.remove(this.mesh);
      this.mesh.dispose();
    }
    this.mesh = m;
    this.parent.add(m);
    if (!this.ghost) this.reg(m);
  }
  add(m: THREE.Matrix4, c: THREE.Color, seed: number, sel: number) {
    if (this.n >= this.cap) {
      const t = this.tint.array.slice(0),
        s = this.state.array.slice(0);
      this.cap *= 2;
      this.make();
      (this.tint.array as Float32Array).set(t);
      (this.state.array as Float32Array).set(s);
    }
    m.toArray(this.mesh.instanceMatrix.array as Float32Array, this.n * 16);
    const i = this.n++;
    this.tint.setXYZ(i, c.r, c.g, c.b);
    this.state.setXY(i, seed, sel);
  }
  flush() {
    const m = this.mesh;
    m.count = this.n;
    m.visible = this.n > 0;
    if (this.n) {
      for (const a of [m.instanceMatrix, this.tint, this.state]) {
        a.clearUpdateRanges();
        a.addUpdateRange(0, this.n * a.itemSize);
        a.needsUpdate = true;
      }
    }
    this.n = 0;
  }
}
