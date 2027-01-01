// What a session shows on its card of the map from near: its newest messages, drawn by the chat's own
// rows with every call as one line, or the last rows of its terminal as plain text. Held at its end and
// out of reach: a press on it is a press on the card. Loaded with the first card that has one
// (web/src/lazy.ts), as the chat's rows come with it.
import type { CSSProperties, ReactNode } from 'react';
import { ItemRow } from '@/features/chat/chat-items';
import { ReplyBlock } from '@/features/conversation/reply-block';
import { MAP } from '@/lib/glossary-map';
import type { Preview } from './use-previews';

/** The chat's measures, smaller: a card is about half as wide as a phone. */
const SMALL = {
  '--text-base': '0.75rem',
  '--text-base--line-height': '1.0625rem',
  '--chat-leading': '1.0625rem',
  '--chat-gutter': '1rem',
} as CSSProperties;

export default function MapPreview({
  preview,
  sessionId,
  cwd,
  now,
}: {
  preview: Preview;
  sessionId: string;
  cwd: string;
  now: number;
}): ReactNode {
  return (
    <div
      inert
      data-map-preview={preview.t}
      style={SMALL}
      className="flex size-full flex-col justify-end overflow-hidden [mask-image:linear-gradient(to_bottom,transparent,#000_0.75rem)]"
    >
      {preview.t === 'screen' ? (
        <pre className="min-h-full shrink-0 pt-2 font-mono text-[0.6875rem] leading-[0.875rem]">
          {preview.text}
        </pre>
      ) : (
        <div className="grid min-h-full shrink-0 content-start gap-1.5 pt-2">
          {preview.items.map((item) => (
            <div key={item.id} className="relative min-w-0">
              <ItemRow item={item} sessionId={sessionId} cwd={cwd} now={now} open={false} />
            </div>
          ))}
          {preview.writing && (
            <ReplyBlock text={preview.writing.text} writing={MAP.writing} data-map-writing="" />
          )}
        </div>
      )}
    </div>
  );
}
