import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { COMMON_FRAG, COMMON_VERT, U } from './env.ts';
import { toX, toZ } from '../../../shared/geo.ts';

/**
 * Manifest entry for a custom 3D `.glb` landmark model with its own textures.
 * Placed in `web/public/city/landmarks/manifest.json`.
 */
export interface LandmarkSpec {
  id: string;
  name: string;
  /** Filename relative to `/city/landmarks/` (e.g. `"old-town-bridge-tower.glb"`). */
  file: string;
  /** WGS84 coordinates (projected via `shared/geo.ts`). */
  lat?: number;
  lon?: number;
  /** Optional exact engine world coordinates in metres (override lat/lon when present). */
  x?: number;
  z?: number;
  /** Optional absolute elevation in metres; defaults to `city.height(x, z) + yOffset`. */
  y?: number;
  /** Vertical offset from terrain elevation in metres (default `0`). */
  yOffset?: number;
  /** Rotation around vertical Y axis in degrees (default `0`). */
  rotY?: number;
  /** Uniform scale multiplier (default `1`). */
  scale?: number;
  /** Maximum distance in metres at which the model streams in and renders (default `2800`). */
  maxDist?: number;
  /** Optional regex strings matching `head.names` in `b` tiles to cut out the baked OSM box. */
  hideNames?: string[];
  /** Optional `[halfW, halfD, maxH]` box in metres around `(x, z)` to cut out in `b` and `m` tiles. */
  hideBox?: [number, number, number];
  /** Optional content hash written by `syncLandmarks()` for automatic immutable cache busting on GLB updates. */
  v?: string;
}

interface LandmarkItem {
  spec: LandmarkSpec;
  x: number;
  z: number;
  maxDist: number;
  hideRx: RegExp[];
  state: 0 | 1 | 2 | 3; // 0=idle 1=loading 2=ready 3=failed
  lastUsed: number;
  root?: THREE.Object3D;
  meshes: THREE.Mesh[];
  sphere: THREE.Sphere;
}

/** Depth-only shadow material for standard `position`-based GLB meshes. */
export const glbDepthMaterial = new THREE.ShaderMaterial({
  vertexShader: /* glsl */ `
    void main() {
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: 'void main() {}',
  side: THREE.DoubleSide,
  colorWrite: false,
  polygonOffset: true,
  polygonOffsetFactor: 1.6,
  polygonOffsetUnits: 2,
});

const GLB_VERT =
  COMMON_VERT +
  /* glsl */ `
varying vec3 vW;
varying vec3 vN;
#if defined(USE_MAP) || defined(USE_EMISSIVE_MAP) || defined(USE_NORMAL_MAP)
varying vec2 vUv;
#endif
#ifdef USE_VCOLOR
varying vec3 vCol;
#endif
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
#if defined(USE_MAP) || defined(USE_EMISSIVE_MAP) || defined(USE_NORMAL_MAP)
  vUv = uv;
#endif
#ifdef USE_VCOLOR
  vCol = color.rgb;
#endif
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const GLB_FRAG =
  COMMON_FRAG +
  /* glsl */ `
varying vec3 vW;
varying vec3 vN;
#if defined(USE_MAP) || defined(USE_EMISSIVE_MAP) || defined(USE_NORMAL_MAP)
varying vec2 vUv;
#endif
#ifdef USE_VCOLOR
varying vec3 vCol;
#endif
uniform vec3 uColor;
uniform vec3 uEmissive;
uniform float uRoughness;
uniform float uMetalness;
uniform float uAlphaTest;
#ifdef USE_MAP
uniform sampler2D uMap;
#endif
#ifdef USE_EMISSIVE_MAP
uniform sampler2D uEmissiveMap;
#endif
#ifdef USE_NORMAL_MAP
uniform sampler2D uNormalMap;
uniform float uNormalScale;
#endif

void main() {
  REFLCLIP
  vec3 alb = uColor;
  float alpha = 1.0;
#ifdef USE_MAP
  vec4 tex = texture2D(uMap, vUv);
  alb *= tex.rgb;
  alpha = tex.a;
#endif
  if (uAlphaTest > 0.0 && alpha < uAlphaTest) discard;
#ifdef USE_VCOLOR
  alb *= vCol;
#endif

  vec3 N = normalize(vN);
  vec3 V = normalize(cameraPosition - vW);
  if (!gl_FrontFacing) N = -N;

#ifdef USE_NORMAL_MAP
  vec3 dp1 = dFdx(vW);
  vec3 dp2 = dFdy(vW);
  vec2 duv1 = dFdx(vUv);
  vec2 duv2 = dFdy(vUv);
  vec3 dp2perp = cross(dp2, N);
  vec3 dp1perp = cross(N, dp1);
  vec3 T = dp2perp * duv1.x + dp1perp * duv2.x;
  vec3 B = dp2perp * duv1.y + dp1perp * duv2.y;
  float invmax = inversesqrt(max(dot(T, T), dot(B, B)) + 1e-8);
  mat3 TBN = mat3(T * invmax, B * invmax, N);
  vec3 nm = texture2D(uNormalMap, vUv).xyz * 2.0 - 1.0;
  nm.xy *= uNormalScale;
  N = normalize(TBN * nm);
#endif

  // Subtle snow dusting on upward-facing roofs/ledges in winter
  float snowAmt = uSnow * smoothstep(0.55, 0.92, N.y) * 0.85;
  alb = mix(alb, vec3(0.86, 0.89, 0.93), snowAmt);
  float rough = mix(uRoughness, 0.85, snowAmt);

  // World lighting (sun + shadow map + cloud shadow + hemisphere + moon)
  float ao = mix(0.76, 1.0, smoothstep(0.0, 14.0, max(0.0, vW.y - 180.0)));
  vec3 col = lit(alb * (1.0 - uMetalness * 0.55), N, vW, ao);

  // Specular / metallic environment reflection (gilded spires, copper domes, glass)
  float ndv = max(dot(N, V), 0.0);
  float fres = pow(1.0 - ndv, 4.0);
  vec3 R = reflect(-V, N);
  vec3 envCol = sky(R);
  float specStr = mix(0.04 + fres * 0.35, 0.95, uMetalness) * (1.0 - rough * 0.82);
  vec3 specTint = mix(vec3(1.0), alb, uMetalness);
  col += envCol * specTint * specStr * (0.28 + 0.72 * (1.0 - uNight * 0.7));

  // Sun specular highlight
  vec3 H = normalize(uSunDir + V);
  float shininess = mix(96.0, 10.0, rough);
  float sunSpec = pow(max(dot(N, H), 0.0), shininess) * (1.0 - rough * 0.75) * (0.15 + uMetalness * 0.85);
  col += uSunCol * specTint * sunSpec * shadowAt(vW, N);

  // Nighttime emissive windows & lamps only (walls/roofs use the same scene lighting as regular buildings)
  vec3 emit = uEmissive;
#ifdef USE_EMISSIVE_MAP
  emit *= texture2D(uEmissiveMap, vUv).rgb;
#endif
  col += emit * mix(0.08, 1.45, uLamps);
  if (uXray > 0.01) { col = mix(col, col * 0.28 + vec3(0.012, 0.018, 0.026), uXray); }

  col = fog(col, vW, cameraPosition);
  gl_FragColor = vec4(col, 1.0);
}`;

/** Converts a standard GLTF material into a custom ShaderMaterial matched to the engine's lighting & shadows. */
function wrapGlbMaterial(src: THREE.Material, hasVertexColor: boolean): THREE.ShaderMaterial {
  const m = src as THREE.MeshStandardMaterial;
  const defines: Record<string, string> = {};
  const emitCol = m.emissive ? m.emissive.clone().multiplyScalar(m.emissiveIntensity ?? 1) : new THREE.Color(0, 0, 0);
  // Subtle nighttime glow for untextured window/glass/lamp materials (e.g. Open Landmarks GLBs)
  if (!m.emissiveMap && emitCol.r + emitCol.g + emitCol.b < 0.01) {
    if (/lamp/i.test(m.name)) emitCol.setRGB(1.1, 0.88, 0.52);
    else if (/window|glass/i.test(m.name)) emitCol.setRGB(0.38, 0.3, 0.19);
  }
  // glTF baseColorFactor is linear; engine shaders (buildings.ts) operate in sRGB-like albedo space
  const baseCol = m.color ? m.color.clone() : new THREE.Color(1, 1, 1);
  if (!m.map) baseCol.convertLinearToSRGB();
  const uniforms: Record<string, THREE.IUniform> = {
    ...U,
    uColor: { value: baseCol },
    uEmissive: { value: emitCol },
    uRoughness: { value: typeof m.roughness === 'number' ? m.roughness : 0.78 },
    uMetalness: { value: typeof m.metalness === 'number' ? m.metalness : 0.0 },
    uAlphaTest: { value: m.alphaTest ?? 0 },
  };
  if (m.map) {
    defines.USE_MAP = '1';
    m.map.anisotropy = 8;
    uniforms.uMap = { value: m.map };
  }
  if (m.emissiveMap) {
    defines.USE_EMISSIVE_MAP = '1';
    m.emissiveMap.anisotropy = 4;
    uniforms.uEmissiveMap = { value: m.emissiveMap };
  }
  if (m.normalMap) {
    defines.USE_NORMAL_MAP = '1';
    uniforms.uNormalMap = { value: m.normalMap };
    uniforms.uNormalScale = { value: m.normalScale ? m.normalScale.x : 1.0 };
  }
  if (hasVertexColor && m.vertexColors) {
    defines.USE_VCOLOR = '1';
  }
  return new THREE.ShaderMaterial({
    defines,
    uniforms,
    vertexShader: GLB_VERT,
    fragmentShader: GLB_FRAG,
    side: m.side ?? THREE.FrontSide,
    extensions: { derivatives: true } as any,
  });
}

/**
 * Streams custom `.glb` landmark models with textures from `/city/landmarks/manifest.json`
 * and cuts out their underlying baked OSM footprints from `b` and `m` tiles.
 */
export class Landmarks {
  group = new THREE.Group();
  private items: LandmarkItem[] = [];
  private loader = new GLTFLoader();
  private inflight = 0;
  private heightFn: (x: number, z: number) => number;
  private version = '';
  private frame = 0;
  /** Called whenever a GLB landmark finishes loading or is evicted so shadow maps refresh. */
  onChange?: () => void;

  constructor(heightFn: (x: number, z: number) => number) {
    this.heightFn = heightFn;
  }

  /** Fetch `/city/landmarks/manifest.json` if present (no-op for cities without custom GLBs). */
  async init(version: string): Promise<void> {
    this.version = version;
    try {
      const res = await fetch('/city/landmarks/manifest.json', { cache: 'no-cache' });
      if (!res.ok) return;
      const data = await res.json();
      const list: LandmarkSpec[] = Array.isArray(data) ? data : (data?.landmarks ?? []);
      this.items = list
        .filter(
          (s) => s && s.file && (typeof s.x === 'number' || (typeof s.lat === 'number' && typeof s.lon === 'number')),
        )
        .map((spec) => {
          const x = typeof spec.x === 'number' ? spec.x : toX(spec.lon!);
          const z = typeof spec.z === 'number' ? spec.z : toZ(spec.lat!);
          const hideRx = (spec.hideNames ?? []).map((p) => new RegExp(p, 'i'));
          return {
            spec,
            x,
            z,
            maxDist: spec.maxDist ?? 2800,
            hideRx,
            state: 0,
            lastUsed: 0,
            meshes: [],
            sphere: new THREE.Sphere(new THREE.Vector3(x, 220, z), 90),
          };
        });
    } catch {
      /* optional manifest — ignore when absent */
    }
  }

  get count(): number {
    return this.items.length;
  }

  /**
   * Cuts out baked OSM triangles belonging to any registered GLB landmark in a `b` or `m` tile
   * by degenerating their triangle indices to `(0, 0, 0)` before GPU upload.
   */
  cutoutTile(
    cx: number,
    cz: number,
    p: Int16Array,
    idx: Uint16Array | Uint32Array,
    info?: Int16Array,
    names?: string[],
  ): number {
    if (!this.items.length) return 0;
    // Collect cutout regions: axis-aligned boxes from `head.names` + rotated boxes from `hideBox`
    const aabbs: [number, number, number, number, number, number][] = [];
    const obbs: [number, number, number, number, number, number, number][] = []; // [cx, cz, cos, sin, hw, hd, maxY]
    for (const item of this.items) {
      const reach = item.spec.hideBox ? Math.max(item.spec.hideBox[0], item.spec.hideBox[1]) + 550 : 650;
      if (Math.abs(item.x - cx) > reach || Math.abs(item.z - cz) > reach) continue;
      let matchedNamed = false;
      if (info && names?.length && item.hideRx.length) {
        for (let k = 0; k < info.length; k += 7) {
          const nm = names[info[k + 6]];
          if (!nm || !item.hideRx.some((rx) => rx.test(nm))) continue;
          const x0 = cx + info[k] * 0.25 - 0.5,
            x1 = cx + info[k + 2] * 0.25 + 0.5;
          const za = cz - info[k + 1] * 0.25,
            zb = cz - info[k + 3] * 0.25;
          const z0 = Math.min(za, zb) - 0.5,
            z1 = Math.max(za, zb) + 0.5;
          const y0 = info[k + 4] * 0.25 - 4,
            y1 = info[k + 5] * 0.25 + 6;
          const rxReach = item.spec.hideBox ? Math.max(40, item.spec.hideBox[0] + 25, item.spec.hideBox[1] + 25) : 40;
          // Ensure this named box is actually near the landmark's coordinates
          if (item.x >= x0 - rxReach && item.x <= x1 + rxReach && item.z >= z0 - rxReach && item.z <= z1 + rxReach) {
            aabbs.push([x0, x1, z0, z1, y0, y1]);
            matchedNamed = true;
          }
        }
      }
      if (!matchedNamed && item.spec.hideBox) {
        const [hw, hd, maxH] = item.spec.hideBox;
        const rad = ((item.spec.rotY ?? 0) * Math.PI) / 180;
        obbs.push([item.x, item.z, Math.cos(rad), Math.sin(rad), hw, hd, maxH + 400]);
      }
    }
    if (!aabbs.length && !obbs.length) return 0;

    let cut = 0;
    for (let k = 0; k < idx.length; k += 3) {
      const o0 = idx[k] * 4,
        o1 = idx[k + 1] * 4,
        o2 = idx[k + 2] * 4;
      const mx = cx + (p[o0] + p[o1] + p[o2]) / 48;
      const my = (p[o0 + 1] + p[o1 + 1] + p[o2 + 1]) / 48;
      const mz = cz + (p[o0 + 2] + p[o1 + 2] + p[o2 + 2]) / 48;
      let hit = false;
      for (let b = 0; b < aabbs.length; b++) {
        const bx = aabbs[b];
        if (mx >= bx[0] && mx <= bx[1] && mz >= bx[2] && mz <= bx[3] && my >= bx[4] && my <= bx[5]) {
          hit = true;
          break;
        }
      }
      if (!hit) {
        for (let b = 0; b < obbs.length; b++) {
          const o = obbs[b];
          if (my > o[6]) continue;
          const dx = mx - o[0],
            dz = mz - o[1];
          const lx = dx * o[2] - dz * o[3];
          const lz = dx * o[3] + dz * o[2];
          if (Math.abs(lx) <= o[4] && Math.abs(lz) <= o[5]) {
            hit = true;
            break;
          }
        }
      }
      if (hit) {
        idx[k] = 0;
        idx[k + 1] = 0;
        idx[k + 2] = 0;
        cut++;
      }
    }
    return cut;
  }

  private evict(item: LandmarkItem) {
    if (!item.root) return;
    this.group.remove(item.root);
    for (const mesh of item.meshes) {
      mesh.geometry?.dispose?.();
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        const sm = m as THREE.ShaderMaterial;
        if (sm?.uniforms) {
          sm.uniforms.uMap?.value?.dispose?.();
          sm.uniforms.uEmissiveMap?.value?.dispose?.();
          sm.uniforms.uNormalMap?.value?.dispose?.();
        }
        m?.dispose?.();
      }
    }
    item.root = undefined;
    item.meshes = [];
    item.state = 0;
    this.onChange?.();
  }

  private load(item: LandmarkItem) {
    item.state = 1;
    item.lastUsed = this.frame;
    this.inflight++;
    const q = item.spec.v || this.version;
    const url = `/city/landmarks/${encodeURIComponent(item.spec.file)}${q ? `?v=${encodeURIComponent(q)}` : ''}`;
    this.loader
      .loadAsync(url)
      .then((gltf) => {
        const root = gltf.scene;
        const y =
          typeof item.spec.y === 'number' ? item.spec.y : this.heightFn(item.x, item.z) + (item.spec.yOffset ?? 0);
        root.position.set(item.x, y, item.z);
        if (item.spec.rotY) root.rotation.y = (item.spec.rotY * Math.PI) / 180;
        if (item.spec.scale && item.spec.scale !== 1) root.scale.setScalar(item.spec.scale);

        const meshes: THREE.Mesh[] = [];
        root.traverse((obj) => {
          if (!(obj as THREE.Mesh).isMesh) return;
          const mesh = obj as THREE.Mesh;
          if (mesh.geometry && !mesh.geometry.attributes.normal) mesh.geometry.computeVertexNormals();
          const hasVCol = !!mesh.geometry?.attributes?.color;
          if (Array.isArray(mesh.material)) {
            mesh.material = mesh.material.map((m) => wrapGlbMaterial(m, hasVCol));
          } else if (mesh.material) {
            mesh.material = wrapGlbMaterial(mesh.material, hasVCol);
          }
          mesh.renderOrder = 7;
          mesh.userData.cast = true;
          mesh.userData.depth = glbDepthMaterial;
          meshes.push(mesh);
        });

        root.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(root);
        box.getBoundingSphere(item.sphere);

        item.root = root;
        item.meshes = meshes;
        item.state = 2;
        item.lastUsed = this.frame;
        this.group.add(root);
        this.onChange?.();
      })
      .catch((err) => {
        console.warn(`landmark ${item.spec.id} failed:`, err);
        item.state = 3;
      })
      .finally(() => {
        this.inflight--;
      });
  }

  /** Stream in nearby GLB landmarks, evict distant ones to keep VRAM bounded, and register shadow casters. */
  update(cam: THREE.PerspectiveCamera, frustum: THREE.Frustum, casters: THREE.Object3D[]) {
    if (!this.items.length) return;
    this.frame++;
    const cp = cam.position;
    for (const item of this.items) {
      const d = Math.hypot(cp.x - item.x, cp.z - item.z);
      if (item.state === 0 && d < item.maxDist && this.inflight < 2) {
        this.load(item);
      } else if (item.state === 2 && item.root) {
        const vis = d < item.maxDist && frustum.intersectsSphere(item.sphere);
        item.root.visible = vis;
        if (vis) {
          item.lastUsed = this.frame;
          for (const m of item.meshes) casters.push(m);
        } else if (d > item.maxDist * 1.45 && this.frame - item.lastUsed > 900) {
          this.evict(item);
        }
      }
    }
  }
}
