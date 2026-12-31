// Coolify entrypoint: optionally downloads baked city tiles into the mounted volume on first start,
// then runs the main Living Prague server and forwards SIGINT/SIGTERM cleanly.
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const CITY = process.env.CITY || 'prague';
const TILES = join(process.env.TILES_DIR || 'web/public', 'city');
const META = join(TILES, 'meta.json');
const MARKER = join(TILES, '.tiles-source');

function readTilesEnv() {
  const f = join('cities', CITY, 'tiles.env');
  if (!existsSync(f)) return {};
  const out = {};
  for (const line of readFileSync(f, 'utf8').split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m) out[m[1]] = m[2].trim();
  }
  return out;
}

async function ensureTiles() {
  const envFile = readTilesEnv();
  const url = (
    process.env.TILES_URL ||
    (envFile.CITY_URL && envFile.CITY_FILE ? `${envFile.CITY_URL.replace(/\/+$/, '')}/${envFile.CITY_FILE}` : '')
  ).trim();
  const expectedSha = (process.env.TILES_SHA256 || (!process.env.TILES_URL ? envFile.CITY_SHA256 : '') || '')
    .trim()
    .toLowerCase();
  const prev = existsSync(MARKER) ? readFileSync(MARKER, 'utf8').trim() : '';

  if (existsSync(META) && (!url || prev === url)) return;
  if (!url) {
    if (!existsSync(META)) {
      console.warn(
        `[coolify] ${META} is missing and TILES_URL is not set. Upload web/public/city/ to the tiles volume or set TILES_URL to a city tarball URL.`,
      );
    }
    return;
  }

  console.log(`[coolify] downloading city tiles from ${url}`);
  const tmp = '/tmp/living-city-tiles.tar';
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`tiles download failed: HTTP ${res.status}`);

  const hash = createHash('sha256');
  const out = createWriteStream(tmp);
  const src = Readable.fromWeb(res.body);
  src.on('data', (chunk) => hash.update(chunk));
  await pipeline(src, out);

  const got = hash.digest('hex');
  if (expectedSha && got !== expectedSha) {
    unlinkSync(tmp);
    throw new Error(`tiles sha256 mismatch: expected ${expectedSha}, got ${got}`);
  }

  mkdirSync(TILES, { recursive: true });
  for (const sub of ['r', 'years']) rmSync(join(TILES, sub), { recursive: true, force: true });
  const ex = spawnSync('tar', ['-xf', tmp, '--strip-components=1', '-C', TILES], { stdio: 'inherit' });
  try {
    unlinkSync(tmp);
  } catch {
    /* ignore */
  }
  if (ex.status !== 0) throw new Error(`tar extract failed with status ${ex.status}`);

  writeFileSync(MARKER, url + '\n');
  console.log(`[coolify] tiles installed into ${TILES} (sha256: ${got.slice(0, 12)}…)`);
}

try {
  await ensureTiles();
} catch (err) {
  console.error('[coolify] tile bootstrap error:', err);
  process.exit(1);
}

const child = spawn(process.execPath, ['--import', 'tsx', 'server/src/main.ts'], { stdio: 'inherit' });
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => child.kill(sig));
}
child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 0);
});
