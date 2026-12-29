// A diff as the chat and its cards draw it: lines in one column of numbers, their sign, the code.
// Added and removed lines stand on a pale green and red, which the sign says too; the code takes
// the code theme's colours from the same worker as a block of code (code-colours.ts), laid over
// the same text, so nothing moves as they come. The text is only ever set as text.
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { type CodeLanguage, colourable, languageOfFile, type Run } from '@/lib/code';
import { type DiffKind, type DiffLine, runsPerLine, sidesOf } from '@/lib/diff-lines';
import { colours, whenSeen } from './code-colours';

const SIGN: Record<DiffKind, string> = { add: '+', del: '-', same: ' ', gap: '' };

type Coloured = [Run[][] | null, Run[][] | null];

export function DiffLines({
  lines,
  path,
  wrap = false,
  numbers = true,
  onDrawn,
}: {
  lines: readonly DiffLine[];
  /** The file, for its language. */
  path: string;
  /** Long lines go on under themselves, for where all of it must be in view. */
  wrap?: boolean;
  /** Off where the numbers are not the file's (an edit only asked for). */
  numbers?: boolean;
  /** Told once the lines stand on the page. */
  onDrawn?: () => void;
}) {
  const lang: CodeLanguage | null = languageOfFile(path);
  const { was, now } = sidesOf(lines);
  const key = lang ? `${lang}\u0000${was}\u0000${now}` : null;
  const [painted, setPainted] = useState<{ key: string; sides: Coloured } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = box.current;
    if (!lang || !key || !element) return;
    let current = true;
    const side = (text: string) =>
      text && colourable(text) ? colours(text, lang) : Promise.resolve(null);
    const stop = whenSeen(element, () => {
      void Promise.all([side(was), side(now)]).then((sides) => {
        if (current) setPainted({ key, sides });
      });
    });
    return () => {
      current = false;
      stop();
    };
  }, [lang, key, was, now]);
  useEffect(() => onDrawn?.(), [onDrawn]);

  const [inWas, inNow]: Coloured = painted?.key === key && painted ? painted.sides : [null, null];
  const runs = runsPerLine(lines, inWas, inNow);
  const widest = Math.max(2, ...lines.map((line) => String(line.n ?? '').length));
  return (
    <div
      ref={box}
      className="diff-lines"
      data-diff-lines=""
      data-wrap={wrap ? '' : undefined}
      data-plain={numbers ? undefined : ''}
      style={{ '--diff-digits': widest } as CSSProperties}
    >
      {lines.map((line, i) => (
        <div
          // biome-ignore lint/suspicious/noArrayIndexKey: a diff's lines never move
          key={i}
          className="diff-line"
          data-kind={line.kind}
        >
          {numbers && (
            <span aria-hidden="true" className="diff-n">
              {line.n ?? '⋯'}
            </span>
          )}
          <span className="diff-sign">{SIGN[line.kind]}</span>
          <code>
            {runs[i]?.map(([text, kind], n) =>
              kind ? (
                // biome-ignore lint/suspicious/noArrayIndexKey: a line's runs never move
                <span key={n} className={`tok-${kind}`}>
                  {text}
                </span>
              ) : (
                text
              ),
            ) ?? line.text}
          </code>
        </div>
      ))}
    </div>
  );
}
