import type { ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import rehypeSanitize from 'rehype-sanitize';
import remarkGfm from 'remark-gfm';
import { isHttpUrl } from '@/lib/files';
import { cn } from '@/lib/utils';

const components: Components = {
  // Links leave the app in a new tab; anything that is not http(s) stays plain text.
  a: ({ href, children }) =>
    isHttpUrl(href) ? (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    ) : (
      <span>{children}</span>
    ),
  // Wide tables scroll inside their own frame, never the page.
  table: ({ children }) => (
    <div className="prose-table">
      <table>{children}</table>
    </div>
  ),
};

/**
 * A session's own words as Markdown: GitHub's flavour, sanitised, with no raw
 * HTML. Loaded on its own, the first time a report or a plan is read.
 */
export default function Markdown({
  text,
  className,
}: {
  text: string;
  className?: string;
}): ReactNode {
  return (
    <div className={cn('prose-report', className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeSanitize]}
        components={components}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
