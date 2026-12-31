import * as THREE from 'three';
import type { Engine } from '../engine/engine.ts';
import { U } from '../engine/env.ts';
import { Batch, MODELS } from './models.ts';

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const PALETTE: [number, number, number][] = [
  [0.84, 0.83, 0.81],
  [0.13, 0.14, 0.16],
  [0.45, 0.47, 0.5],
  [0.58, 0.62, 0.65],
  [0.46, 0.09, 0.08],
  [0.11, 0.2, 0.38],
  [0.74, 0.72, 0.68],
  [0.22, 0.24, 0.27],
];

interface Edge {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  dx: number;
  dy: number;
  dz: number;
  len: number;
  yaw: number;
  pitch: number;
  mat: number;
  speed: number;
  next: number[];
}

interface Agent {
  edge: number;
  s: number;
  spdMul: number;
  yaw: number;
  pitch: number;
  /** decaying lateral/positional blend offset so small seam shifts glide instead of snapping */
  ox: number;
  oy: number;
  oz: number;
  big: boolean;
  col: [number, number, number];
  seed: number;
  fade: number;
}

const R_IN = 320,
  R_OUT = 420,
  MAX_AGENTS = 260;

/**
 * Persistent agent-based 3D street traffic near the camera.
 * Stitches nearby road segments across OSM splits & tile boundaries into a directed
 * lane graph so 3D cars drive continuously through seams and intersections without popping.
 */
export class Traffic3D {
  group = new THREE.Group();
  private cars: Batch;
  private trucks: Batch;
  private edges: Edge[] = [];
  private agents: Agent[] = [];
  private graphTiles: Float32Array[] = [];
  private graphFx = 1e9;
  private graphFz = 1e9;
  private M = new THREE.Matrix4();
  private Q = new THREE.Quaternion();
  private E = new THREE.Euler(0, 0, 0, 'YXZ');
  private V = new THREE.Vector3();
  private S = new THREE.Vector3();
  private C = new THREE.Color();
  private sph = new THREE.Sphere(new THREE.Vector3(), 4.5);

  constructor(private en: Engine) {
    this.group.matrixAutoUpdate = false;
    en.scene.add(this.group);
    const reg = (o: THREE.Object3D) => en.casters.push(o);
    this.cars = new Batch(MODELS.car.geo, false, this.group, reg, 256);
    this.trucks = new Batch(MODELS.truck.geo, false, this.group, reg, 64);
  }

  private rebuildGraph(fx: number, fz: number, tiles: Float32Array[]) {
    const edges: Edge[] = [];
    const rLim2 = (R_OUT + 140) * (R_OUT + 140);

    for (let ti = 0; ti < tiles.length; ti++) {
      const segs = tiles[ti];
      for (let i = 0; i < segs.length; i += 13) {
        const ax0 = segs[i],
          ay0 = segs[i + 1],
          az0 = segs[i + 2];
        const bx0 = segs[i + 3],
          by0 = segs[i + 4],
          bz0 = segs[i + 5];
        const mx = (ax0 + bx0) * 0.5 - fx,
          mz = (az0 + bz0) * 0.5 - fz;
        if (mx * mx + mz * mz > rLim2) continue;

        const s0 = segs[i + 6],
          s1 = segs[i + 7],
          rx = segs[i + 8],
          rz = segs[i + 9];
        const mat = segs[i + 10],
          info = segs[i + 11],
          w = segs[i + 12];
        const n = Math.max(1, info % 16);
        const one = info % 32 >= 16;
        const hw = w * 0.5;
        const lw = (hw * 2 - (mat === 32 ? 2.4 : mat === 31 ? 1.6 : 2.0)) / n;
        if (lw < 1.8) continue;

        const baseSpd = mat === 32 ? 22 : mat === 31 ? 11.5 : 8.2;
        const sgnSeg = s1 >= s0 ? 1 : -1;

        for (let ln = 0; ln < n; ln++) {
          const dir = one ? 1 : ln >= n * 0.5 ? 1 : -1;
          const forward = sgnSeg * dir > 0;
          const lat = (ln + 0.5 - n * 0.5) * lw;
          const ox = rx * lat,
            oz = rz * lat;
          const ax = (forward ? ax0 : bx0) + ox;
          const ay = forward ? ay0 : by0;
          const az = (forward ? az0 : bz0) + oz;
          const bx = (forward ? bx0 : ax0) + ox;
          const by = forward ? by0 : ay0;
          const bz = (forward ? bz0 : az0) + oz;
          const dx = bx - ax,
            dy = by - ay,
            dz = bz - az;
          const len = Math.hypot(dx, dz);
          if (len < 0.8) continue;
          edges.push({
            ax,
            ay,
            az,
            bx,
            by,
            bz,
            dx: dx / len,
            dy: dy / len,
            dz: dz / len,
            len,
            yaw: Math.atan2(-dx, -dz),
            pitch: Math.atan2(dy, len),
            mat,
            speed: baseSpd,
            next: [],
          });
        }
      }
    }

    // Spatial hash of edge start points (cell = 4 m) to stitch OSM way splits & intersections
    const CELL = 4;
    const grid = new Map<string, number[]>();
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i];
      const gx = Math.round(e.ax / CELL),
        gz = Math.round(e.az / CELL);
      const key = `${gx},${gz}`;
      let list = grid.get(key);
      if (!list) grid.set(key, (list = []));
      list.push(i);
    }

    const TIGHT_GAP2 = 1.35 * 1.35;
    const FALLBACK_GAP2 = 3.6 * 3.6;
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i];
      const gx = Math.round(e.bx / CELL),
        gz = Math.round(e.bz / CELL);
      const tight: [number, number][] = [];
      let fbIdx = -1,
        fbScore = -1e9;
      for (let ox = -1; ox <= 1; ox++) {
        for (let oz = -1; oz <= 1; oz++) {
          const list = grid.get(`${gx + ox},${gz + oz}`);
          if (!list) continue;
          for (let j = 0; j < list.length; j++) {
            const ni = list[j];
            if (ni === i) continue;
            const ne = edges[ni];
            const d2 = (ne.ax - e.bx) * (ne.ax - e.bx) + (ne.az - e.bz) * (ne.az - e.bz);
            if (d2 > FALLBACK_GAP2 || Math.abs(ne.ay - e.by) > 2.8) continue;
            const dot = e.dx * ne.dx + e.dz * ne.dz;
            if (dot < -0.2) continue; // avoid U-turns
            if (d2 <= TIGHT_GAP2) {
              tight.push([ni, dot - Math.sqrt(d2) * 0.15]);
            } else if (dot > 0.72) {
              // Fallback only for genuine lane-count transitions (aligned direction, no exact continuation)
              const sc = dot - Math.sqrt(d2) * 0.25;
              if (sc > fbScore) {
                fbScore = sc;
                fbIdx = ni;
              }
            }
          }
        }
      }
      if (tight.length) {
        if (tight.length > 1) tight.sort((a, b) => b[1] - a[1]);
        e.next = tight.slice(0, 3).map((c) => c[0]);
      } else if (fbIdx >= 0) {
        e.next = [fbIdx];
      }
    }

    const prevEdges = this.edges;
    this.edges = edges;
    this.graphFx = fx;
    this.graphFz = fz;

    // Re-anchor existing agents onto their exact matching lane edge so panning never snaps cars
    const kept: Agent[] = [];
    for (const a of this.agents) {
      const pe = prevEdges[a.edge];
      if (!pe) continue;
      const x = pe.ax + pe.dx * a.s,
        z = pe.az + pe.dz * a.s;
      if ((x - fx) * (x - fx) + (z - fz) * (z - fz) > R_OUT * R_OUT) continue;
      const gx = Math.round(x / CELL),
        gz = Math.round(z / CELL);
      let best = -1,
        bestS = 0,
        bestD2 = 1.6 * 1.6;
      for (let ox = -1; ox <= 1; ox++)
        for (let oz = -1; oz <= 1; oz++) {
          const list = grid.get(`${gx + ox},${gz + oz}`);
          if (!list) continue;
          for (let j = 0; j < list.length; j++) {
            const ei = list[j],
              ne = edges[ei];
            if (pe.dx * ne.dx + pe.dz * ne.dz < 0.75) continue;
            const t = Math.max(0, Math.min(ne.len, (x - ne.ax) * ne.dx + (z - ne.az) * ne.dz));
            const px = ne.ax + ne.dx * t - x,
              pz = ne.az + ne.dz * t - z;
            const d2 = px * px + pz * pz;
            if (d2 < bestD2) {
              bestD2 = d2;
              best = ei;
              bestS = t;
            }
          }
        }
      if (best >= 0) {
        a.edge = best;
        a.s = bestS;
        kept.push(a);
      }
    }
    this.agents = kept;
  }

  private spawnAgent(fx: number, fz: number, preferHidden: boolean): Agent | null {
    const n = this.edges.length;
    if (!n) return null;
    const rMin2 = preferHidden ? (R_IN * 0.85) ** 2 : 0;
    const rMax2 = R_OUT * R_OUT;
    const fr = this.en.frustum;
    for (let tries = 0; tries < 20; tries++) {
      const ei = Math.floor(Math.random() * n);
      const e = this.edges[ei];
      // Prefer arterials & highways slightly more than side streets
      if (e.mat === 30 && Math.random() < 0.45) continue;
      const s = Math.random() * e.len;
      const x = e.ax + e.dx * s,
        y = e.ay + e.dy * s,
        z = e.az + e.dz * s;
      const d2 = (x - fx) * (x - fx) + (z - fz) * (z - fz);
      if (d2 > rMax2) continue;
      if (preferHidden) {
        this.sph.center.set(x, y + 1, z);
        if (d2 < rMin2 && fr.intersectsSphere(this.sph)) continue;
      }
      return {
        edge: ei,
        s,
        spdMul: 0.82 + Math.random() * 0.36,
        yaw: e.yaw,
        pitch: e.pitch,
        ox: 0,
        oy: 0,
        oz: 0,
        big: Math.random() < 0.075,
        col: PALETTE[Math.floor(Math.random() * PALETTE.length)],
        seed: Math.random(),
        fade: preferHidden ? 0 : 1,
      };
    }
    return null;
  }

  update(dt: number) {
    const mpp = this.en.mpp;
    const on = U.uTrafficOn.value > 0.5 && U.uXray.value < 0.5 && this.en.shed < 2 && mpp < 0.95;
    const blend = on ? smoothstep(0.95, 0.45, mpp) * (1 - U.uXray.value * 2) : 0;
    const fx = this.en.rig.focus.x,
      fz = this.en.rig.focus.z;
    U.uCar3d.value = Math.max(0, blend);
    U.uCar3dBox.value.set(fx, fz, R_IN, R_OUT);

    if (blend <= 0.001) {
      this.cars.flush();
      this.trucks.flush();
      return;
    }

    const tiles = this.en.city.roadTiles(fx, fz, R_OUT);
    const sameTiles = tiles.length === this.graphTiles.length && tiles.every((t, idx) => t === this.graphTiles[idx]);
    const movedFar = Math.hypot(fx - this.graphFx, fz - this.graphFz) > 140;
    if (!sameTiles || movedFar) {
      this.graphTiles = tiles;
      this.rebuildGraph(fx, fz, tiles);
    }

    if (!this.edges.length) {
      this.cars.flush();
      this.trucks.flush();
      return;
    }

    const target = Math.min(MAX_AGENTS, Math.max(24, Math.round(MAX_AGENTS * Math.min(1, U.uTraffic.value * 1.25))));
    while (this.agents.length < target) {
      const a = this.spawnAgent(fx, fz, this.agents.length > 0 && this.agents.length > target - 8);
      if (!a) break;
      this.agents.push(a);
    }
    if (this.agents.length > target) this.agents.length = target;

    const fr = this.en.frustum,
      rOut2 = R_OUT * R_OUT,
      yawK = 1 - Math.exp(-dt * 10),
      offDecay = Math.exp(-dt * 7);

    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      let e = this.edges[a.edge];
      if (!e) {
        const fresh = this.spawnAgent(fx, fz, true);
        if (fresh) this.agents[i] = fresh;
        continue;
      }

      a.s += e.speed * a.spdMul * dt;
      let hops = 0;
      while (a.s >= e.len && hops++ < 6) {
        const oldEndX = e.bx,
          oldEndY = e.by,
          oldEndZ = e.bz;
        a.s -= e.len;
        if (!e.next.length) {
          // Dead end or boundary: recycle cleanly outside view
          const fresh = this.spawnAgent(fx, fz, true);
          if (fresh) {
            this.agents[i] = fresh;
            e = this.edges[fresh.edge];
          }
          break;
        }
        // Prefer straightest continuation (82%), occasionally take a branch turn at true junctions (18%)
        const pick =
          e.next.length > 1 && Math.random() < 0.18
            ? e.next[1 + Math.floor(Math.random() * (e.next.length - 1))]
            : e.next[0];
        a.edge = pick;
        e = this.edges[pick];
        // Carry any small seam offset so lane-count transitions glide smoothly instead of snapping
        a.ox += oldEndX - e.ax;
        a.oy += oldEndY - e.ay;
        a.oz += oldEndZ - e.az;
      }

      a.ox *= offDecay;
      a.oy *= offDecay;
      a.oz *= offDecay;
      const x = e.ax + e.dx * a.s + a.ox;
      const y = e.ay + e.dy * a.s + a.oy + 0.04;
      const z = e.az + e.dz * a.s + a.oz;
      const d2 = (x - fx) * (x - fx) + (z - fz) * (z - fz);
      if (d2 > rOut2) {
        const fresh = this.spawnAgent(fx, fz, true);
        if (fresh) this.agents[i] = fresh;
        continue;
      }

      // Smooth yaw & pitch across curves and junctions
      let dyaw = ((e.yaw - a.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      a.yaw += dyaw * yawK;
      a.pitch += (e.pitch - a.pitch) * yawK;
      a.fade = Math.min(1, a.fade + dt * 2.5);

      this.sph.center.set(x, y + 1, z);
      if (!fr.intersectsSphere(this.sph)) continue;

      const dist = Math.sqrt(d2);
      const lodFade = blend * a.fade * (1 - smoothstep(R_IN, R_OUT, dist));
      if (lodFade <= 0.01) continue;

      this.C.setRGB(a.col[0], a.col[1], a.col[2]);
      this.E.set(a.pitch, a.yaw, 0);
      this.Q.setFromEuler(this.E);
      this.V.set(x, y, z);
      this.S.set(1, 0.15 + 0.85 * lodFade, 1);
      this.M.compose(this.V, this.Q, this.S);
      (a.big ? this.trucks : this.cars).add(this.M, this.C, a.seed, 0);
    }

    this.cars.flush();
    this.trucks.flush();
  }
}
