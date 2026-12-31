import * as THREE from 'three';
import { COMMON_FRAG, U as ENV_U } from '../engine/env.ts';
import { layer, saveLayers } from './layers.ts';
import {
  HEATMAP_SIZE,
  detectPreset,
  pickNearestCell,
  presetMask,
  rasterizeHeatmap,
  validCrimeData,
  worldToUv,
  type CrimeData,
  type CrimeMetric,
  type CrimePick,
  type CrimePresetId,
  type CrimePresetName,
} from './crime-math.ts';

const VERT = /* glsl */ `
precision highp float;
varying vec2 vUv; varying vec3 vW;
void main() {
  vUv = uv;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const FRAG =
  COMMON_FRAG +
  /* glsl */ `
uniform sampler2D uMap;
uniform float uAlpha;
varying vec2 vUv; varying vec3 vW;
void main() {
  REFLCLIP
  if (uAlpha < 0.01) discard;
  vec4 tex = texture2D(uMap, vUv);
  if (tex.a < 0.02) discard;
  vec3 alb = pow(max(tex.rgb, 0.0), vec3(2.2));
  vec3 N = terrainN(vW.xz, 1.0);
  // lit like the ground by day; at night keep the palette readable without turning neon
  vec3 c = lit(alb * 0.78, N, vW, 1.0) + alb * mix(vec3(0.04), vec3(0.12, 0.10, 0.09), uNight);
  gl_FragColor = vec4(fog(c, vW, cameraPosition), tex.a * uAlpha * mix(1.0, 0.72, uNight));
}`;

/** Mesh grid segments across the baked bounds (~133 m per vertex across a city; follows steep slopes). */
const GRID = 256;
/** Lift above the terrain in metres, plus polygon offset to avoid z-fighting on slopes. */
const LIFT = 1.0;
const RING_SEG = 48;

function read<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem('lb.crime.' + key) ?? 'null') as T | null) ?? fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, value: unknown) {
  try {
    localStorage.setItem('lb.crime.' + key, JSON.stringify(value));
  } catch {
    /* private mode */
  }
}
/**
 * Safety Heatmap: a lazily loaded, terrain-draped 3D layer.
 * Nothing is fetched or allocated on the GPU until the visitor first enables the layer; a city without
 * /city/crime/data.json silently turns the layer off.
 */
export class CrimeHeatmap {
  data: CrimeData | null = null;
  unavailable = false;
  metric: CrimeMetric;
  mask: boolean[];
  /** Called whenever the layer becomes visible/hidden, loads, or its metric/mask changes. */
  onChange: () => void = () => {};
  private loading: Promise<void> | null = null;
  private group = new THREE.Group();
  private mesh: THREE.Mesh | null = null;
  private tex: THREE.DataTexture | null = null;
  private rgba: Uint8Array | null = null;
  private ring: THREE.LineLoop | null = null;
  private highlightIdx: number | null = null;
  private dirty = true;
  private disposed = false;
  private abort: AbortController | null = null;

  constructor(
    private scene: THREE.Scene,
    private height: (x: number, z: number) => number,
  ) {
    const m = read<CrimeMetric>('metric', 'harm');
    this.metric = m === 'perCapita' || m === 'raw' ? m : 'harm';
    const saved = read<boolean[] | null>('mask', null);
    this.mask = Array.isArray(saved) && saved.length === 12 ? saved.map(Boolean) : presetMask('serious');
    this.group.visible = false;
    scene.add(this.group);
  }

  /** Active and loaded (HUD + picking only then). */
  get shown() {
    return layer('crime-heatmap').on && !this.unavailable && !!this.data;
  }
  get preset(): CrimePresetId {
    return detectPreset(this.mask);
  }
  get highlighted(): number | null {
    return this.highlightIdx;
  }

  /** Reconcile with the layer switch: lazy-load on enable, hide everything on disable. */
  async sync(): Promise<void> {
    if (this.disposed) return;
    if (!layer('crime-heatmap').on) {
      this.group.visible = false;
      if (this.mesh) this.mesh.visible = false;
      this.highlightIdx = null;
      this.hideRing();
      this.onChange();
      return;
    }
    if (this.unavailable) {
      this.failSilently();
      this.onChange();
      return;
    }
    if (!this.data) {
      if (!this.loading) this.loading = this.load();
      const pending = this.loading;
      await pending;
      if (this.disposed) return;
      // the visitor may have turned the layer off while the asset was in flight
      if (!layer('crime-heatmap').on || this.unavailable || !this.data) {
        this.group.visible = false;
        this.onChange();
        return;
      }
    }
    if (this.disposed) return;
    try {
      this.ensureMesh();
      if (this.mesh) {
        if (this.dirty) this.updateTexture();
        this.mesh.visible = true;
      }
      this.group.visible = true;
      if (this.highlightIdx != null) this.buildRing(this.highlightIdx);
    } catch {
      this.failSilently();
    }
    this.onChange();
  }

  private failSilently() {
    this.data = null;
    this.unavailable = true;
    layer('crime-heatmap').on = false;
    saveLayers();
    this.group.visible = false;
    if (this.mesh) this.mesh.visible = false;
    this.highlightIdx = null;
    this.hideRing();
  }

  private async load(): Promise<void> {
    const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
    this.abort = ac;
    try {
      const init: RequestInit = { priority: 'low' } as RequestInit;
      if (ac) init.signal = ac.signal;
      const r = await fetch('/city/crime/data.json', init);
      if (this.disposed) return;
      if (!r.ok) throw new Error(String(r.status));
      const d = await r.json();
      if (this.disposed) return;
      if (!validCrimeData(d)) throw new Error('invalid crime data');
      this.data = d;
    } catch {
      if (this.disposed) return;
      // missing or another city's asset: silently turn the layer off
      this.failSilently();
    } finally {
      if (this.abort === ac) this.abort = null;
      this.loading = null;
    }
  }

  private ensureMesh() {
    if (this.mesh || !this.data) return;
    const [minX, minZ, maxX, maxZ] = this.data.bounds;
    const P: number[] = [],
      UV: number[] = [],
      I: number[] = [];
    for (let j = 0; j <= GRID; j++)
      for (let i = 0; i <= GRID; i++) {
        const x = minX + ((maxX - minX) * i) / GRID,
          z = minZ + ((maxZ - minZ) * j) / GRID;
        P.push(x, this.height(x, z) + LIFT, z);
        const [u, v] = worldToUv(this.data.bounds, x, z);
        UV.push(u, v);
      }
    for (let j = 0; j < GRID; j++)
      for (let i = 0; i < GRID; i++) {
        const a = j * (GRID + 1) + i,
          b = a + 1,
          c = a + GRID + 1,
          d = c + 1;
        I.push(a, c, b, b, c, d);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
    g.setIndex(I);

    this.rgba = new Uint8Array(HEATMAP_SIZE * HEATMAP_SIZE * 4);
    this.tex = new THREE.DataTexture(this.rgba, HEATMAP_SIZE, HEATMAP_SIZE, THREE.RGBAFormat);
    this.tex.flipY = false;
    this.tex.magFilter = THREE.LinearFilter;
    this.tex.minFilter = THREE.LinearFilter;
    this.tex.wrapS = this.tex.wrapT = THREE.ClampToEdgeWrapping;
    this.tex.colorSpace = THREE.NoColorSpace;
    this.tex.needsUpdate = true;

    const mat = new THREE.ShaderMaterial({
      uniforms: { ...ENV_U, uMap: { value: this.tex }, uAlpha: { value: 1 } },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -0.5,
      polygonOffsetUnits: -2,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.renderOrder = 3;
    this.mesh.frustumCulled = false;
    this.group.add(this.mesh);
    this.dirty = true;
  }

  /** Rasterize into the existing RGBA array and re-upload the same DataTexture in place. */
  private updateTexture() {
    if (!this.data || !this.rgba || !this.tex) return;
    rasterizeHeatmap(this.data, this.mask, this.metric, this.rgba);
    this.tex.needsUpdate = true;
    this.dirty = false;
  }

  private refresh() {
    this.dirty = true;
    if (this.disposed) return;
    if (this.shown) {
      try {
        if (this.mesh && this.tex) this.updateTexture();
        if (this.highlightIdx != null) this.buildRing(this.highlightIdx);
      } catch {
        this.failSilently();
      }
    }
    this.onChange();
  }

  setMetric(metric: CrimeMetric) {
    if (this.metric === metric) return;
    this.metric = metric;
    write('metric', metric);
    this.refresh();
  }

  setMask(mask: boolean[]) {
    this.mask = mask.slice(0, 12).map(Boolean);
    while (this.mask.length < 12) this.mask.push(false);
    write('mask', this.mask);
    this.refresh();
  }

  setPreset(id: CrimePresetName) {
    this.setMask(presetMask(id));
  }

  toggleClass(i: number) {
    const m = this.mask.slice();
    m[i] = !m[i];
    this.setMask(m);
  }

  /** Nearest cell to a terrain point (world metres), or null when beyond 1.5 × cellRadiusM. */
  pick(x: number, z: number): CrimePick | null {
    if (!this.shown || !this.data) return null;
    return pickNearestCell(this.data, x, z);
  }

  highlight(idx: number | null) {
    this.highlightIdx = idx;
    if (idx == null || !this.shown || !this.data || !this.data.cells[idx]) {
      this.hideRing();
      return;
    }
    this.buildRing(idx);
  }

  private hideRing() {
    if (this.ring) this.ring.visible = false;
  }

  private buildRing(idx: number) {
    const d = this.data;
    if (!d) return;
    const c = d.cells[idx];
    if (!c) {
      this.hideRing();
      return;
    }
    const radius = Math.min(d.cellRadiusM * 0.75, 260);
    const P: number[] = [];
    for (let i = 0; i < RING_SEG; i++) {
      const a = (i / RING_SEG) * Math.PI * 2,
        x = c[0] + Math.cos(a) * radius,
        z = c[1] + Math.sin(a) * radius;
      P.push(x, this.height(x, z) + 1.4, z);
    }
    if (!this.ring) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
      const m = new THREE.LineBasicMaterial({ color: 0xfff2d6, transparent: true, opacity: 0.85, depthWrite: false });
      this.ring = new THREE.LineLoop(g, m);
      this.ring.renderOrder = 44;
      this.ring.frustumCulled = false;
      this.scene.add(this.ring);
    } else {
      this.ring.geometry.dispose();
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
      this.ring.geometry = g;
    }
    this.ring.visible = true;
  }

  /** Release every GPU resource owned by the layer. */
  dispose() {
    this.disposed = true;
    try {
      this.abort?.abort();
    } catch {
      /* ignore */
    }
    this.abort = null;
    this.data = null;
    this.highlightIdx = null;
    if (this.ring) {
      this.scene.remove(this.ring);
      this.ring.geometry.dispose();
      (this.ring.material as THREE.Material).dispose();
      this.ring = null;
    }
    if (this.mesh) {
      this.group.remove(this.mesh);
      this.mesh.geometry.dispose();
      (this.mesh.material as THREE.Material).dispose();
      this.mesh = null;
    }
    if (this.tex) {
      this.tex.dispose();
      this.tex = null;
    }
    this.rgba = null;
    this.group.visible = false;
    this.scene.remove(this.group);
  }
}
