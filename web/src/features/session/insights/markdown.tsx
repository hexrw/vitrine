import { createContext, type ReactNode, useContext, useMemo } from 'react';
import ReactMarkdown, { type Components, type ExtraProps } from 'react-markdown';
import rehypeSanitize from 'rehype-sanitize';
import remarkGfm from 'remark-gfm';
import { CodeBlock } from '@/components/code-block';
import { OutLink } from '@/components/out-link';
import { viewer } from '@/features/remote/caller';
import { languageOfTag } from '@/lib/code';
import { hardBreaks } from '@/lib/conversation';
import { hostOf, isHttpUrl, ownPicture } from '@/lib/files';
import { CODE, PICTURE } from '@/lib/glossary';
import { cn } from '@/lib/utils';

type MdElement = NonNullable<ExtraProps['node']>;
type MdContent = MdElement['children'][number];

/** The text a node holds. */
const textOf = (node: MdContent): string =>
  node.type === 'text'
    ? node.value
    : node.type === 'element'
      ? node.children.map(textOf).join('')
      : '';

/** A fence's code element and its tag (`language-ts`, as the sanitiser lets it through). */
function fenceOf(node: MdElement | undefined): { text: string; tag: string | null } | null {
  const code = node?.children.find(
    (c): c is MdElement => c.type === 'element' && c.tagName === 'code',
  );
  if (!code) return null;
  const classes = code.properties.className;
  const tag = (Array.isArray(classes) ? classes : [])
    .map(String)
    .find((c) => c.startsWith('language-'))
    ?.slice('language-'.length);
  // A fence's text ends with the line break before its closing fence.
  return { text: code.children.map(textOf).join('').replace(/\n$/, ''), tag: tag ?? null };
}

/** Inside a link: a picture there is the link's own words, with no link of its own. */
const InLink = createContext(false);

/** A link's words, a picture among them. */
const Linked = ({ url, children }: { url: string; children: ReactNode }) => (
  <InLink.Provider value={true}>
    <OutLink url={url}>{children}</OutLink>
  </InLink.Provider>
);

/**
 * A picture: drawn when this server keeps it (lib/files.ts, ownPicture). One from elsewhere is its
 * words and a link, so what a session wrote asks nothing of another server as it is read; the
 * page's Content-Security-Policy (src/server/app.ts) refuses the same.
 */
function Picture({ src, alt }: { src: unknown; alt: string | undefined }) {
  const inLink = useContext(InLink);
  const given = typeof src === 'string' ? src : null;
  const own = ownPicture(given, viewer());
  if (own) return <img src={own} alt={alt ?? ''} loading="lazy" />;
  const words = alt?.trim() || PICTURE.unnamed;
  if (inLink || !isHttpUrl(given)) return <span>{words}</span>;
  return (
    <span data-picture-elsewhere>
      {words} (<OutLink url={given}>{PICTURE.at(hostOf(given))}</OutLink>)
    </span>
  );
}

const components: Components = {
  img: ({ src, alt }) => <Picture src={src} alt={alt} />,
  // Links leave the app in a new tab, this Vitrine's own and the Mac's as OutLink says; anything
  // that is not http(s) stays plain text.
  a: ({ href, children }) =>
    isHttpUrl(href) ? <Linked url={href}>{children}</Linked> : <span>{children}</span>,
  // Wide tables scroll inside their own frame, never the page.
  table: ({ children }) => (
    <div className="prose-table">
      <table>{children}</table>
    </div>
  ),
  // A fence: coloured by its tag, with Copy; its text is set as text, never as markup.
  pre: ({ node, children }) => {
    const fence = fenceOf(node);
    if (!fence) return <pre>{children}</pre>;
    return (
      <CodeBlock
        code={fence.text}
        language={languageOfTag(fence.tag)}
        label={fence.tag ?? CODE.code}
        copies={CODE.theCode}
        scrollClassName="max-h-[32rem]"
      />
    );
  },
};

/**
 * A session's own words as Markdown: GitHub's flavour, sanitised, with no raw
 * HTML. Loaded on its own, the first time a report or a plan is read. `link` may draw a link that
 * is not a web address (the guide's, to its other pages); null leaves it plain text.
 */
export default function Markdown({
  text,
  className,
  link,
}: {
  text: string;
  className?: string;
  link?: (href: string, children: ReactNode) => ReactNode;
}): ReactNode {
  const drawn = useMemo<Components>(
    () =>
      link
        ? {
            ...components,
            a: ({ href, children }) =>
              isHttpUrl(href) ? (
                <Linked url={href}>{children}</Linked>
              ) : (
                (link(href ?? '', children) ?? <span>{children}</span>)
              ),
          }
        : components,
    [link],
  );
  return (
    <div className={cn('prose-report', className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeSanitize]}
        components={drawn}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}

/**
 * Claude's reply in a conversation, a session's chat or the Master page: the same Markdown, its
 * single line breaks kept as written, at the chat's reading measure. Text still streaming in
 * renders the same way, an open fence as code up to the end.
 */
export function ReplyMarkdown({ text }: { text: string }): ReactNode {
  return <Markdown text={hardBreaks(text)} className="chat-prose" />;
}
