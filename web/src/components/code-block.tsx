// A block of code: a line naming it with its Copy button, then the code, which scrolls inside the
// block. The code shows at once as plain text; once the block comes on screen its colours are
// asked of a worker (code-colours.ts) and laid over the same text, so nothing moves. The text is
// only ever set as text (textContent, text nodes and spans with a class per kind of token): no
// markup from a transcript reaches the page.
import { Check, Copy } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { putOnClipboard } from '@/features/terminal/clipboard';
import { type CodeLanguage, colourable, numberedLines, type Run } from '@/lib/code';
import { CODE } from '@/lib/glossary';
import { cn } from '@/lib/utils';
import { colours, knownColours, whenSeen } from './code-colours';

/** The lines as nodes; null when they do not spell the text exactly (then it stays plain). */
function nodesOf(lines: Run[][], text: string): DocumentFragment | null {
  const fragment = document.createDocumentFragment();
  let spelled = '';
  lines.forEach((runs, i) => {
    if (i > 0) {
      fragment.append('\n');
      spelled += '\n';
    }
    for (const [part, kind] of runs) {
      spelled += part;
      if (!kind) {
        fragment.append(part);
        continue;
      }
      const span = document.createElement('span');
      span.className = `tok-${kind}`;
      span.textContent = part;
      fragment.append(span);
    }
  });
  return spelled === text ? fragment : null;
}

const COPIED_MS = 1600;

/**
 * Copy on a block's line: the text as given, "Copied" for a moment (and to a screen reader),
 * named by what it copies. Shown on hover and focus (always on a touch screen), by app.css.
 */
export function CopyButton({ text, copies }: { text: string; copies: string }) {
  const [copy, setCopy] = useState<'idle' | 'copied' | 'refused'>('idle');
  // What says "Copied" to a screen reader stands on the page before its words do, or they are not
  // read; from the button's first use on, so a page of many blocks does not hold one for each.
  const [used, setUsed] = useState(false);
  const use = () => setUsed(true);
  useEffect(() => {
    if (copy === 'idle') return;
    const timer = window.setTimeout(() => setCopy('idle'), COPIED_MS);
    return () => window.clearTimeout(timer);
  }, [copy]);
  const onCopy = () => {
    void putOnClipboard(text).then((ok) => setCopy(ok ? 'copied' : 'refused'));
  };
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size={copy === 'idle' ? 'icon-xs' : 'xs'}
        className="code-copy text-muted-foreground hover:text-foreground"
        aria-label={CODE.copyWhat(copies)}
        title={CODE.copyWhat(copies)}
        data-copied={copy === 'idle' ? undefined : copy}
        onFocus={use}
        onPointerDown={use}
        onClick={onCopy}
      >
        {copy === 'copied' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        {copy === 'copied' && <span>{CODE.copied}</span>}
        {copy === 'refused' && <span>{CODE.refused}</span>}
      </Button>
      {used && (
        <span role="status" className="sr-only">
          {copy === 'copied' ? CODE.copied : copy === 'refused' ? CODE.refused : ''}
        </span>
      )}
    </>
  );
}

export interface CodeBlockProps {
  /** The text as it came: shown, coloured and copied (a numbered read's numbers apart). */
  code: string;
  language: CodeLanguage | null;
  /** The line above the code: what it is (Command, Output, a fence's language). */
  label: string;
  /** What Copy copies, for a screen reader ("the command"). */
  copies: string;
  /** A read's output: its line numbers in a gutter, never copied. */
  numbered?: boolean;
  /** No line above it: Copy stands in the corner, the label is said to a screen reader alone. */
  bare?: boolean;
  /** Limits the code's height (it scrolls inside), e.g. `max-h-80`. */
  scrollClassName?: string;
  className?: string;
}

export function CodeBlock({
  code,
  language,
  label,
  copies,
  numbered = false,
  bare = false,
  scrollClassName,
  className,
}: CodeBlockProps) {
  const read = numbered ? numberedLines(code) : null;
  const text = read?.code ?? code;
  const lang = language && colourable(text) ? language : null;
  const key = lang ? `${lang}\u0000${text}` : null;
  const known = lang ? knownColours(text, lang) : undefined;
  const [painted, setPainted] = useState<{ key: string; lines: Run[][] } | null>(null);
  const lines = painted && painted.key === key ? painted.lines : (known ?? null);

  const box = useRef<HTMLElement>(null);
  const codeRef = useRef<HTMLElement>(null);

  // On screen, and not coloured yet: ask for the colours.
  useEffect(() => {
    const element = box.current;
    if (!lang || !key || known !== undefined || !element) return;
    let current = true;
    const stop = whenSeen(element, () => {
      void colours(text, lang).then((found) => {
        if (current && found) setPainted({ key, lines: found });
      });
    });
    return () => {
      current = false;
      stop();
    };
  }, [lang, key, known, text]);

  // The text, plain or coloured, before the browser paints.
  useLayoutEffect(() => {
    const element = codeRef.current;
    if (!element) return;
    const nodes = lines ? nodesOf(lines, text) : null;
    if (nodes) element.replaceChildren(nodes);
    else element.textContent = text;
  }, [lines, text]);

  return (
    <figure
      ref={box}
      aria-label={bare ? label : undefined}
      className={cn('code-block', className)}
      data-code-block=""
      data-bare={bare ? '' : undefined}
      data-language={lang ?? undefined}
      data-coloured={lines ? '' : undefined}
    >
      {bare ? (
        <span className="code-corner">
          <CopyButton text={text} copies={copies} />
        </span>
      ) : (
        <figcaption className="code-head">
          <span>{label}</span>
          <CopyButton text={text} copies={copies} />
        </figcaption>
      )}
      <div className={cn('code-scroll', scrollClassName)}>
        <div className="code-lines">
          {read && (
            <div aria-hidden="true" className="code-gutter">
              {read.numbers.map((n) => (n === null ? '' : String(n))).join('\n')}
            </div>
          )}
          <pre>
            <code ref={codeRef} />
          </pre>
        </div>
      </div>
    </figure>
  );
}
