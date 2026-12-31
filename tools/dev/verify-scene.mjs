/**
 * Visual & WebGL2 smoke verifier for Living Prague.
 * Opens key Prague landmarks & street viewpoints in headless Chromium, asserts 0 WebGL2/GLSL/CSP/Worker errors,
 * and saves screenshots to `/tmp/living-prague-verify/` (or `OUT_DIR`) for quick visual inspection.
 *
 * Usage: pnpm run verify:scene [http://localhost:8787]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

const BASE = process.argv[2] || 'http://localhost:8787';
const OUT = process.env.OUT_DIR || path.join(os.tmpdir(), 'living-prague-verify');
fs.mkdirSync(OUT, { recursive: true });

const VIEWS = [
  { name: 'charles-bridge', hash: '#-1780,-1195,180,150,18' },
  { name: 'prague-castle', hash: '#-2665,-1708,240,30,24' },
  { name: 'old-town-square', hash: '#-1160,-1310,180,-15,24' },
  { name: 'karlovo-namesti', hash: '#-1260,150,240,0,50' },
];

// Find Playwright's cached Chromium binary even if Playwright version bumped ahead of cache
function findChromium() {
  const cacheDir = path.join(os.homedir(), 'Library/Caches/ms-playwright');
  if (fs.existsSync(cacheDir)) {
    const dirs = fs
      .readdirSync(cacheDir)
      .filter((d) => d.startsWith('chromium-'))
      .sort()
      .reverse();
    for (const d of dirs) {
      const macArm = path.join(
        cacheDir,
        d,
        'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
      );
      if (fs.existsSync(macArm)) return macArm;
      const macX64 = path.join(
        cacheDir,
        d,
        'chrome-mac/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
      );
      if (fs.existsSync(macX64)) return macX64;
    }
  }
  return undefined;
}

const executablePath = findChromium();
const browser = await chromium.launch({
  ...(executablePath ? { executablePath } : {}),
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
});

const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
const page = await ctx.newPage();
await page.addInitScript(() => sessionStorage.setItem('lb.force', '1'));

const fatal = [];
page.on('console', (m) => {
  const txt = m.text();
  if (/THREE\.WebGLProgram|GLSL|shader|Content Security Policy|GLTFLoader|worker/i.test(txt)) {
    fatal.push(`${m.type()}: ${txt}`);
  }
});
page.on('pageerror', (e) => fatal.push(`pageerror: ${e.message}`));

for (const v of VIEWS) {
  await page.goto(`${BASE}/${v.hash}`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.boot', { state: 'detached', timeout: 25000 }).catch(() => {});
  await page.waitForTimeout(2200);
  const out = path.join(OUT, `${v.name}.png`);
  await page.screenshot({ path: out });
  console.log(`saved ${out}`);
}

await browser.close();

if (fatal.length) {
  console.error('Fatal WebGL/GLSL/CSP/Worker errors detected:\n' + fatal.join('\n'));
  process.exit(1);
}
console.log(`OK — ${VIEWS.length} viewpoints verified with 0 WebGL/GLSL/CSP/Worker errors.`);
