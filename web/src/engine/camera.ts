import * as THREE from 'three';

export interface Pose {
  x: number;
  z: number;
  dist: number;
  az: number;
  tilt: number;
}
export type NavMode = 'orbit' | 'fly' | 'walk';
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const wrapAng = (a: number) => ((((a + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) - Math.PI;

/** Long-lens orbit camera + optional first-person Fly & Walk modes. */
export class CameraRig {
  cam = new THREE.PerspectiveCamera(20, 1, 10, 200000);
  /** az: compass bearing the camera looks toward; tilt: degrees above the horizon */
  pose: Pose = { x: 900, z: -300, dist: 6400, az: 318, tilt: 42 };
  goal: Pose = { ...this.pose };
  focus = new THREE.Vector3();
  private focusY = 10;
  follow: (() => THREE.Vector3 | null) | null = null;
  onUser: (() => void) | null = null;
  onFollowLost: (() => void) | null = null;
  onNavMode: ((m: NavMode) => void) | null = null;

  /** Free-camera mode & user-configurable settings */
  navMode: NavMode = 'orbit';
  fpsFov = 56;
  fpsSpeed = 1;
  fpsSens = 1;
  collisions = true;
  headBob = true;
  collide: ((x: number, z: number, y: number, r: number) => [number, number] | null) | null = null;
  findStreet: ((x: number, z: number) => [number, number]) | null = null;

  /** First-person state (used in 'fly' and 'walk' modes) */
  fp = { x: 0, y: 30, z: 0, yaw: 0, pitch: -0.15, vx: 0, vy: 0, vz: 0, bob: 0, grounded: true };
  private curFov = 20;
  private trans: {
    ax: number;
    ay: number;
    az: number;
    aYaw: number;
    aPitch: number;
    aFov: number;
    bx: number;
    by: number;
    bz: number;
    bYaw: number;
    bPitch: number;
    bFov: number;
    t: number;
    T: number;
    toOrbit: boolean;
  } | null = null;

  private fly: { a: Pose; b: Pose; t: number; T: number; hop: number } | null = null;
  private ptr = new Map<number, { x: number; y: number }>();
  private mode: 'pan' | 'rot' | null = null;
  private grab: THREE.Vector3 | null = null;
  private pinch = 0;
  private pinchAng = 0;
  private vel = { x: 0, z: 0 };
  private moved = 0;
  private keys = new Set<string>();
  drift = 0;
  private followBlend = 0;

  constructor(
    private el: HTMLElement,
    private groundAt: (r: THREE.Ray, o?: THREE.Vector3) => THREE.Vector3 | null,
    private h: (x: number, z: number) => number,
  ) {
    el.addEventListener('pointerdown', (e) => {
      el.setPointerCapture(e.pointerId);
      this.ptr.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.moved = 0;
      this.vel.x = this.vel.z = 0;
      if (this.navMode !== 'orbit') {
        this.mode = 'rot';
        return;
      }
      if (this.ptr.size === 1) {
        this.mode =
          e.button === 2 || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.button === 1 ? 'rot' : 'pan';
        this.grab = this.rayGround(e.clientX, e.clientY);
      } else {
        this.mode = null;
        const [a, b] = [...this.ptr.values()];
        this.pinch = Math.hypot(a.x - b.x, a.y - b.y);
        this.pinchAng = Math.atan2(b.y - a.y, b.x - a.x);
      }
    });
    el.addEventListener('pointermove', (e) => {
      if (this.navMode !== 'orbit' && document.pointerLockElement === el) {
        this.user();
        this.trans = null;
        const sens = 0.0026 * this.fpsSens;
        this.fp.yaw = wrapAng(this.fp.yaw - e.movementX * sens);
        this.fp.pitch = clamp(this.fp.pitch - e.movementY * sens, -1.48, 1.48);
        return;
      }
      const p = this.ptr.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x,
        dy = e.clientY - p.y;
      this.moved += Math.abs(dx) + Math.abs(dy);
      if (this.navMode !== 'orbit') {
        if (this.moved < 3) return;
        p.x = e.clientX;
        p.y = e.clientY;
        this.user();
        this.trans = null;
        const sens = 0.004 * this.fpsSens;
        this.fp.yaw = wrapAng(this.fp.yaw - dx * sens);
        this.fp.pitch = clamp(this.fp.pitch - dy * sens, -1.48, 1.48);
        return;
      }
      if (this.ptr.size === 2) {
        p.x = e.clientX;
        p.y = e.clientY;
        const [a, b] = [...this.ptr.values()],
          d = Math.hypot(a.x - b.x, a.y - b.y),
          ang = Math.atan2(b.y - a.y, b.x - a.x);
        this.user();
        if (this.pinch > 0) this.goal.dist = clamp(this.goal.dist * (this.pinch / Math.max(d, 1)), 220, 130000);
        let da = ang - this.pinchAng;
        if (da > Math.PI) da -= 2 * Math.PI;
        if (da < -Math.PI) da += 2 * Math.PI;
        this.goal.az -= (da * 180) / Math.PI;
        this.goal.tilt = clamp(this.goal.tilt + dy * 0.06, 12, 89);
        this.pinch = d;
        this.pinchAng = ang;
        return;
      }
      if (this.moved < 4) return;
      p.x = e.clientX;
      p.y = e.clientY;
      if (this.mode === 'rot') {
        this.user(true);
        this.goal.az -= dx * 0.28;
        this.goal.tilt = clamp(this.goal.tilt + dy * 0.2, 12, 89);
      } else if (this.mode === 'pan') {
        this.user();
        const g = this.rayGround(e.clientX, e.clientY);
        if (g && this.grab) {
          const mx = this.grab.x - g.x,
            mz = this.grab.z - g.z;
          this.goal.x += mx;
          this.goal.z += mz;
          this.pose.x += mx;
          this.pose.z += mz;
          this.vel.x = this.vel.x * 0.6 + mx * 0.4;
          this.vel.z = this.vel.z * 0.6 + mz * 0.4;
          this.place();
        } else this.grab = g;
      }
    });
    const up = (e: PointerEvent) => {
      const had = this.ptr.delete(e.pointerId);
      if (this.navMode === 'orbit' && had && this.mode === 'pan' && this.moved > 4) {
        this.goal.x += this.vel.x * 7;
        this.goal.z += this.vel.z * 7;
      }
      this.mode = null;
      if (this.navMode === 'orbit' && this.ptr.size === 1) {
        const [p] = this.ptr.values();
        this.mode = 'pan';
        this.grab = this.rayGround(p.x, p.y);
      }
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        if (this.navMode === 'fly') {
          this.user();
          this.trans = null;
          const gY = Math.max(0, this.h(this.fp.x, this.fp.z));
          const step = clamp((this.fp.y - gY) * 0.12, 2.5, 45) * Math.sign(e.deltaY);
          this.fp.y = clamp(this.fp.y + step, gY + 1.7, 3500);
          return;
        }
        if (this.navMode === 'walk') return;
        this.user(true);
        const k = Math.exp(clamp(e.deltaY * (e.deltaMode ? 18 : 1), -240, 240) * (e.ctrlKey ? 0.006 : 0.0016)),
          nd = clamp(this.goal.dist * k, 220, 130000),
          f = nd / this.goal.dist;
        if (!this.follow) {
          const g = this.rayGround(e.clientX, e.clientY);
          if (g && g.distanceTo(this.focus) < this.goal.dist * 1.5) {
            this.goal.x += (g.x - this.goal.x) * (1 - f);
            this.goal.z += (g.z - this.goal.z) * (1 - f);
          }
        }
        this.goal.dist = nd;
      },
      { passive: false },
    );
    const normKey = (e: KeyboardEvent) => {
      if (e.code === 'Space') return 'space';
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') return 'shift';
      if (/^Key[A-Z]$/.test(e.code)) return e.code[3].toLowerCase();
      return e.key === ' ' ? 'space' : e.key.toLowerCase();
    };
    addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement).closest?.('input:not([type=range]):not([type=checkbox]),textarea')) return;
      if (!e.metaKey && !e.ctrlKey) {
        const k = normKey(e);
        if (this.navMode !== 'orbit' && ['space', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k))
          e.preventDefault();
        this.keys.add(k);
      }
    });
    addEventListener('keyup', (e) => this.keys.delete(normKey(e)));
    addEventListener('blur', () => this.keys.clear());
  }

  get wasDrag() {
    return this.moved > 6;
  }
  get isTransitioning() {
    return !!this.trans;
  }
  get altitude() {
    return Math.max(0, this.cam.position.y - Math.max(0, this.h(this.cam.position.x, this.cam.position.z)));
  }

  requestLock() {
    if (this.navMode !== 'orbit' && document.pointerLockElement !== this.el) {
      void this.el.requestPointerLock?.();
    }
  }

  setNavMode(next: NavMode, at?: { x: number; z: number }) {
    if (next === this.navMode && !at) return;
    const prev = this.navMode;
    this.fly = null;
    this.follow = null;
    this.drift = 0;

    if (next === 'orbit') {
      if (document.pointerLockElement === this.el) document.exitPointerLock?.();
      const gY = Math.max(0, this.h(this.fp.x, this.fp.z));
      const az = ((((-this.fp.yaw * 180) / Math.PI) % 360) + 360) % 360;
      const dist = clamp((this.fp.y - gY) * 2.4 + 340, 380, 6000);
      const tilt = clamp(34 + (dist - 380) * 0.004, 30, 52);
      const aRad = (az * Math.PI) / 180,
        tRad = (tilt * Math.PI) / 180;
      const fx = this.fp.x + Math.sin(aRad) * 60,
        fz = this.fp.z - Math.cos(aRad) * 60;
      const fy = Math.max(0, this.h(fx, fz));
      const bx = fx - Math.sin(aRad) * Math.cos(tRad) * dist;
      const by = fy + Math.sin(tRad) * dist;
      const bz = fz + Math.cos(aRad) * Math.cos(tRad) * dist;
      this.pose = { x: fx, z: fz, dist, az, tilt };
      this.goal = { ...this.pose };
      this.focusY = fy;
      this.trans = {
        ax: this.cam.position.x,
        ay: this.cam.position.y,
        az: this.cam.position.z,
        aYaw: this.fp.yaw,
        aPitch: this.fp.pitch,
        aFov: this.curFov,
        bx,
        by,
        bz,
        bYaw: this.fp.yaw,
        bPitch: -tRad,
        bFov: 20,
        t: 0,
        T: 0.75,
        toOrbit: true,
      };
      this.navMode = 'orbit';
      this.onNavMode?.(next);
      return;
    }

    // Entering 'fly' or 'walk'
    const curPos = this.cam.position.clone();
    const curYaw = prev === 'orbit' ? wrapAng((-this.pose.az * Math.PI) / 180) : this.fp.yaw;
    const curPitch = prev === 'orbit' ? clamp((-this.pose.tilt * Math.PI) / 180, -1.48, 1.48) : this.fp.pitch;
    let tx = at ? at.x : prev === 'orbit' ? this.focus.x : this.fp.x;
    let tz = at ? at.z : prev === 'orbit' ? this.focus.z : this.fp.z;

    if (next === 'walk' && this.findStreet) {
      const [sx, sz] = this.findStreet(tx, tz);
      tx = sx;
      tz = sz;
    }
    const gY = Math.max(0, this.h(tx, tz));
    const ty =
      next === 'walk'
        ? gY + 1.7
        : prev === 'walk'
          ? Math.max(gY + 14, this.fp.y + 12)
          : Math.max(gY + 35, Math.min(curPos.y, gY + 140));
    const bPitch = next === 'walk' ? -0.04 : prev === 'walk' ? -0.15 : -0.24;

    this.fp = {
      x: tx,
      y: ty,
      z: tz,
      yaw: curYaw,
      pitch: bPitch,
      vx: 0,
      vy: 0,
      vz: 0,
      bob: 0,
      grounded: next === 'walk',
    };
    this.trans = {
      ax: curPos.x,
      ay: curPos.y,
      az: curPos.z,
      aYaw: curYaw,
      aPitch: curPitch,
      aFov: this.curFov,
      bx: tx,
      by: ty,
      bz: tz,
      bYaw: curYaw,
      bPitch,
      bFov: this.fpsFov,
      t: 0,
      T: prev === 'orbit' ? 0.9 : 0.45,
      toOrbit: false,
    };
    this.navMode = next;
    this.onNavMode?.(next);
  }

  private user(keepFollow = false) {
    this.fly = null;
    this.trans = null;
    this.drift = 0;
    if (!keepFollow && this.follow) {
      this.follow = null;
      this.onFollowLost?.();
    }
    this.onUser?.();
  }
  ray(cx: number, cy: number) {
    const r = this.el.getBoundingClientRect(),
      v = new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1),
      rc = new THREE.Raycaster();
    rc.setFromCamera(v, this.cam);
    return rc.ray;
  }
  private rayGround(cx: number, cy: number) {
    return this.groundAt(this.ray(cx, cy), new THREE.Vector3());
  }
  flyTo(p: Partial<Pose>, T?: number) {
    if (this.navMode !== 'orbit') this.setNavMode('orbit');
    this.trans = null;
    this.curFov = 20;
    this.cam.fov = 20;
    const a = { ...this.pose },
      b = { ...this.goal, ...p };
    b.az = a.az + ((((b.az - a.az) % 360) + 540) % 360) - 180;
    const d = Math.hypot(b.x - a.x, b.z - a.z),
      hop = Math.max(0, d * 1.1 - Math.max(a.dist, b.dist)) * 0.8;
    this.follow = null;
    this.fly = { a, b, t: 0, T: T ?? clamp(0.9 + Math.log10(1 + d / 400) * 0.9, 0.9, 4), hop };
    this.goal = { ...b };
  }
  startFollow(fn: () => THREE.Vector3 | null) {
    if (this.navMode !== 'orbit') this.setNavMode('orbit');
    this.trans = null;
    this.follow = fn;
    this.fly = null;
    this.followBlend = 0;
  }
  snap(p: Partial<Pose>) {
    if (this.navMode !== 'orbit') this.setNavMode('orbit');
    this.trans = null;
    this.curFov = 20;
    this.cam.fov = 20;
    Object.assign(this.pose, p);
    Object.assign(this.goal, p);
    this.fly = null;
  }

  private place() {
    const p = this.pose,
      t = (p.tilt * Math.PI) / 180,
      a = (p.az * Math.PI) / 180;
    this.focus.set(p.x, this.focusY, p.z);
    this.cam.fov = 20;
    this.curFov = 20;
    this.cam.position.set(
      p.x - Math.sin(a) * Math.cos(t) * p.dist,
      this.focusY + Math.sin(t) * p.dist,
      p.z + Math.cos(a) * Math.cos(t) * p.dist,
    );
    this.cam.up.set(0, 1, 0);
    this.cam.lookAt(this.focus);
    this.cam.near = Math.max(8, p.dist * 0.12);
    this.cam.far = Math.max(16000, p.dist * (p.tilt < 25 ? 9 : 5) + 12000);
    this.cam.updateProjectionMatrix();
    this.cam.updateMatrixWorld(true);
  }

  private placeFP(x: number, y: number, z: number, yaw: number, pitch: number, fov: number) {
    this.curFov = fov;
    this.cam.fov = fov;
    this.cam.position.set(x, y, z);
    this.cam.rotation.order = 'YXZ';
    this.cam.rotation.set(pitch, yaw, 0);
    const fx = -Math.sin(yaw) * Math.cos(pitch),
      fz = -Math.cos(yaw) * Math.cos(pitch);
    const gY = Math.max(0, this.h(x, z));
    const lookAhead = Math.min(260, Math.max(90, (y - gY) * 1.8 + 80));
    this.focus.set(x + fx * lookAhead, Math.max(0, this.h(x + fx * lookAhead, z + fz * lookAhead)), z + fz * lookAhead);
    if (!this.trans?.toOrbit) {
      this.pose.x = this.focus.x;
      this.pose.z = this.focus.z;
      this.pose.az = ((((-yaw * 180) / Math.PI) % 360) + 360) % 360;
      this.pose.tilt = clamp((-pitch * 180) / Math.PI, 12, 89);
      this.pose.dist = Math.max(160, (y - gY) * 2.2 + 160);
    }
    this.cam.near = clamp((y - gY) * 0.04, 0.35, 8);
    this.cam.far = Math.max(18000, (y + 500) * 12);
    this.cam.updateProjectionMatrix();
    this.cam.updateMatrixWorld(true);
  }

  update(dt: number) {
    if (this.trans) {
      const tr = this.trans;
      tr.t = Math.min(1, tr.t + dt / tr.T);
      const e = ease(tr.t),
        L = (a: number, b: number) => a + (b - a) * e;
      const x = L(tr.ax, tr.bx),
        y = L(tr.ay, tr.by),
        z = L(tr.az, tr.bz);
      const yaw = tr.aYaw + wrapAng(tr.bYaw - tr.aYaw) * e;
      const pitch = L(tr.aPitch, tr.bPitch);
      const fov = L(tr.aFov, tr.bFov);
      if (tr.t >= 1) {
        this.trans = null;
        if (tr.toOrbit) {
          Object.assign(this.pose, this.goal);
          this.place();
          return;
        }
      }
      this.placeFP(x, y, z, yaw, pitch, fov);
      return;
    }

    if (this.navMode !== 'orbit') {
      const K = (k: string) => this.keys.has(k);
      const fp = this.fp;
      const fw = (K('w') || K('arrowup') ? 1 : 0) - (K('s') || K('arrowdown') ? 1 : 0);
      const rt = (K('d') || K('arrowright') ? 1 : 0) - (K('a') || K('arrowleft') ? 1 : 0);
      const shift = K('shift');
      const sy = Math.sin(fp.yaw),
        cy = Math.cos(fp.yaw);
      const gY = Math.max(0, this.h(fp.x, fp.z));

      if (this.navMode === 'fly') {
        const up = (K('space') || K('e') ? 1 : 0) - (K('c') || K('q') ? 1 : 0);
        const cp = Math.cos(fp.pitch),
          sp = Math.sin(fp.pitch);
        let dx = -sy * cp * fw + cy * rt;
        let dy = sp * fw + up;
        let dz = -cy * cp * fw - sy * rt;
        const l = Math.hypot(dx, dy, dz);
        if (l > 1e-4) {
          dx /= l;
          dy /= l;
          dz /= l;
        }
        const spd = (shift ? 4 : 1) * clamp((fp.y - gY) * 0.55, 14, 260) * this.fpsSpeed;
        const k = Math.min(1, dt * 4.2);
        fp.vx += (dx * spd - fp.vx) * k;
        fp.vy += (dy * spd - fp.vy) * k;
        fp.vz += (dz * spd - fp.vz) * k;
        fp.x = clamp(fp.x + fp.vx * dt, -26000, 29000);
        fp.z = clamp(fp.z + fp.vz * dt, -27000, 25000);
        const ngY = Math.max(0, this.h(fp.x, fp.z));
        fp.y = clamp(fp.y + fp.vy * dt, ngY + 1.7, 3500);
        if (this.collisions && this.collide && fp.y < ngY + 60) {
          const pushed = this.collide(fp.x, fp.z, fp.y, 1.2);
          if (pushed) {
            fp.x = pushed[0];
            fp.z = pushed[1];
          }
        }
        this.placeFP(
          fp.x,
          fp.y,
          fp.z,
          fp.yaw,
          fp.pitch,
          this.curFov + (this.fpsFov - this.curFov) * Math.min(1, dt * 10),
        );
        return;
      }

      // Walk mode
      let dx = -sy * fw + cy * rt;
      let dz = -cy * fw - sy * rt;
      const l = Math.hypot(dx, dz);
      if (l > 1e-4) {
        dx /= l;
        dz /= l;
      }
      const spd = (shift ? 9.5 : 4.8) * this.fpsSpeed;
      const k = 1 - Math.exp(-dt * (l > 0 ? 11 : 13));
      fp.vx += (dx * spd - fp.vx) * k;
      fp.vz += (dz * spd - fp.vz) * k;
      let nx = clamp(fp.x + fp.vx * dt, -26000, 29000);
      let nz = clamp(fp.z + fp.vz * dt, -27000, 25000);
      if (this.collisions && this.collide) {
        const pushed = this.collide(nx, nz, fp.y, 0.85);
        if (pushed) {
          nx = pushed[0];
          nz = pushed[1];
        }
      }
      fp.x = nx;
      fp.z = nz;
      const floorY = Math.max(0, this.h(fp.x, fp.z)) + 1.7;
      if (fp.grounded && K('space')) {
        fp.vy = 5.6;
        fp.grounded = false;
      }
      if (!fp.grounded) {
        fp.vy -= 15 * dt;
        fp.y += fp.vy * dt;
        if (fp.y <= floorY) {
          fp.y = floorY;
          fp.vy = 0;
          fp.grounded = true;
        }
      } else {
        fp.y += (floorY - fp.y) * (1 - Math.exp(-dt * 14));
      }
      const hSpd = Math.hypot(fp.vx, fp.vz);
      if (fp.grounded && hSpd > 0.3) fp.bob += dt * (shift ? 11.5 : 8.2);
      const bobY = this.headBob && fp.grounded ? Math.sin(fp.bob) * 0.055 * Math.min(1, hSpd / 3) : 0;
      this.placeFP(
        fp.x,
        fp.y + bobY,
        fp.z,
        fp.yaw,
        fp.pitch,
        this.curFov + (this.fpsFov - this.curFov) * Math.min(1, dt * 10),
      );
      return;
    }

    const g = this.goal,
      p = this.pose;
    if (this.keys.size) {
      const K = (k: string) => this.keys.has(k),
        s = g.dist * 0.42 * dt,
        a = (g.az * Math.PI) / 180,
        fw = (K('arrowup') || K('w') ? 1 : 0) - (K('arrowdown') || K('s') ? 1 : 0),
        rt = (K('arrowright') || K('d') ? 1 : 0) - (K('arrowleft') || K('a') ? 1 : 0);
      if (fw || rt) {
        this.user();
        g.x += (Math.sin(a) * fw + Math.cos(a) * rt) * s;
        g.z += (-Math.cos(a) * fw + Math.sin(a) * rt) * s;
      }
      const ro = (K('q') ? 1 : 0) - (K('e') ? 1 : 0);
      if (ro) {
        this.user(true);
        g.az += ro * 55 * dt;
      }
      const ti = (K('r') ? 1 : 0) - (K('v') ? 1 : 0);
      if (ti) {
        this.user(true);
        g.tilt = clamp(g.tilt + ti * 34 * dt, 12, 89);
      }
      const zo = (K('-') || K('_') ? 1 : 0) - (K('=') || K('+') ? 1 : 0);
      if (zo) {
        this.user(true);
        g.dist = clamp(g.dist * Math.exp(zo * dt * 1.4), 220, 130000);
      }
    }
    if (this.drift) g.az += this.drift * dt;
    if (this.fly) {
      const f = this.fly;
      f.t = Math.min(1, f.t + dt / f.T);
      const e = ease(f.t),
        L = (a: number, b: number) => a + (b - a) * e;
      p.x = L(f.a.x, f.b.x);
      p.z = L(f.a.z, f.b.z);
      p.az = L(f.a.az, f.b.az);
      p.tilt = L(f.a.tilt, f.b.tilt);
      p.dist = Math.exp(L(Math.log(f.a.dist), Math.log(f.b.dist))) + Math.sin(f.t * Math.PI) ** 2 * f.hop;
      if (f.t >= 1) this.fly = null;
      else {
        Object.assign(g, f.b);
      }
    } else {
      if (this.follow) {
        const v = this.follow();
        if (!v) {
          this.follow = null;
          this.onFollowLost?.();
        } else {
          g.x = v.x;
          g.z = v.z;
          this.followBlend = Math.min(1, this.followBlend + dt * 0.7);
        }
      }
      g.x = clamp(g.x, -26000, 29000);
      g.z = clamp(g.z, -27000, 25000);
      const k = 1 - Math.exp(-dt * 9),
        kp = this.follow
          ? 1 - Math.exp(-dt * (2 + 10 * this.followBlend))
          : this.mode === 'pan'
            ? 1
            : 1 - Math.exp(-dt * 6);
      p.x += (g.x - p.x) * kp;
      p.z += (g.z - p.z) * kp;
      p.dist *= Math.exp((Math.log(g.dist) - Math.log(p.dist)) * k);
      p.az += (g.az - p.az) * k;
      p.tilt += (g.tilt - p.tilt) * k;
    }
    const fy = this.follow?.()?.y ?? Math.max(0, this.h(p.x, p.z));
    this.focusY += (fy - this.focusY) * (1 - Math.exp(-dt * 4));
    this.place();
  }
  resize(w: number, h: number) {
    this.cam.aspect = w / h;
    if (this.navMode === 'orbit' && !this.trans) this.place();
    else {
      this.cam.updateProjectionMatrix();
      this.cam.updateMatrixWorld(true);
    }
  }
}
