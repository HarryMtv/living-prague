import * as THREE from 'three';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import type { Engine } from '../engine/engine.ts';
import { toLat, toLon, toX, toZ } from '../../../shared/geo.ts';
import { BOUNDS } from '../../../shared/model.ts';
import {
  bearingAt,
  guide,
  offRoute,
  pointAt,
  snap,
  stepsAlong,
  track,
  type Guidance,
  type Route,
  type Track,
} from '../../../shared/route.ts';

/**
 * Walking from where the visitor is to a place they picked: their position from the browser (only once they ask), a route
 * from /api/route, the line and a "you are here" mark drawn over the city, and, while they walk, where they are along it,
 * the next turn, and a fresh route when they stray. The camera walks with them until they take it back.
 *
 * Messages are English keys for i18n.ts; the bar that shows them is web/src/ui/navbar.ts.
 */
export type NavPhase = 'idle' | 'locating' | 'planning' | 'preview' | 'guiding' | 'arrived' | 'error';
export interface Fix {
  x: number;
  z: number;
  acc: number;
  hd: number | null;
  t: number;
}
export interface Dest {
  x: number;
  z: number;
  name: string;
}

const BLUE = new THREE.Color('#4fa8ff'),
  DONE = new THREE.Color('#9aa3ad');
const SPEED_MPS = 1.35;

export class Nav {
  phase: NavPhase = 'idle';
  msg = '';
  note = '';
  /** the error offers a preview from the map centre */ canPreview = false;
  fix: Fix | null = null;
  dest: Dest | null = null;
  route: Route | null = null;
  g: Guidance | null = null;
  along = 0;
  /** the route starts at the map centre, not at the visitor: nothing to follow */
  fromCentre = false;
  following = false;
  onChange: (() => void)[] = [];
  private trk: Track | null = null;
  private at: number[] = [];
  private watch: number | null = null;
  private locDone: ((f: Fix | null) => void) | null = null;
  private strays = 0;
  private planned = 0;
  private planning: AbortController | null = null;
  private group = new THREE.Group();
  private lines = new THREE.Group();
  private me = new THREE.Group();
  private ring: THREE.Mesh;
  private cone: THREE.Mesh;
  private pin = new THREE.Group();
  private shown = new THREE.Vector3();
  private drawnAt = -1e9;
  /** seconds of the fly-in still to go before the camera walks along */ private flyIn = 0;
  private hooked = false;
  private buzzed = -1;
  private lock: any = null;
  private sim: ReturnType<typeof setInterval> | null = null;
  private followFn = () => (this.fix ? this.shown : null);

  constructor(private en: Engine) {
    const flat = (r: number, c: string, o: number) => {
      const m = new THREE.Mesh(
        new THREE.CircleGeometry(r, 40).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, depthTest: false, depthWrite: false }),
      );
      m.renderOrder = 48;
      m.frustumCulled = false;
      return m;
    };
    this.ring = flat(1, '#4fa8ff', 0.16);
    const dot = flat(1, '#ffffff', 1),
      core = flat(0.72, '#2f8cff', 1);
    dot.renderOrder = core.renderOrder = 49;
    core.position.y = 0.01;
    const shape = new THREE.Shape();
    shape.moveTo(0, -2.1);
    shape.lineTo(0.95, -0.6);
    shape.lineTo(-0.95, -0.6);
    shape.closePath();
    this.cone = new THREE.Mesh(
      new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        color: '#2f8cff',
        transparent: true,
        opacity: 0.9,
        depthTest: false,
        depthWrite: false,
      }),
    );
    this.cone.renderOrder = 49;
    this.cone.frustumCulled = false;
    this.me.add(this.ring, dot, core, this.cone);
    this.me.visible = false;
    const pole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.08, 0.08, 6, 6).translate(0, 3, 0),
        new THREE.MeshBasicMaterial({ color: '#ffffff', depthTest: false }),
      ),
      head = new THREE.Mesh(
        new THREE.SphereGeometry(0.75, 16, 12).translate(0, 6, 0),
        new THREE.MeshBasicMaterial({ color: '#ff5a4f', depthTest: false }),
      );
    for (const m of [pole, head]) {
      m.renderOrder = 49;
      m.frustumCulled = false;
    }
    this.pin.add(pole, head);
    this.pin.visible = false;
    this.group.add(this.lines, this.me, this.pin);
    en.scene.add(this.group);
    en.onFrame.push((dt) => this.frame(dt));
    addEventListener('visibilitychange', () => {
      if (!document.hidden && this.phase === 'guiding') void this.wake(true);
    });
  }

  private set(p: NavPhase, msg = '') {
    if (p === 'error') this.release();
    this.phase = p;
    this.msg = msg;
    if (p !== 'error') this.canPreview = false;
    for (const f of this.onChange) f();
  }
  private changed() {
    for (const f of this.onChange) f();
  }
  private h = (x: number, z: number) => (this.en.city.heightData ? this.en.city.height(x, z) : 0);

  // ------------------------------------------------------------------ where the visitor is
  get supported() {
    return typeof navigator !== 'undefined' && 'geolocation' in navigator;
  }
  get watching() {
    return this.watch != null;
  }

  /** Ask for the position (the browser asks the visitor the first time) and keep it current. Resolves on the first fix. */
  locate(): Promise<Fix | null> {
    if (!this.supported) {
      this.set('error', 'This browser cannot share its location.');
      return Promise.resolve(null);
    }
    if (!isSecureContext) {
      this.set('error', 'Location needs a secure (https) connection.');
      return Promise.resolve(null);
    }
    if (this.fix && this.watch != null && Date.now() - this.fix.t < 30000) return Promise.resolve(this.fix);
    this.cancelLocate();
    if (this.phase === 'idle' || this.phase === 'error') this.set('locating');
    return new Promise((done) => {
      const finish = (f: Fix | null) => {
        if (this.locDone === finish) {
          this.locDone = null;
          done(f);
        }
      };
      this.locDone = finish;
      const fail = (e: GeolocationPositionError) => {
        const pending = this.locDone === finish;
        if (!pending && e.code !== e.PERMISSION_DENIED) return; // a later hiccup: keep the last fix and wait for the next
        this.unwatch();
        if (pending || this.phase !== 'idle') {
          this.set(
            'error',
            e.code === e.PERMISSION_DENIED
              ? 'Location is blocked for this site. Allow it in the browser’s site settings, then try again.'
              : e.code === e.TIMEOUT
                ? 'Finding your location took too long.'
                : 'Your location could not be found. Check that location services are on.',
          );
          this.canPreview = !!this.dest;
          this.changed();
        }
        finish(null);
      };
      this.unwatch();
      this.watch = navigator.geolocation.watchPosition(
        (p) => {
          this.onFix(p.coords, p.timestamp);
          finish(this.fix);
        },
        fail,
        { enableHighAccuracy: true, maximumAge: 2000, timeout: 25000 },
      );
    });
  }
  private cancelLocate() {
    const d = this.locDone;
    this.locDone = null;
    d?.(null);
  }
  private unwatch() {
    if (this.watch != null) navigator.geolocation.clearWatch(this.watch);
    this.watch = null;
  }
  inCity(f: { x: number; z: number }) {
    const lat = toLat(f.z),
      lon = toLon(f.x);
    return lat > BOUNDS.south && lat < BOUNDS.north && lon > BOUNDS.west && lon < BOUNDS.east;
  }

  private onFix(
    c: Pick<GeolocationCoordinates, 'latitude' | 'longitude' | 'accuracy' | 'heading' | 'speed'>,
    t: number,
  ) {
    const x = toX(c.longitude),
      z = toZ(c.latitude),
      moving = c.speed != null && c.speed > 0.6 && c.heading != null && Number.isFinite(c.heading);
    const was = this.fix;
    this.fix = { x, z, acc: Math.min(500, c.accuracy || 50), hd: moving ? c.heading! : (was?.hd ?? null), t };
    if (!was) this.shown.set(x, this.h(x, z), z);
    this.me.visible = this.inCity(this.fix);
    if (this.phase === 'guiding') this.progress();
    else this.changed();
  }

  /** Show the visitor where they are: one fly to them, then the mark keeps up on its own. */
  async show(): Promise<void> {
    const f = await this.locate();
    if (!f) return;
    if (!this.inCity(f)) {
      this.set('error', 'You seem to be outside the model of the city.');
      return;
    }
    if (this.phase === 'locating') this.set('idle');
    this.en.rig.flyTo({ x: f.x, z: f.z, dist: Math.min(this.en.rig.goal.dist, 900) });
  }

  // ------------------------------------------------------------------ the route
  /** Walk to a place: find the visitor, then the way. */
  async to(d: Dest) {
    this.stopSim();
    this.release();
    if (this.phase === 'guiding' || this.phase === 'arrived') this.phase = 'idle';
    this.dest = d;
    this.fromCentre = false;
    this.route = null;
    this.trk = null;
    this.drawLine();
    this.placePin();
    const f = await this.locate();
    if (!f || this.dest !== d) return;
    if (!this.inCity(f)) {
      this.set('error', 'You seem to be outside the model of the city.');
      this.canPreview = true;
      this.changed();
      return;
    }
    await this.plan(f, true);
  }

  /** The same route, from wherever the map is looking: to see a walk without being there. */
  async previewFromCentre() {
    if (!this.dest) return;
    this.fromCentre = true;
    const p = this.en.rig.goal;
    await this.plan({ x: p.x, z: p.z }, true);
  }

  private async plan(from: { x: number; z: number }, frame: boolean) {
    const d = this.dest;
    if (!d) return;
    this.planning?.abort();
    const ac = (this.planning = new AbortController());
    this.planned = performance.now();
    if (this.phase !== 'guiding') this.set('planning');
    else {
      this.note = 'Looking for a new way…';
      this.changed();
    }
    const q = (x: number, z: number) => `${toLat(z).toFixed(6)},${toLon(x).toFixed(6)}`;
    try {
      const r = await fetch(`/api/route?from=${q(from.x, from.z)}&to=${q(d.x, d.z)}&mode=foot`, { signal: ac.signal });
      const j = await r.json().catch(() => ({}));
      if (ac !== this.planning || this.dest !== d) return;
      if (!r.ok || !Array.isArray(j.line)) {
        this.note = '';
        if (this.phase === 'guiding') {
          this.changed();
          return;
        }
        this.set(
          'error',
          r.status === 404
            ? 'No walking route was found.'
            : r.status === 429
              ? 'Too many requests. Wait a moment.'
              : r.status === 422
                ? 'You seem to be outside the model of the city.'
                : 'Routes are unavailable right now.',
        );
        return;
      }
      this.use(j as Route);
      if (this.phase === 'guiding') {
        this.note = '';
        this.progress();
        return;
      }
      this.set('preview');
      if (frame) this.frameRoute();
    } catch (e) {
      if (ac === this.planning && (e as Error).name !== 'AbortError') {
        this.note = '';
        if (this.phase === 'guiding') {
          this.changed();
          return;
        }
        this.set('error', 'Routes are unavailable right now.');
      }
    }
  }

  private use(r: Route) {
    const xz: number[] = [];
    for (let i = 0; i + 1 < r.line.length; i += 2) xz.push(toX(r.line[i]), toZ(r.line[i + 1]));
    this.route = r;
    this.trk = track(xz);
    this.at = stepsAlong(
      this.trk,
      r.steps.map((s) => [toX(s.lon), toZ(s.lat)] as [number, number]),
    );
    this.along = 0;
    this.strays = 0;
    this.buzzed = -1;
    this.g = guide(r, this.trk.len, this.at, 0);
    this.drawnAt = -1e9;
    this.drawLine();
  }

  /** The whole walk in view. */
  frameRoute() {
    const t = this.trk;
    if (!t?.x.length) return;
    let x0 = Infinity,
      x1 = -Infinity,
      z0 = Infinity,
      z1 = -Infinity;
    for (let i = 0; i < t.x.length; i++) {
      x0 = Math.min(x0, t.x[i]);
      x1 = Math.max(x1, t.x[i]);
      z0 = Math.min(z0, t.z[i]);
      z1 = Math.max(z1, t.z[i]);
    }
    const span = Math.max(x1 - x0, z1 - z0, 200);
    this.en.rig.flyTo({ x: (x0 + x1) / 2, z: (z0 + z1) / 2, dist: Math.min(14000, span * 2.6 + 300), tilt: 58 });
  }

  // ------------------------------------------------------------------ walking it
  start() {
    if (!this.route || this.fromCentre) return;
    this.phase = 'guiding';
    this.progress();
    this.takeCamera(this.trk ? bearingAt(this.trk, this.along) : undefined, 1.4);
    void this.wake(true);
  }
  /** Give the camera back to the walk after the visitor moved it. */
  recenter() {
    if (this.phase !== 'guiding' || !this.fix) return;
    this.takeCamera(undefined, 0.8);
    this.changed();
  }
  /**
   * Fly to the walker, then follow. The hand-over happens when the fly has run its course in frame time, not on a wall-clock
   * timer: on a slow phone frames come late and a timer would fire mid-flight, or after the check that the follow was lost.
   * A visitor who grabs the camera during the fly keeps it.
   */
  private takeCamera(az: number | undefined, T: number) {
    const f = this.fix,
      rig = this.en.rig;
    if (!f) return;
    this.following = true;
    this.flyIn = T;
    rig.flyTo({ x: f.x, z: f.z, dist: 420, tilt: 40, ...(az != null ? { az } : {}) }, T);
    if (!this.hooked) {
      this.hooked = true;
      const prev = rig.onUser;
      rig.onUser = () => {
        prev?.();
        if (this.flyIn > 0 && this.following) {
          this.flyIn = 0;
          this.following = false;
          this.changed();
        }
      };
    }
    this.changed();
  }

  private progress() {
    const t = this.trk,
      f = this.fix,
      r = this.route;
    if (!t || !f || !r || this.phase !== 'guiding') return;
    const s = snap(t, f.x, f.z, this.along);
    this.along = Math.max(this.along - 15, s.along); // a fix may slip back a little, not a lot
    this.g = guide(r, t.len, this.at, this.along);
    if (this.g.arrived) {
      this.set('arrived');
      this.release();
      return;
    }
    // strayed: two fixes in a row clear of the line, and not more often than every 12 s
    this.strays = offRoute(s.off, f.acc) ? this.strays + 1 : 0;
    if (this.strays >= 2 && performance.now() - this.planned > 12000) {
      this.strays = 0;
      void this.plan(f, false);
    }
    // a short buzz as a turn comes up, once per turn, where the phone can
    if (this.g.toNext < 25 && this.g.next !== this.buzzed && this.g.next < this.at.length - 1) {
      this.buzzed = this.g.next;
      try {
        navigator.vibrate?.(80);
      } catch {
        /* not here */
      }
    }
    if (Math.abs(this.along - this.drawnAt) > 8) this.drawLine();
    this.changed();
  }

  /** Done with routes: the line, the guidance and the camera go back; the position mark stays while it is being watched. */
  stop() {
    const wasLocating = this.phase === 'locating';
    this.stopSim();
    this.cancelLocate();
    if (wasLocating && !this.fix) this.unwatch();
    this.planning?.abort();
    this.planning = null;
    this.release();
    this.route = null;
    this.trk = null;
    this.g = null;
    this.dest = null;
    this.note = '';
    this.fromCentre = false;
    this.drawLine();
    this.placePin();
    this.set('idle');
  }
  /** Stop watching the position as well. */
  forget() {
    this.stop();
    this.unwatch();
    this.fix = null;
    this.me.visible = false;
    this.changed();
  }
  private release() {
    if (this.en.rig.follow === this.followFn) this.en.rig.follow = null;
    this.following = false;
    void this.wake(false);
  }

  /** Keep a phone's screen on while it guides. */
  private async wake(on: boolean) {
    try {
      if (on && !this.lock && (navigator as any).wakeLock) {
        this.lock = await (navigator as any).wakeLock.request('screen');
        this.lock.addEventListener?.('release', () => {
          this.lock = null;
        });
      } else if (!on && this.lock) {
        await this.lock.release();
        this.lock = null;
      }
    } catch {
      this.lock = null;
    }
  }

  /** For trying a route at a desk: walk the planned line at walking pace (window.lb.nav.simulate()). */
  simulate(speed = SPEED_MPS * 4) {
    const t = this.trk;
    if (!t) return;
    this.stopSim();
    this.fromCentre = false;
    let d = 0,
      k = 0;
    const step = () => {
      d = Math.min(t.len, d + speed);
      const [px, pz] = pointAt(t, d),
        x = px + (d < t.len ? Math.sin(k++ * 0.7) * 3 : 0),
        z = pz;
      this.onFix({ latitude: toLat(z), longitude: toLon(x), accuracy: 8, heading: bearingAt(t, d), speed }, Date.now());
      if (d >= t.len) this.stopSim();
    };
    this.unwatch();
    step();
    this.start();
    this.sim = setInterval(step, 1000);
  }
  private stopSim() {
    if (this.sim) clearInterval(this.sim);
    this.sim = null;
  }

  // ------------------------------------------------------------------ drawing
  private drawLine() {
    for (const c of [...this.lines.children]) {
      this.lines.remove(c);
      (c as any).geometry?.dispose?.();
      (c as any).material?.dispose?.();
    }
    const t = this.trk;
    this.drawnAt = this.along;
    if (!t || t.x.length < 2) return;
    const cut = this.phase === 'guiding' || this.phase === 'arrived' ? this.along : 0,
      done: number[] = [],
      ahead: number[] = [];
    const push = (P: number[], ax: number, az: number, bx: number, bz: number) => {
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 15));
      for (let j = 0; j < n; j++)
        for (const f of [j / n, (j + 1) / n]) {
          const x = ax + (bx - ax) * f,
            z = az + (bz - az) * f;
          P.push(x, this.h(x, z) + 2.2, z);
        }
    };
    for (let i = 0; i + 1 < t.x.length; i++) {
      const a = t.cum[i],
        b = t.cum[i + 1];
      if (b <= cut) push(done, t.x[i], t.z[i], t.x[i + 1], t.z[i + 1]);
      else if (a >= cut) push(ahead, t.x[i], t.z[i], t.x[i + 1], t.z[i + 1]);
      else {
        const f = (cut - a) / (b - a),
          mx = t.x[i] + (t.x[i + 1] - t.x[i]) * f,
          mz = t.z[i] + (t.z[i + 1] - t.z[i]) * f;
        push(done, t.x[i], t.z[i], mx, mz);
        push(ahead, mx, mz, t.x[i + 1], t.z[i + 1]);
      }
    }
    for (const [P, col, bands] of [
      [
        done,
        DONE,
        [
          [5, 0.25],
          [2.4, 0.7],
        ],
      ],
      [
        ahead,
        BLUE,
        [
          [11, 0.28],
          [4.5, 1],
        ],
      ],
    ] as const) {
      if (!P.length) continue;
      const geo = new LineSegmentsGeometry().setPositions(P);
      for (const [w, a] of bands) {
        const m = new LineSegments2(
          geo,
          new LineMaterial({
            color: col,
            linewidth: w,
            transparent: true,
            opacity: a,
            depthTest: false,
            depthWrite: false,
          }),
        );
        m.renderOrder = 47;
        m.frustumCulled = false;
        this.lines.add(m);
      }
    }
  }
  private placePin() {
    const d = this.dest;
    this.pin.visible = !!d;
    if (d) this.pin.position.set(d.x, this.h(d.x, d.z), d.z);
  }

  private frame(dt: number) {
    const f = this.fix,
      mpp = this.en.mpp;
    if (f && this.me.visible) {
      const k = 1 - Math.exp(-dt * 2.5);
      this.shown.x += (f.x - this.shown.x) * k;
      this.shown.z += (f.z - this.shown.z) * k;
      this.shown.y = this.h(this.shown.x, this.shown.z);
      const s = Math.max(2.2, mpp * 7);
      this.me.position.set(this.shown.x, this.shown.y + 1.5, this.shown.z);
      for (const c of this.me.children) if (c !== this.ring) c.scale.setScalar(s);
      this.ring.scale.setScalar(Math.max(f.acc, s * 1.6));
      (this.ring.material as THREE.MeshBasicMaterial).opacity = 0.12 + 0.06 * Math.sin(performance.now() / 400);
      const hd = this.phase === 'guiding' && this.trk ? bearingAt(this.trk, this.along) : f.hd;
      this.cone.visible = hd != null;
      if (hd != null) this.cone.rotation.y = (-hd * Math.PI) / 180;
    }
    if (this.pin.visible) this.pin.scale.setScalar(Math.max(1, mpp * 4));
    // the camera turns to face the way on, gently, while it walks with the visitor
    if (this.phase === 'guiding') {
      if (this.flyIn > 0) {
        this.flyIn -= dt;
        if (this.flyIn <= 0 && this.following) this.en.rig.startFollow(this.followFn);
      }
      // the visitor took the camera (or something else did): stop steering it, and offer the way back
      else if (this.following && this.en.rig.follow !== this.followFn) {
        this.following = false;
        this.changed();
      }
      if (this.following && this.trk && this.en.rig.follow === this.followFn) {
        const b = bearingAt(this.trk, this.along, 40),
          rig = this.en.rig;
        rig.goal.az = rig.pose.az + ((((b - rig.pose.az) % 360) + 540) % 360) - 180;
      }
    }
  }
}
