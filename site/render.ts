// A page's Markdown as static HTML, by the renderer the app's Guide uses (react-markdown with GitHub's
// tables), so both read a page the same way. The packages are the web app's own (web/package.json).
import { join, resolve } from 'node:path';
import { anchorsOf, escapeHtml, type LinkWorld, siteLink } from './lib.ts';

const web = resolve(import.meta.dir, '../web');
const load = (name: string) => import(Bun.resolveSync(name, web));

const { createElement: h, isValidElement } = await load('react');
const { renderToStaticMarkup } = await load('react-dom/server');
const { default: Markdown } = await load('react-markdown');
const { default: gfm } = await load('remark-gfm');

type Props = Record<string, unknown> & { children?: unknown; node?: unknown };

function wordsOf(node: unknown): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(wordsOf).join('');
  if (isValidElement(node)) return wordsOf((node as { props: Props }).props.children);
  return '';
}

export interface Rendered {
  html: string;
  /** The `##` and `###` headings with their anchors, for the page's contents. */
  parts: { level: number; text: string; id: string }[];
  /** Links that lead nowhere: the build fails on any. */
  problems: string[];
}

/** `from` is a guide page's id, or null for the changelog. */
export function render(
  from: string | null,
  body: string,
  headings: readonly { level: number; text: string }[],
  world: LinkWorld,
): Rendered {
  const ids = anchorsOf(headings.map((one) => one.text));
  const parts: Rendered['parts'] = [];
  const problems: string[] = [];
  let at = 0;

  const heading = (level: number) => (props: Props) => {
    const text = wordsOf(props.children);
    const id = ids[at++];
    if (!id) problems.push(`a heading the index does not know: ${text}`);
    parts.push({ level, text, id: id ?? '' });
    return h(
      `h${level}`,
      { id },
      h('a', { href: `#${id}`, className: 'anchor' }, props.children),
    );
  };

  const components = {
    h2: heading(2),
    h3: heading(3),
    a: ({ href = '', children }: Props & { href?: string }) => {
      const link = siteLink(from, href, world);
      if ('problem' in link) {
        problems.push(link.problem);
        return children;
      }
      if ('place' in link) return h('span', null, children, ` (${link.place})`);
      return h('a', { href: link.to, ...(link.outside ? { rel: 'noopener' } : {}) }, children);
    },
    pre: ({ children }: Props) =>
      h(
        'div',
        { className: 'code' },
        h('pre', { tabIndex: 0 }, children),
        h('button', { type: 'button', className: 'copy', 'data-copy': '' }, 'Copy'),
      ),
    table: ({ children }: Props) =>
      h(
        'div',
        { className: 'table', tabIndex: 0, role: 'region', 'aria-label': 'Table' },
        h('table', null, children),
      ),
    th: ({ children, style }: Props) => h('th', { scope: 'col', style }, children),
  };

  const html = renderToStaticMarkup(
    h(Markdown, { remarkPlugins: [gfm], components }, body),
  ) as string;
  return { html, parts, problems };
}

export const repositoryRoot = resolve(import.meta.dir, '..');
export const inRoot = (...path: string[]) => join(repositoryRoot, ...path);
export { escapeHtml };
