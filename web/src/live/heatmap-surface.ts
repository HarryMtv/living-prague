import * as THREE from 'three';
import { COMMON_FRAG, U as ENV_U } from '../engine/env.ts';
import { HEATMAP_SIZE, worldToUv, type Bounds } from './heatmap-common.ts';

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
const RING_LIFT = 1.4;

/**
 * Shared terrain-draped 3D heatmap surface: one lazily allocated mesh, one reusable 512×512 DataTexture and
 * one reusable 48-segment terrain-following selection ring, reused across every heatmap layer. Nothing GPU-side
 * is allocated until the first layer enables and calls setBounds().
 */
export class HeatmapSurface {
  private group = new THREE.Group();
  private mesh: THREE.Mesh | null = null;
  private geometry: THREE.BufferGeometry | null = null;
  private tex: THREE.DataTexture | null = null;
  private rgba: Uint8Array | null = null;
  private ring: THREE.LineLoop | null = null;
  private bounds: Bounds | null = null;
  private disposed = false;

  constructor(
    private scene: THREE.Scene,
    private height: (x: number, z: number) => number,
  ) {
    this.group.visible = false;
    scene.add(this.group);
  }

  /** True once the mesh and texture have been allocated. */
  get allocated(): boolean {
    return !!this.mesh;
  }

  /**
   * Ensure the mesh exists and is draped over `bounds`. Rebuilds vertex positions/heights and UVs whenever
   * the bounds differ across heatmap layers; texture contents are uploaded separately via upload().
   */
  setBounds(bounds: Bounds): void {
    if (this.disposed) return;
    const b = this.bounds;
    if (b && b[0] === bounds[0] && b[1] === bounds[1] && b[2] === bounds[2] && b[3] === bounds[3] && this.mesh) return;
    this.bounds = [bounds[0], bounds[1], bounds[2], bounds[3]];
    this.ensureMesh();
    this.rebuildGeometry(bounds);
  }

  private ensureMesh() {
    if (this.mesh) return;
    const P = new Float32Array((GRID + 1) * (GRID + 1) * 3);
    const UV = new Float32Array((GRID + 1) * (GRID + 1) * 2);
    const I: number[] = [];
    for (let j = 0; j < GRID; j++)
      for (let i = 0; i < GRID; i++) {
        const a = j * (GRID + 1) + i,
          b = a + 1,
          c = a + GRID + 1,
          d = c + 1;
        I.push(a, c, b, b, c, d);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(P, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(UV, 2));
    g.setIndex(I);
    this.geometry = g;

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
  }

  private rebuildGeometry(bounds: Bounds) {
    const g = this.geometry;
    if (!g) return;
    const [minX, minZ, maxX, maxZ] = bounds;
    const spanX = maxX - minX,
      spanZ = maxZ - minZ;
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    const uv = g.getAttribute('uv') as THREE.BufferAttribute;
    const P = pos.array as Float32Array;
    const UV = uv.array as Float32Array;
    let k = 0;
    let u = 0;
    for (let j = 0; j <= GRID; j++) {
      const z = minZ + (spanZ * j) / GRID;
      for (let i = 0; i <= GRID; i++) {
        const x = minX + (spanX * i) / GRID;
        P[k++] = x;
        P[k++] = this.height(x, z) + LIFT;
        P[k++] = z;
        const [tu, tv] = worldToUv(bounds, x, z);
        UV[u++] = tu;
        UV[u++] = tv;
      }
    }
    pos.needsUpdate = true;
    uv.needsUpdate = true;
  }

  /** Rasterize a 512×512 RGBA texture into the reusable buffer and flag it for upload. */
  upload(draw: (out: Uint8Array) => void): boolean {
    if (this.disposed || !this.rgba || !this.tex) return false;
    draw(this.rgba);
    this.tex.needsUpdate = true;
    return true;
  }

  show(on: boolean): void {
    if (this.disposed) return;
    if (on && this.mesh) this.group.visible = true;
    else {
      this.group.visible = false;
      if (!on) this.clearHighlight();
    }
  }

  /** Place the 48-segment terrain-following selection ring (renderOrder 44) and show it. */
  highlightCircle(x: number, z: number, radiusM: number): void {
    if (this.disposed) return;
    const radius = Math.max(1, radiusM);
    if (!this.ring) {
      const g = new THREE.BufferGeometry();
      const attr = new THREE.BufferAttribute(new Float32Array(RING_SEG * 3), 3);
      attr.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute('position', attr);
      const m = new THREE.LineBasicMaterial({ color: 0xfff2d6, transparent: true, opacity: 0.85, depthWrite: false });
      this.ring = new THREE.LineLoop(g, m);
      this.ring.renderOrder = 44;
      this.ring.frustumCulled = false;
      this.scene.add(this.ring);
    }
    const attr = this.ring.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < RING_SEG; i++) {
      const a = (i / RING_SEG) * Math.PI * 2;
      const px = x + Math.cos(a) * radius,
        pz = z + Math.sin(a) * radius;
      attr.setXYZ(i, px, this.height(px, pz) + RING_LIFT, pz);
    }
    attr.needsUpdate = true;
    this.ring.visible = true;
  }

  clearHighlight(): void {
    if (this.ring) this.ring.visible = false;
  }

  /** Release every GPU resource owned by the surface. */
  dispose(): void {
    this.disposed = true;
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
    this.geometry = null;
    this.rgba = null;
    this.bounds = null;
    this.group.visible = false;
    this.scene.remove(this.group);
  }
}
