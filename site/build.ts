#!/usr/bin/env bun
// Builds the docs site, https://vitrine.hexrw.com, into site/dist: plain files, no server. The guide's
// pages come from guide/ as the app's own Guide reads them, the changelog from CHANGELOG.md, the
// colours from the app's stylesheet. A link that leads nowhere fails the build.
//
//   scripts/pinned-bun site/build.ts
import { cp, mkdir, readdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { guideIndex, headingsOf } from '../src/core/guide.ts';
import { landing } from './landing.ts';
import {
  anchorsOf,
  type LinkWorld,
  neighbours,
  ORIGIN,
  pageUrl,
  plainWords,
  sidebarOf,
  tokensOf,
} from './lib.ts';
import {
  type Assets,
  changelogMain,
  guideHome,
  guideMain,
  layout,
  lostMain,
  type PageParts,
  THEME_SCRIPT,
} from './layout.ts';
import { inRoot, render } from './render.ts';

const out = inRoot('site/dist');
const problems: string[] = [];
const text = (path: string) => Bun.file(inRoot(path)).text();
const sha = (data: string | ArrayBuffer, how: 'hex' | 'base64' = 'hex') =>
  new Bun.CryptoHasher('sha256').update(data).digest(how);

/** Writes under assets/ with its contents' mark in the name, so a browser may keep it for good. */
async function asset(name: string, data: string | ArrayBuffer): Promise<string> {
  const dot = name.lastIndexOf('.');
  const path = `/assets/${name.slice(0, dot)}.${sha(data).slice(0, 10)}${name.slice(dot)}`;
  await Bun.write(out + path, data);
  return path;
}

await rm(out, { recursive: true, force: true });
await mkdir(`${out}/assets`, { recursive: true });

// ------------------------------------------------------------------ what is read

const index = guideIndex(inRoot('guide'), 'Mac');
for (const p of index.problems) problems.push(`${p.file}: ${p.problem}`);
const changelog = (await text('CHANGELOG.md')).replace(/^# .*\n/, '');
const changes = headingsOf(changelog);
const world: LinkWorld = {
  index,
  changelog: anchorsOf(changes.map((h) => h.text)),
  inRepository: (path) => existsSync(inRoot(path)),
};

// ------------------------------------------------------------------ styles, script, pictures

const appCss = await text('web/src/styles/app.css');
const light = tokensOf(appCss, ':root');
const darkTokens = tokensOf(appCss, ':root.dark');
if (light.size < 50 || darkTokens.size < 30) problems.push('the app’s colours were not found');
const siteCss = await text('site/site.css');
/** Only the tokens the site's styles name, and those these name. */
const used = new Set<string>();
const want = (css: string) => {
  for (const m of css.matchAll(/var\((--[\w-]+)/g)) {
    const name = m[1];
    if (!name || used.has(name) || !light.has(name)) continue;
    used.add(name);
    want(`${light.get(name)} ${darkTokens.get(name) ?? ''}`);
  }
};
want(siteCss);
const block = (tokens: Map<string, string>) =>
  [...tokens]
    .filter(([name]) => used.has(name))
    .map(([name, value]) => `${name}:${value}`)
    .join(';');

const font = async (name: string, path: string) =>
  asset(name, await Bun.file(inRoot(path)).arrayBuffer());
const sans = await font('schibsted-grotesk.woff2', 'site/fonts/schibsted-grotesk-latin.woff2');
const mono = await font(
  'plex-mono.woff2',
  'web/node_modules/@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2',
);
const css = `@font-face{font-family:"Schibsted Grotesk";font-weight:400 900;font-display:swap;src:url(${sans}) format("woff2")}
@font-face{font-family:"IBM Plex Mono";font-weight:400;font-display:swap;src:url(${mono}) format("woff2")}
:root{color-scheme:light;${block(light)}}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){color-scheme:dark;${block(darkTokens)}}}
:root[data-theme=dark]{color-scheme:dark;${block(darkTokens)}}
${siteCss
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/\n\s*/g, '\n')
  .trim()}
`;

const bundle = await Bun.build({
  entrypoints: [inRoot('site/client.ts')],
  target: 'browser',
  minify: true,
  plugins: [
    {
      // The guide's search runs in the browser; what the same file reads from the disk does not.
      name: 'no-disk',
      setup(build) {
        build.onResolve({ filter: /^node:|\/(?:paths|say)\.ts$/ }, (args) => ({
          path: args.path,
          namespace: 'no-disk',
        }));
        build.onLoad({ filter: /./, namespace: 'no-disk' }, () => ({
          contents:
            'const no = () => { throw new Error("no disk here"); }; export { no as readdirSync, no as readFileSync, no as statSync, no as join, no as relative, no as resolve, no as rootDir }; export const sep = "/", COMPUTER_WORD = "Mac";',
          loader: 'js',
        }));
      },
    },
  ],
});
const script = await bundle.outputs[0]?.text();
if (!script) throw new Error('the script did not build');

const assets: Assets = {
  css: await asset('site.css', css),
  js: await asset('site.js', script),
  font: sans,
};

const pictures = new Map<string, string>();
for (const name of (await readdir(inRoot('site/pictures')).catch(() => [])).sort()) {
  if (!/\.(?:webp|avif|mp4)$/.test(name)) continue;
  const data = await Bun.file(inRoot('site/pictures', name)).arrayBuffer();
  pictures.set(name, await asset(name, data));
}
for (const name of ['favicon.svg', 'apple-touch-icon.png']) {
  await cp(inRoot('web/public', name), `${out}/${name}`);
}
if (existsSync(inRoot('site/pictures/og.png'))) {
  await cp(inRoot('site/pictures/og.png'), `${out}/og.png`);
}

// ------------------------------------------------------------------ the pages

const addresses: string[] = [];
async function page(parts: Omit<PageParts, 'assets'>, file = `${parts.path}index.html`) {
  if (parts.kind !== 'lost') addresses.push(parts.path);
  await Bun.write(out + file, layout({ ...parts, assets }));
}

const version = /^## (\d+\.\d+\.\d+)/m.exec(changelog)?.[1] ?? '';
await page({
  kind: 'home',
  path: '/',
  title: 'Vitrine: your Claude Code sessions, on view',
  description:
    'Vitrine is a page on your own computer that runs your Claude Code sessions, shows what each one did, and brings you their questions.',
  main: landing({ index, pictures, version, problems }),
});

await page({
  kind: 'guide',
  path: '/guide/',
  title: 'The guide',
  description: 'How to do things in Vitrine, one task a page.',
  main: guideHome(
    sidebarOf(index, null),
    new Map(index.pages.map((p) => [p.id, plainWords(p.summary)])),
  ),
});

for (const one of index.pages) {
  const { html, parts, problems: found } = render(one.id, one.body, one.headings, world);
  for (const p of found) problems.push(`guide/${one.id}.md: ${p}`);
  const { previous, next } = neighbours(index, one.id);
  const beside = (p: typeof previous) => (p ? { title: p.title, url: pageUrl(p.id) } : null);
  await page({
    kind: 'guide',
    path: pageUrl(one.id),
    title: one.title,
    description: plainWords(one.summary),
    main: guideMain({
      id: one.id,
      title: one.title,
      section: one.section,
      summary: plainWords(one.summary),
      html,
      parts,
      side: sidebarOf(index, one.id),
      previous: beside(previous),
      next: beside(next),
    }),
  });
}

const log = render(null, changelog, changes, world);
for (const p of log.problems) problems.push(`CHANGELOG.md: ${p}`);
await page({
  kind: 'changelog',
  path: '/changelog/',
  title: 'Changelog',
  description: 'What changed in each version of Vitrine.',
  main: changelogMain(log.html, log.parts),
});
await page(
  {
    kind: 'lost',
    path: '/404/',
    title: 'Page not found',
    description: 'There is no page at this address.',
    main: lostMain,
  },
  '/404.html',
);

// ------------------------------------------------------------------ the search, and what hosts read

/** Links as their words: the addresses in them would only weigh the index down. */
const searched = (body: string) => body.replace(/\]\([^)\s]*\)/g, ']').replace(/[[\]]/g, '');
await Bun.write(
  `${out}/search.json`,
  JSON.stringify([
    ...index.pages.map(({ id, title, summary, section, order, keywords, body }) => ({
      id,
      title,
      summary: plainWords(summary),
      section,
      order,
      keywords,
      body: searched(body),
    })),
    {
      id: 'changelog',
      title: 'Changelog',
      summary: 'What changed in each version of Vitrine.',
      section: 'Changelog',
      order: 1_000_000,
      keywords: ['changelog', 'release notes', 'new version'],
      body: searched(changelog),
    },
  ]),
);
await Bun.write(
  `${out}/sitemap.xml`,
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${addresses
    .map((a) => `<url><loc>${ORIGIN}${a}</loc></url>`)
    .join('\n')}\n</urlset>\n`,
);
await Bun.write(`${out}/robots.txt`, `User-agent: *\nAllow: /\n\nSitemap: ${ORIGIN}/sitemap.xml\n`);
await Bun.write(
  `${out}/_headers`,
  `/*
  Content-Security-Policy: default-src 'none'; script-src 'self' 'sha256-${sha(THEME_SCRIPT, 'base64')}'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=()

/assets/*
  Cache-Control: public, max-age=31536000, immutable
`,
);

// ------------------------------------------------------------------ every link of what was built

const has = (path: string) => existsSync(out + (path.endsWith('/') ? `${path}index.html` : path));
const ids = new Map<string, Set<string>>();
const idsOf = async (path: string) => {
  const held = ids.get(path);
  if (held) return held;
  const html = await Bun.file(`${out}${path}index.html`).text();
  const found = new Set([...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1] ?? ''));
  ids.set(path, found);
  return found;
};
for (const at of addresses) {
  const html = await Bun.file(`${out}${at}index.html`).text();
  for (const m of html.matchAll(/ (?:href|src|poster|data-clip)="([^"]*)"/g)) {
    const address = m[1] ?? '';
    if (/^(?:https?:|mailto:|data:)/.test(address)) continue;
    const [path = '', part] = address.split('#', 2);
    const to = path || at;
    if (!has(to)) problems.push(`${at}: nothing at ${address}`);
    else if (part && to.endsWith('/') && !(await idsOf(to)).has(decodeURI(part))) {
      problems.push(`${at}: no part ${address}`);
    }
  }
}

if (problems.length > 0) {
  console.error(`The site was not built right:\n${problems.map((p) => `- ${p}`).join('\n')}`);
  process.exit(1);
}
let weight = 0;
for (const path of ['/index.html', assets.css, assets.js]) {
  weight += Bun.gzipSync(await Bun.file(out + path).bytes()).length;
}
console.log(
  `site/dist: ${addresses.length} pages, every link leads somewhere; the first page is ${(weight / 1000).toFixed(1)} kB gzipped, without fonts and pictures`,
);
