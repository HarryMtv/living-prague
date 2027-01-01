import { describe, expect, it } from 'vite-plus/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { decodeTile } from '../web/src/engine/codec.ts';
import { toX, toZ } from '../shared/geo.ts';
import { syncLandmarks } from '../server/src/core/landmarks.ts';

const ROOT = path.resolve(import.meta.dirname, '..');

describe('rendering & engine invariants', () => {
  it('server CSP allows blob: connect-src, serves .glb MIME type, and never marks manifest.json immutable', () => {
    const src = fs.readFileSync(path.join(ROOT, 'server/src/main.ts'), 'utf8');
    expect(src).toMatch(/['"]\.glb['"]\s*:\s*['"]model\/gltf-binary['"]/);
    expect(src).toMatch(/connect-src[^;]*blob:/);
    expect(src).toMatch(/const revalidate =[^;]*city\/landmarks\/manifest\.json/);
    expect(src).toMatch(/const versioned = !revalidate &&/);
  });

  it('det.worker and tiles use 3-channel RGB mask with LinearFilter (no 2m staircase artifacts)', () => {
    const worker = fs.readFileSync(path.join(ROOT, 'web/src/engine/det.worker.ts'), 'utf8');
    const tiles = fs.readFileSync(path.join(ROOT, 'web/src/engine/tiles.ts'), 'utf8');
    const ground = fs.readFileSync(path.join(ROOT, 'web/src/engine/ground.ts'), 'utf8');
    expect(worker).toContain('maskBitmap');
    expect(tiles).toContain('LinearMipmapLinearFilter');
    expect(tiles).not.toMatch(/uDetMask[\s\S]{0,200}NearestFilter/);
    expect(ground).toContain('texture2D(uDetMask,duv).rgb');
  });

  it('GLB landmarks convert linear baseColorFactor to sRGB and avoid flat wall self-illumination', () => {
    const src = fs.readFileSync(path.join(ROOT, 'web/src/engine/landmarks.ts'), 'utf8');
    expect(src).toContain('convertLinearToSRGB()');
    expect(src).not.toContain('wallMask');
    expect(src).toContain('if (!matchedNamed && item.spec.hideBox)');
  });

  it('trams (lightrail) never render in underground ghost mode', () => {
    const src = fs.readFileSync(path.join(ROOT, 'web/src/live/fleet.ts'), 'utf8');
    expect(src).toMatch(/ghost\s*=\s*t\.u\s*===\s*1\s*&&\s*t\.kind\s*!==\s*['"]lightrail['"]/);
    expect(src).toMatch(/under\s*=\s*t\.kind\s*!==\s*['"]lightrail['"]/);
  });

  it('heatmap blends directly in ground shader with shared uniforms, night dimming, fog and flipY false', () => {
    const src = fs.readFileSync(path.join(ROOT, 'web/src/live/heatmap-surface.ts'), 'utf8');
    const groundSrc = fs.readFileSync(path.join(ROOT, 'web/src/engine/ground.ts'), 'utf8');
    const envSrc = fs.readFileSync(path.join(ROOT, 'web/src/engine/env.ts'), 'utf8');
    expect(envSrc).toContain('uHmTex');
    expect(envSrc).toContain('uHmBounds');
    expect(envSrc).toContain('uHmAlpha');
    expect(src).toContain('flipY = false');
    expect(src).toContain('U.uHmTex.value');
    expect(src).toContain('U.uHmBounds.value');
    expect(src).toContain('U.uHmAlpha.value');
    expect(src).toContain('NoColorSpace');
    expect(src).toContain('RGBAFormat');
    expect(src).toContain('ClampToEdgeWrapping');
    expect(src).toContain('LineLoop');
    expect(src).toMatch(/renderOrder\s*=\s*44\b/);
    expect(groundSrc).toContain('applyHeatmap');
    expect(groundSrc).toContain('uHmTex');
    expect(groundSrc).toContain('uHmBounds');
    expect(groundSrc).toContain('uHmAlpha');
    expect(groundSrc).toContain('uNight');
    expect(groundSrc).toContain('fog(');
    expect(groundSrc).not.toMatch(/flat varying/);
    expect(groundSrc).not.toMatch(/exp2\(/);
    const layers = fs.readFileSync(path.join(ROOT, 'web/src/live/layers.ts'), 'utf8');
    for (const id of ['crime-heatmap', 'noise-heatmap', 'price-heatmap', 'livability-heatmap'])
      expect(layers).toMatch(new RegExp(`id:\\s*'${id}'[^}]*group:\\s*'City life'[^}]*on:\\s*false`));
  });

  it('server revalidates every baked heatmap data.json and prefers tracked city static files', () => {
    const src = fs.readFileSync(path.join(ROOT, 'server/src/main.ts'), 'utf8');
    expect(src).toMatch(
      /const revalidate =[^;]*city\/crime\/data\.json[^;]*city\/noise\/data\.json[^;]*city\/prices\/data\.json/,
    );
    expect(src).toMatch(/for \(const root of city \? \[PUB, DIST\] : \[DIST\]\)/);
  });

  it('facade atlas uses continuous textureGrad to prevent 1-px seams at window boundaries', () => {
    const src = fs.readFileSync(path.join(ROOT, 'web/src/engine/buildings.ts'), 'utf8');
    expect(src).toContain('textureGrad(uFacade');
  });

  it('tracked cities/prague/landmarks.json has valid sourceUrls or bundled local GLBs', () => {
    const src = JSON.parse(fs.readFileSync(path.join(ROOT, 'cities/prague/landmarks.json'), 'utf8'));
    expect(Array.isArray(src.landmarks)).toBe(true);
    expect(src.landmarks.length).toBeGreaterThanOrEqual(11);
    for (const lm of src.landmarks) {
      expect(typeof lm.file).toBe('string');
      expect(path.basename(lm.file), `Unsafe landmark filename: ${lm.file}`).toBe(lm.file);
      if (lm.local) {
        const localPath = path.join(ROOT, 'cities/prague/static/landmarks', lm.file);
        expect(fs.existsSync(localPath), `Missing local bundled GLB: ${lm.file}`).toBe(true);
        const buf = fs.readFileSync(localPath);
        expect(buf.readUInt32LE(0), `${lm.file} magic must be glTF`).toBe(0x46546c67);
        expect(buf.readUInt32LE(4), `${lm.file} must be glTF v2`).toBe(2);
      } else {
        expect(lm.sourceUrl).toMatch(/^https:\/\/.+\.glb$/);
      }
    }
  });

  it('syncLandmarks copies valid local GLBs, strips private fields, rejects traversal and bad headers', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-lm-test-'));
    try {
      const cityDir = path.join(tmpRoot, 'cities', 'demo');
      const staticDir = path.join(cityDir, 'static', 'landmarks');
      const tilesDir = path.join(tmpRoot, 'tiles');
      fs.mkdirSync(staticDir, { recursive: true });
      fs.mkdirSync(tilesDir, { recursive: true });

      const validGlb = Buffer.alloc(16);
      validGlb.writeUInt32LE(0x46546c67, 0);
      validGlb.writeUInt32LE(2, 4);
      fs.writeFileSync(path.join(staticDir, 'ok.glb'), validGlb);
      fs.writeFileSync(path.join(staticDir, 'bad.glb'), Buffer.from('not-a-glb-file-data'));

      fs.writeFileSync(
        path.join(cityDir, 'landmarks.json'),
        JSON.stringify({
          landmarks: [
            { id: 'ok', name: 'OK', file: 'ok.glb', local: true },
            { id: 'bad', name: 'Bad', file: 'bad.glb', local: true },
            { id: 'traversal', name: 'Trav', file: '../secret.glb', local: true },
          ],
        }),
      );

      const ready: string[] = [];
      const res = await syncLandmarks(tilesDir, 'demo', (p) => ready.push(path.basename(p)), tmpRoot);
      expect(res).toEqual({ total: 3, downloaded: 1, failed: 1 });
      expect(fs.existsSync(path.join(tilesDir, 'landmarks', 'ok.glb'))).toBe(true);
      expect(fs.existsSync(path.join(tilesDir, 'landmarks', 'bad.glb'))).toBe(false);
      expect(ready).toContain('manifest.json');
      expect(ready).toContain('ok.glb');

      const pub = JSON.parse(fs.readFileSync(path.join(tilesDir, 'landmarks', 'manifest.json'), 'utf8'));
      expect(pub.landmarks[0].local).toBeUndefined();
      expect(pub.landmarks[0].sourceUrl).toBeUndefined();
      expect(pub.landmarks[0].v).toMatch(/^[0-9a-f]{8}$/);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('all manifest.json GLB landmarks exist, are valid glTF 2.0, and do not clip unrelated neighbors', () => {
    const manifestPath = path.join(ROOT, 'web/public/city/landmarks/manifest.json');
    if (!fs.existsSync(manifestPath)) return;
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')).landmarks as any[];
    expect(manifest.length).toBeGreaterThan(0);

    const tileCache = new Map<string, any>();
    const getTile = (tx: number, ty: number) => {
      const k = `${tx}_${ty}`;
      if (tileCache.has(k)) return tileCache.get(k);
      const p = path.join(ROOT, `web/public/city/b/${k}.bin.gz`);
      if (!fs.existsSync(p)) {
        tileCache.set(k, null);
        return null;
      }
      const buf = zlib.gunzipSync(fs.readFileSync(p));
      const d = decodeTile(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
      tileCache.set(k, d);
      return d;
    };

    for (const lm of manifest) {
      const glbPath = path.join(ROOT, 'web/public/city/landmarks', lm.file);
      expect(fs.existsSync(glbPath), `Missing GLB file: ${lm.file}`).toBe(true);
      const buf = fs.readFileSync(glbPath);
      expect(buf.readUInt32LE(0), `${lm.file} magic must be glTF`).toBe(0x46546c67);
      expect(buf.readUInt32LE(4), `${lm.file} must be glTF v2`).toBe(2);

      // Verify cutout doesn't accidentally clip Týnská škola or other unrelated named buildings
      if (!lm.hideBox) continue;
      const lx = typeof lm.x === 'number' ? lm.x : toX(lm.lon);
      const lz = typeof lm.z === 'number' ? lm.z : toZ(lm.lat);
      const rad = ((lm.rotY ?? 0) * Math.PI) / 180;
      const cs = Math.cos(rad),
        sn = Math.sin(rad);
      const [hw, hd] = lm.hideBox as [number, number, number];
      const rxReach = Math.max(40, hw + 25, hd + 25);
      const rxs = (lm.hideNames ?? []).map((s: string) => new RegExp(s, 'i'));

      const tx0 = Math.floor((lx - Math.max(hw, hd) - 50) / 1000);
      const tx1 = Math.floor((lx + Math.max(hw, hd) + 50) / 1000);
      const ty0 = Math.floor((-lz - Math.max(hw, hd) - 50) / 1000);
      const ty1 = Math.floor((-lz + Math.max(hw, hd) + 50) / 1000);

      for (let ty = ty0; ty <= ty1; ty++)
        for (let tx = tx0; tx <= tx1; tx++) {
          const t = getTile(tx, ty);
          if (!t) continue;
          const cx = tx * 1000 + 500,
            cz = -(ty * 1000 + 500);
          const names: string[] = t.head.names ?? [];
          const info: Int16Array = t.s.info;
          let tileMatched = false;
          for (let k = 0; k < info.length; k += 7) {
            const nm = names[info[k + 6]] ?? '';
            const x0 = cx + info[k] * 0.25,
              x1 = cx + info[k + 2] * 0.25;
            const za = cz - info[k + 1] * 0.25,
              zb = cz - info[k + 3] * 0.25;
            const z0 = Math.min(za, zb),
              z1 = Math.max(za, zb);
            if (
              nm &&
              rxs.some((rx: RegExp) => rx.test(nm)) &&
              lx >= x0 - rxReach &&
              lx <= x1 + rxReach &&
              lz >= z0 - rxReach &&
              lz <= z1 + rxReach
            ) {
              tileMatched = true;
            }
          }
          if (!tileMatched) {
            for (let k = 0; k < info.length; k += 7) {
              const nm = names[info[k + 6]] ?? '';
              if (!nm || /týnská fara|u kamenného zvonu/i.test(nm)) continue;
              const x0 = cx + info[k] * 0.25,
                x1 = cx + info[k + 2] * 0.25;
              const za = cz - info[k + 1] * 0.25,
                zb = cz - info[k + 3] * 0.25;
              const z0 = Math.min(za, zb),
                z1 = Math.max(za, zb);
              let hits = 0;
              for (const fx of [0.1, 0.5, 0.9])
                for (const fz of [0.1, 0.5, 0.9]) {
                  const px = x0 + (x1 - x0) * fx - lx,
                    pz = z0 + (z1 - z0) * fz - lz;
                  const ox = px * cs - pz * sn,
                    oz = px * sn + pz * cs;
                  if (Math.abs(ox) <= hw && Math.abs(oz) <= hd) hits++;
                }
              expect(hits, `${lm.id} hideBox overlaps neighbor "${nm}"`).toBe(0);
            }
          }
        }
    }
  });
});
