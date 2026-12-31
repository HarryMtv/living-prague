import { defineConfig, type Plugin } from 'vite-plus';
import { cpSync, createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CITY, ENGINE, cityId } from './shared/city.ts';

const repo = fileURLToPath(new URL('.', import.meta.url));
const root = join(repo, 'web');
const out = join(repo, 'dist');
const cityDir = join(repo, 'cities', CITY.id),
  cityStatic = join(cityDir, 'static');
const tiles = join(process.env.TILES_DIR ? resolve(repo, process.env.TILES_DIR) : join(root, 'public'), 'city');
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
// a plain horizon for a city that has not drawn its own skyline for the loading screen
const BOOT =
  '<svg viewBox="0 0 560 150" aria-hidden="true"><path class="ghost" pathLength="1" d="M0 128H560"/><path class="ink" pathLength="1" d="M0 128H560"/><path class="sea" d="M40 138q14-5 28 0t28 0M150 141q14-5 28 0t28 0 28 0M300 138q14-5 28 0t28 0M420 141q14-5 28 0t28 0 28 0"/></svg>';
const MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.json': 'application/json',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain',
};

// closeBundle also fires when a dev or test server closes; only a real build may write to dist/
let isBuild = false;
/** The city in use (CITY, prague when unset): its facts inlined for the browser, its words in the page, its own static files served and shipped. */
const city: Plugin = {
  name: 'city',
  config: (_, { command, mode }) => {
    isBuild = command === 'build';
    return { define: { __CITY__: mode === 'test' ? 'undefined' : JSON.stringify(CITY) } };
  },
  transformIndexHtml(html) {
    const boot = existsSync(join(cityDir, 'boot.svg')) ? readFileSync(join(cityDir, 'boot.svg'), 'utf8').trim() : BOOT;
    // what search engines and link previews read: the site and who made it, as schema.org data (%PUBLIC_URL% is filled in by the server)
    const ld = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: CITY.title,
      description: CITY.description,
      url: '%PUBLIC_URL%/',
      ...(CITY.by
        ? { author: { '@type': 'Person', name: CITY.by.name, ...(CITY.by.url ? { url: CITY.by.url } : {}) } }
        : {}),
      ...(CITY.credit !== false
        ? { isPartOf: { '@type': 'WebSite', name: ENGINE.world[0], url: ENGINE.world[1] } }
        : {}),
    }).replace(/</g, '\\u003c');
    // the same credit About gives, for a reader without scripts
    const link = (t: string, u?: string) => (u ? `<a href="${esc(u)}">${esc(t)}</a>` : esc(t)),
      on = CITY.credit !== false;
    const by = [
      CITY.by ? `By ${link(CITY.by.name, CITY.by.url)}.` : '',
      on && CITY.repo !== ENGINE.repo ? `Built on ${link(ENGINE.title, ENGINE.repo)}.` : '',
      on ? `Part of ${link(...ENGINE.world)}.` : '',
    ]
      .filter(Boolean)
      .join(' ');
    return html
      .replaceAll('%CITY_TITLE%', esc(CITY.title))
      .replaceAll('%CITY_NAME%', esc(CITY.name))
      .replaceAll('%CITY_REGION%', esc(CITY.region))
      .replaceAll('%CITY_DESC%', esc(CITY.description))
      .replaceAll('%CITY_PICTURE%', esc(CITY.text?.picture ?? CITY.title))
      .replaceAll('%CITY_LD%', () => ld)
      .replaceAll('%CITY_BY%', () => (by ? `<p>${by}</p>` : ''))
      .replaceAll('%CITY_BOOT%', boot);
  },
  configureServer(s) {
    // the baked tiles, kept gzipped on disk (past/, tours/ and wiki/ are relayed by the backend server)
    s.middlewares.use('/city', (req, res, next) => {
      if (
        /^\/(past|tours|wiki)\//.test(req.url ?? '') &&
        !/^\/(past\/maps|tours\/tours)\.json(\?|$)/.test(req.url ?? '')
      )
        return next();
      let raw = '';
      try {
        raw = decodeURIComponent((req.url ?? '').split('?')[0]);
      } catch {
        res.statusCode = 400;
        res.end();
        return;
      }
      if (raw.split(/[/\\]/).includes('..')) {
        res.statusCode = 404;
        res.end();
        return;
      }
      const rel = normalize(raw).replace(/^[/\\]+/, '');
      // local overrides in web/public/city (or TILES_DIR) win; tracked static city assets come next
      const serve = (p: string) => {
        const z = p + '.gz';
        let file = '',
          gz = false;
        try {
          if (existsSync(z) && statSync(z).isFile()) {
            file = z;
            gz = true;
          } else if (existsSync(p) && statSync(p).isFile()) file = p;
        } catch {
          return false;
        }
        if (!file) return false;
        if (gz) res.setHeader('content-encoding', 'gzip');
        res.setHeader('content-type', p.endsWith('.json') ? 'application/json' : 'application/octet-stream');
        const stream = createReadStream(file);
        stream.on('error', () => {
          if (!res.headersSent) res.statusCode = 404;
          res.end();
        });
        stream.pipe(res);
        return true;
      };
      for (const tileRoot of [tiles, join(cityStatic, 'city')]) {
        const p = normalize(join(tileRoot, rel));
        if (!rel || !p.startsWith(tileRoot)) continue;
        if (serve(p)) return;
      }
      res.statusCode = 404;
      res.end();
    });
    // the city's own pictures and film
    s.middlewares.use((req, res, next) => {
      const rel = normalize(decodeURIComponent((req.url ?? '').split('?')[0])).replace(/^([/\\])+/, ''),
        p = join(cityStatic, rel);
      if (!rel || rel.includes('..') || !p.startsWith(cityStatic) || !existsSync(p) || !statSync(p).isFile())
        return next();
      const ext = /\.[a-z0-9]+$/i.exec(p)?.[0].toLowerCase() ?? '';
      res.setHeader('content-type', MIME[ext] ?? 'application/octet-stream');
      const stream = createReadStream(p);
      stream.on('error', () => {
        if (!res.headersSent) res.statusCode = 404;
        res.end();
      });
      stream.pipe(res);
    });
  },
  closeBundle() {
    if (isBuild && existsSync(cityStatic)) cpSync(cityStatic, out, { recursive: true });
  },
};

export default defineConfig({
  root,
  publicDir: join(root, 'static'),
  build: { outDir: out, emptyOutDir: true, target: 'es2022', chunkSizeWarningLimit: 1200 },
  server: {
    port: 5173,
    host: true,
    proxy: {
      '/api': 'http://localhost:8787',
      '/city/past': 'http://localhost:8787',
      '/city/tours': 'http://localhost:8787',
      '/city/wiki': 'http://localhost:8787',
    },
  },
  plugins: [city],
  test: {
    root: repo,
    include: ['tests/**/*.test.ts', `cities/${cityId()}/tests/**/*.test.ts`],
    testTimeout: 15000,
  },
  lint: {
    options: { typeAware: true, typeCheck: true, denyWarnings: true },
    jsPlugins: [{ name: 'vite-plus', specifier: 'vite-plus/oxlint-plugin' }],
    rules: {
      'vite-plus/prefer-vite-plus-imports': 'error',
      // props are Record<string, unknown> by design
      'typescript/no-base-to-string': 'off',
      'typescript/restrict-template-expressions': 'off',
      // their fixes can change behaviour, see ADR-009
      'typescript/no-meaningless-void-operator': 'off',
      'unicorn/prefer-string-starts-ends-with': 'off',
      'unicorn/no-useless-spread': 'off',
    },
    overrides: [{ files: ['tools/dev/**'], rules: { 'no-eval': 'off', 'unicorn/no-thenable': 'off' } }],
    ignorePatterns: ['dist/**', 'web/public/**', 'data/**', '.geo/**', 'private/**', 'cities/*/bake/**'],
  },
  fmt: {
    singleQuote: true,
    semi: true,
    printWidth: 120,
    trailingComma: 'all',
    tabWidth: 2,
    ignorePatterns: [
      'dist/**',
      'web/public/**',
      'data/**',
      '.geo/**',
      'private/**',
      'cities/*/bake/**',
      'web/static/**',
      'cities/*/static/**',
      'cities/*/registry/_status.json',
      'pnpm-lock.yaml',
      '**/*.md',
      '**/*.yml',
      '**/*.yaml',
      '**/*.html',
    ],
  },
  staged: { '*.{ts,mts,js,mjs,css,json}': 'vp check --fix' },
});
