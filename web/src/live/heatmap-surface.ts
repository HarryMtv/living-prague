import * as THREE from 'three';
import { U } from '../engine/env.ts';
import { HEATMAP_SIZE, type Bounds } from './heatmap-common.ts';

const RING_SEG = 48;
const RING_LIFT = 1.4;

/**
 * Shared ground-shader heatmap surface: one lazily allocated 512×512 DataTexture bound into the shared
 * ground uniforms (`U.uHmTex`, `U.uHmBounds`, `U.uHmAlpha`) and one reusable 48-segment terrain-following
 * selection ring. Because the heatmap is sampled directly inside `ground.ts` on the exact terrain triangles,
 * it follows every hill, cliff and retaining wall with zero poke-through or z-fighting.
 */
export class HeatmapSurface {
  private tex: THREE.DataTexture | null = null;
  private rgba: Uint8Array | null = null;
  private ring: THREE.LineLoop | null = null;
  private bounds: Bounds | null = null;
  private disposed = false;

  constructor(
    private scene: THREE.Scene,
    private height: (x: number, z: number) => number,
  ) {}

  /** True once the reusable 512×512 heatmap texture has been allocated. */
  get allocated(): boolean {
    return !!this.tex;
  }

  /**
   * Ensure the shared DataTexture exists and bind `bounds` into `U.uHmBounds` (`minX, minZ, 1/spanX, 1/spanZ`).
   * Texture contents are uploaded separately via `upload()`.
   */
  setBounds(bounds: Bounds): void {
    if (this.disposed) return;
    const spanX = bounds[2] - bounds[0],
      spanZ = bounds[3] - bounds[1];
    if (!(spanX > 0) || !(spanZ > 0)) return;
    this.ensureTexture();
    const b = this.bounds;
    if (!b || b[0] !== bounds[0] || b[1] !== bounds[1] || b[2] !== bounds[2] || b[3] !== bounds[3]) {
      this.bounds = [bounds[0], bounds[1], bounds[2], bounds[3]];
    }
    U.uHmBounds.value.set(bounds[0], bounds[1], 1 / spanX, 1 / spanZ);
    U.uHmTex.value = this.tex;
  }

  private ensureTexture() {
    if (this.tex) return;
    this.rgba = new Uint8Array(HEATMAP_SIZE * HEATMAP_SIZE * 4);
    this.tex = new THREE.DataTexture(this.rgba, HEATMAP_SIZE, HEATMAP_SIZE, THREE.RGBAFormat);
    this.tex.flipY = false;
    this.tex.magFilter = THREE.LinearFilter;
    this.tex.minFilter = THREE.LinearFilter;
    this.tex.wrapS = this.tex.wrapT = THREE.ClampToEdgeWrapping;
    this.tex.colorSpace = THREE.NoColorSpace;
    this.tex.needsUpdate = true;
    U.uHmTex.value = this.tex;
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
    if (on && this.tex) {
      U.uHmTex.value = this.tex;
      U.uHmAlpha.value = 1;
    } else {
      U.uHmAlpha.value = 0;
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

  /** Release every GPU resource owned by the surface and clear shared ground uniforms. */
  dispose(): void {
    this.disposed = true;
    U.uHmAlpha.value = 0;
    if (U.uHmTex.value === this.tex) U.uHmTex.value = null;
    if (this.ring) {
      this.scene.remove(this.ring);
      this.ring.geometry.dispose();
      (this.ring.material as THREE.Material).dispose();
      this.ring = null;
    }
    if (this.tex) {
      this.tex.dispose();
      this.tex = null;
    }
    this.rgba = null;
    this.bounds = null;
  }
}
