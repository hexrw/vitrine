// What a session shows on its card of the map from near: its newest messages, drawn by the chat's own
// rows with every call as one line, or the last rows of its terminal as plain text. Held at its end and
// out of reach: a press on it is a press on the card. Loaded with the first card that has one
// (web/src/lazy.ts), as the chat's rows come with it.
import type { ChatItem } from '@shared/types';
import { type CSSProperties, type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { ItemRow } from '@/features/chat/chat-items';
import { ReplyBlock } from '@/features/conversation/reply-block';
import { MAP } from '@/lib/glossary-map';
import { keepsItsRow } from '@/lib/map/live';
import { cn } from '@/lib/utils';
import type { Preview } from './use-previews';

/** The chat's measures, smaller: a card is about as wide as a phone and held further from the eye. */
const SMALL = {
  '--text-base': '0.75rem',
  '--text-base--line-height': '1.0625rem',
  '--text-sm': '0.75rem',
  '--text-xs': '0.6875rem',
  '--prose-code': '0.6875rem',
  '--chat-leading': '1.0625rem',
  // What is said begins under the card's title, as what it asks does.
  '--chat-gutter': 'calc(var(--session-icon) + 0.375rem)',
} as CSSProperties;

/** In a sheet what is said begins under the title too, which is 28 px in from the icon. */
const ALONE = { '--chat-gutter': '1.75rem' } as CSSProperties;

/** What Claude did is quieter here than what it says. */
const QUIET = { '--foreground': 'var(--muted-foreground)' } as CSSProperties;

const isCall = (item: ChatItem | undefined): boolean => item?.kind === 'call';

export default function MapPreview({
  preview,
  sessionId,
  cwd,
  now,
  alone = false,
}: {
  preview: Preview;
  sessionId: string;
  cwd: string;
  now: number;
  /** In a phone's sheet: the one there is, at the size the chat has there. */
  alone?: boolean;
}): ReactNode {
  const room = useRef<HTMLDivElement>(null);
  const said = useRef<HTMLDivElement>(null);
  // Only what goes on above its first row fades there: one that fits stands in full ink.
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const [outer, inner] = [room.current, said.current];
    if (!outer || !inner) return;
    const look = () => setCut(inner.offsetHeight > outer.clientHeight + 1);
    look();
    const grown = new ResizeObserver(look);
    grown.observe(outer);
    grown.observe(inner);
    return () => grown.disconnect();
  }, []);
  return (
    <div
      ref={room}
      inert
      data-map-preview={preview.t}
      style={alone ? ALONE : SMALL}
      className={cn(
        'flex size-full flex-col justify-end overflow-hidden [&_[data-call-opens]]:hidden [&_button]:min-h-5 [&_button]:pr-0',
        cut && '[mask-image:linear-gradient(to_bottom,transparent_0.625rem,#000_1.75rem)]',
      )}
    >
      <div ref={said} className="min-h-full shrink-0">
        {preview.t === 'screen' ? (
          <pre className="whitespace-pre-wrap font-mono text-[0.6875rem] leading-[0.875rem] [overflow-wrap:anywhere]">
            {preview.text.split('\n').map((row, i) => (
              <span
                // biome-ignore lint/suspicious/noArrayIndexKey: a screen's rows are known by nothing else
                key={i}
                className={cn(
                  'block min-h-[0.875rem]',
                  // A table or a rule broken over two rows is no table.
                  keepsItsRow(row) && 'overflow-hidden whitespace-pre',
                )}
              >
                {row}
              </span>
            ))}
          </pre>
        ) : (
          <>
            {preview.items.map((item, i) => (
              <div
                key={item.id}
                style={isCall(item) ? QUIET : undefined}
                className={cn(
                  'relative min-w-0',
                  i > 0 && !(isCall(item) && isCall(preview.items[i - 1])) && 'mt-1.5',
                )}
              >
                <ItemRow item={item} sessionId={sessionId} cwd={cwd} now={now} open={false} />
              </div>
            ))}
            {preview.writing && (
              <div className="mt-1.5">
                <ReplyBlock text={preview.writing.text} writing={MAP.writing} data-map-writing="" />
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
