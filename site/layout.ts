// The frame every page of the docs site stands in: head, bar, foot, search and the theme's switch.
import {
  editUrl,
  escapeHtml as e,
  LICENSE_NAME,
  LICENSE_URL,
  ORIGIN,
  type SideSection,
  SOURCE,
} from './lib.ts';

/** Set before the first paint, so a reader's own choice never flashes the other one. */
export const THEME_SCRIPT =
  "try{var t=localStorage.getItem('theme');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t}catch{}";

export interface Assets {
  css: string;
  js: string;
  /** The typeface, asked for before the styles name it. */
  font: string;
}

/** The app's mark, as web/public/favicon.svg draws it. */
export const MARK =
  '<svg class="mark" viewBox="0 0 32 32" width="24" height="24" aria-hidden="true"><path class="mark-tile" d="M25 0C29 0 32 3 32 7V25C32 29 29 32 25 32H7C3 32 0 29 0 25V7C0 3 3 0 7 0Z"/><path d="M7 0H12.4L16 13.4L19.6 0H25L18 26H14Z" fill="#fff"/></svg>';

const icon = (path: string) =>
  `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
const SEARCH = icon('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.8-3.8"/>');
const SUN = icon(
  '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
);
const MENU = icon('<path d="M4 7h16M4 12h16M4 17h16"/>');

export interface PageParts {
  title: string;
  description: string;
  /** Its address on the site, with both slashes. */
  path: string;
  main: string;
  assets: Assets;
  kind: 'home' | 'guide' | 'changelog' | 'lost';
}

const licence = () =>
  LICENSE_NAME
    ? `<p>Source available under the <a href="${LICENSE_URL}" rel="noopener">${e(LICENSE_NAME)}</a>: free for non-commercial use.</p>`
    : '';

/** The one picture of the site that is not Vitrine's own. */
const CREDIT =
  '<p>Photograph of the glass cases: Hendrik Jonker, Museum De Lakenhal in Leiden, 1939, public domain, via <a href="https://commons.wikimedia.org/?curid=98640410" rel="noopener">Wikimedia Commons</a>.</p>';

export function layout({ title, description, path, main, assets, kind }: PageParts): string {
  const full = kind === 'home' ? title : `${title} - Vitrine`;
  const here = (name: PageParts['kind']) => (kind === name ? ' aria-current="page"' : '');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(full)}</title>
<meta name="description" content="${e(description)}">
${
  kind === 'lost'
    ? '<meta name="robots" content="noindex">'
    : `<link rel="canonical" href="${ORIGIN}${path}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Vitrine">
<meta property="og:title" content="${e(full)}">
<meta property="og:description" content="${e(description)}">
<meta property="og:url" content="${ORIGIN}${path}">
<meta property="og:image" content="${ORIGIN}/og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Vitrine: your Claude Code sessions, on view">
<meta name="twitter:card" content="summary_large_image">`
}
<meta name="color-scheme" content="light dark">
<meta name="theme-color" media="(prefers-color-scheme: light)" content="#ffffff">
<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#1c1c1e">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<script>${THEME_SCRIPT}</script>
<link rel="preload" href="${assets.font}" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${assets.css}">
<script type="module" src="${assets.js}"></script>
</head>
<body class="${kind}">
<a class="skip" href="#main">Skip to the text</a>
<header class="bar">
<a class="brand" href="/"${here('home')}>${MARK}<span>Vitrine</span></a>
<nav aria-label="Site">
<a href="/guide/"${here('guide')}>Guide</a>
<a href="/changelog/"${here('changelog')}>Changelog</a>
<a href="${SOURCE}" rel="noopener">Source</a>
</nav>
<button type="button" class="find" data-search aria-haspopup="dialog" hidden>${SEARCH}<span>Search</span><kbd>/</kbd></button>
<button type="button" class="theme" data-theme-switch aria-label="Switch between light and dark" title="Switch between light and dark" hidden>${SUN}</button>
<a class="button" href="/#install">Install</a>
</header>
${main}
<footer class="foot">
<div><nav aria-label="Foot"><a href="/#install">Install</a><a href="/guide/start/start-here/">Start here</a><a href="/guide/">Guide</a><a href="/changelog/">Changelog</a><a href="${SOURCE}" rel="noopener">Source on GitHub</a></nav>
<div>${licence()}
<p>Not affiliated with Anthropic. Claude and Claude Code are Anthropic’s products.</p>
${kind === 'home' ? `${CREDIT}\n` : ''}</div></div>
<span class="name" aria-hidden="true">Vitrine</span>
</footer>
<dialog class="search" aria-label="Search the guide">
<form method="dialog" role="search"><label>${SEARCH}<span class="hidden">Search the guide</span><input type="search" name="q" autocomplete="off" spellcheck="false" placeholder="Search the guide" role="combobox" aria-expanded="false" aria-controls="hits" aria-autocomplete="list"></label><button type="submit" value="close">Close</button></form>
<ul id="hits" role="listbox" aria-label="Results"></ul>
<p class="none" role="status"></p>
</dialog>
</body>
</html>
`;
}

function tree(side: SideSection[]): string {
  return side
    .map(
      ({ section, open, pages }) =>
        `<details${open ? ' open' : ''}><summary>${e(section)}</summary><ul>${pages
          .map(
            (p) =>
              `<li><a href="${p.url}"${p.here ? ' aria-current="page"' : ''}>${e(p.title)}</a></li>`,
          )
          .join('')}</ul></details>`,
    )
    .join('\n');
}

interface Beside {
  title: string;
  url: string;
}

export interface GuideParts {
  id: string;
  title: string;
  section: string;
  summary: string;
  html: string;
  parts: { level: number; text: string; id: string }[];
  side: SideSection[];
  previous: Beside | null;
  next: Beside | null;
}

/** "On this page": the headings, for a page that has two or more. */
export function contents(parts: GuideParts['parts'], folded = false): string {
  if (parts.length < 2) return '';
  const list = `<ul>${parts
    .map((p) => `<li class="l${p.level}"><a href="#${p.id}">${e(p.text.replace(/[*`]/g, ''))}</a></li>`)
    .join('')}</ul>`;
  return folded
    ? `<nav class="contents inline" aria-label="On this page"><details><summary>On this page</summary>${list}</details></nav>`
    : `<nav class="contents" aria-label="On this page"><p>On this page</p>${list}</nav>`;
}

export function guideMain(page: GuideParts): string {
  const beside = (one: Beside | null, word: string, rel: string) =>
    one ? `<a href="${one.url}" rel="${rel}"><span>${word}</span>${e(one.title)}</a>` : '<span></span>';
  return `<div class="docs">
<nav class="side" id="side" aria-label="Guide"><a class="all" href="/guide/">All pages</a>
${tree(page.side)}</nav>
<main id="main" tabindex="-1">
<p class="where"><a href="/guide/" data-menu aria-controls="side">${MENU}All pages</a>${page.section === page.title ? '' : `<span>${e(page.section)}</span>`}</p>
<article>
<h1>${e(page.title)}</h1>
<p class="lead">${e(page.summary)}</p>
${contents(page.parts, true)}
${page.html}
</article>
<p class="edit"><a href="${editUrl(page.id)}" rel="noopener">Edit this page</a></p>
<nav class="beside" aria-label="Previous and next page">${beside(page.previous, 'Previous', 'prev')}${beside(page.next, 'Next', 'next')}</nav>
</main>
${contents(page.parts)}
</div>`;
}

export function guideHome(side: SideSection[], summaries: ReadonlyMap<string, string>): string {
  return `<main id="main" class="index" tabindex="-1">
<h1>The guide</h1>
<p class="lead">How to do things in Vitrine, one task a page. The same pages are in the app, under Guide.</p>
${side
  .map(
    ({ section, pages }) => `<section><h2>${e(section)}</h2><ul>${pages
      .map(
        (p) =>
          `<li><a href="${p.url}">${e(p.title)}</a><p>${e(summaries.get(p.id) ?? '')}</p></li>`,
      )
      .join('')}</ul></section>`,
  )
  .join('\n')}
</main>`;
}

export function changelogMain(html: string, parts: GuideParts['parts']): string {
  return `<div class="docs changelog">
<main id="main" tabindex="-1"><article>
<h1>Changelog</h1>
${html}
</article></main>
${contents(parts.filter((p) => p.level === 2))}
</div>`;
}

export const lostMain = `<main id="main" class="lost" tabindex="-1">
<h1>This page is not here</h1>
<p class="lead">The address may be old, or have a letter too many. Every page of the guide is listed in one place.</p>
<p><a class="button" href="/guide/">Open the guide</a></p>
</main>`;
