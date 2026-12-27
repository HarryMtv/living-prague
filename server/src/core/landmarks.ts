import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './load.ts';

interface LandmarkSourceEntry {
  id: string;
  file: string;
  sourceUrl?: string;
  [k: string]: unknown;
}

/**
 * Ensures `<tilesDir>/landmarks/manifest.json` and any missing `.glb` files listed in
 * `cities/<cityId>/landmarks.json` are present on disk, downloading missing models automatically
 * from their `sourceUrl` (e.g. on a fresh production deploy where `web/public/` is gitignored).
 */
export async function syncLandmarks(
  tilesPath: string,
  cityId: string,
  onFileReady?: (absPath: string) => void,
): Promise<{ total: number; downloaded: number; failed: number }> {
  const srcPath = join(ROOT, 'cities', cityId, 'landmarks.json');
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

  // Always keep `<tilesDir>/landmarks/manifest.json` synced with the tracked city manifest
  const manifestPath = join(outDir, 'manifest.json');
  const publicManifest = JSON.stringify(
    { landmarks: entries.map(({ sourceUrl: _omit, ...rest }) => rest) },
    null,
    2,
  ) + '\n';
  const prev = existsSync(manifestPath) ? readFileSync(manifestPath, 'utf8') : '';
  if (prev !== publicManifest) {
    writeFileSync(manifestPath, publicManifest, 'utf8');
    onFileReady?.(manifestPath);
  }

  let downloaded = 0;
  let failed = 0;
  for (const item of entries) {
    if (!item.file || !item.sourceUrl) continue;
    const dst = join(outDir, item.file);
    try {
      if (existsSync(dst) && statSync(dst).size > 12) continue;
    } catch { /* fall through and download */ }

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

  if (downloaded || failed) {
    console.log(`landmarks sync (${cityId}): ${downloaded} downloaded, ${failed} failed (${entries.length} total)`);
  }
  return { total: entries.length, downloaded, failed };
}
