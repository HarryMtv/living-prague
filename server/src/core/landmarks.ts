import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { ROOT } from './load.ts';

interface LandmarkSourceEntry {
  id: string;
  file: string;
  sourceUrl?: string;
  local?: boolean;
  [k: string]: unknown;
}

/**
 * Ensures `<tilesDir>/landmarks/manifest.json` and any missing `.glb` files listed in
 * `cities/<cityId>/landmarks.json` are present on disk, copying local bundled models from
 * `cities/<cityId>/static/landmarks/` (first, without waiting on network) or downloading
 * remote models from their `sourceUrl` (e.g. on a fresh production deploy where `web/public/` is gitignored).
 */
export async function syncLandmarks(
  tilesPath: string,
  cityId: string,
  onFileReady?: (absPath: string) => void,
  rootDir = ROOT,
): Promise<{ total: number; downloaded: number; failed: number }> {
  const srcPath = join(rootDir, 'cities', cityId, 'landmarks.json');
  if (!existsSync(srcPath)) return { total: 0, downloaded: 0, failed: 0 };

  let entries: LandmarkSourceEntry[];
  try {
    const raw = JSON.parse(readFileSync(srcPath, 'utf8'));
    entries = Array.isArray(raw) ? raw : (raw?.landmarks ?? []);
  } catch (e) {
    console.error('landmarks.json parse error:', e);
    return { total: 0, downloaded: 0, failed: 0 };
  }
  if (!entries.length) return { total: 0, downloaded: 0, failed: 0 };

  const outDir = join(tilesPath, 'landmarks');
  mkdirSync(outDir, { recursive: true });

  let downloaded = 0;
  let failed = 0;

  const manifestPath = join(outDir, 'manifest.json');
  const writeManifest = () => {
    const publicManifest =
      JSON.stringify(
        {
          landmarks: entries.map(({ sourceUrl: _omitUrl, local: _omitLocal, ...rest }) => {
            if (!rest.file || basename(rest.file) !== rest.file) return rest;
            const p = join(outDir, rest.file);
            if (!existsSync(p)) return rest;
            try {
              const v = createHash('sha256').update(readFileSync(p)).digest('hex').slice(0, 8);
              return { ...rest, v };
            } catch {
              return rest;
            }
          }),
        },
        null,
        2,
      ) + '\n';
    const prev = existsSync(manifestPath) ? readFileSync(manifestPath, 'utf8') : '';
    if (prev !== publicManifest) {
      writeFileSync(manifestPath, publicManifest, 'utf8');
      onFileReady?.(manifestPath);
    }
  };

  // Pass 1: copy all bundled local models first and publish manifest immediately (no 404s or network stall)
  for (const item of entries) {
    if (!item.local || !item.file || basename(item.file) !== item.file) continue;
    const dst = join(outDir, item.file);
    const localSrc = join(rootDir, 'cities', cityId, 'static', 'landmarks', item.file);
    try {
      const srcStat = statSync(localSrc);
      const dstStat = existsSync(dst) ? statSync(dst) : null;
      if (!dstStat || dstStat.size !== srcStat.size || srcStat.mtimeMs > dstStat.mtimeMs) {
        const buf = readFileSync(localSrc);
        if (buf.length < 12 || buf.readUInt32LE(0) !== 0x46546c67) {
          throw new Error('invalid glTF binary header');
        }
        const tmp = dst + '.part';
        writeFileSync(tmp, buf);
        renameSync(tmp, dst);
        onFileReady?.(dst);
        downloaded++;
      }
    } catch (e) {
      failed++;
      console.warn(`landmark local copy failed (${item.id}):`, e instanceof Error ? e.message : e);
    }
  }
  writeManifest();

  // Pass 2: download any missing remote models and refresh manifest hashes if any arrived
  const beforeRemote = downloaded;
  for (const item of entries) {
    if (item.local || !item.file || !item.sourceUrl || basename(item.file) !== item.file) continue;
    const dst = join(outDir, item.file);
    try {
      if (existsSync(dst) && statSync(dst).size > 12) continue;
    } catch {
      /* fall through and download */
    }

    try {
      const res = await fetch(item.sourceUrl, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 12 || buf.readUInt32LE(0) !== 0x46546c67) {
        throw new Error('invalid glTF binary header');
      }
      const tmp = dst + '.part';
      writeFileSync(tmp, buf);
      renameSync(tmp, dst);
      onFileReady?.(dst);
      downloaded++;
    } catch (e) {
      failed++;
      console.warn(`landmark download failed (${item.id}):`, e instanceof Error ? e.message : e);
    }
  }
  if (downloaded > beforeRemote) writeManifest();

  if (downloaded || failed) {
    console.log(`landmarks sync (${cityId}): ${downloaded} downloaded, ${failed} failed (${entries.length} total)`);
  }
  return { total: entries.length, downloaded, failed };
}
