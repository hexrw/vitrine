// A terminal's last rows as plain text, on a card of the map and on a tile: a long row goes on in the
// next, a table or a rule is cut instead. The letters' size is the caller's.
import type { ReactNode } from 'react';
import { keepsItsRow } from '@/lib/map/live';
import { cn } from '@/lib/utils';

export function ScreenRows({ text, className }: { text: string; className?: string }): ReactNode {
  return (
    <pre className={cn('whitespace-pre-wrap font-mono [overflow-wrap:anywhere]', className)}>
      {text.split('\n').map((row, i) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: a screen's rows are known by nothing else
          key={i}
          className={cn(
            'block min-h-[1lh]',
            // A table or a rule broken over two rows is no table.
            keepsItsRow(row) && 'overflow-hidden whitespace-pre',
          )}
        >
          {row}
        </span>
      ))}
    </pre>
  );
}
