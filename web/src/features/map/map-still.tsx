// What a session showed last, small, on its tile when all screens show (docs/map.md, "All screens"):
// its newest messages or its terminal's last rows as plain text, held at their end and out of reach. A
// few elements each, since a hundred tiles may stand in the window at once.
import type { MapStillLine } from '@shared/types';
import { memo, type ReactNode } from 'react';
import { MAP } from '@/lib/glossary-map';
import type { Shown } from '@/lib/map/still';
import { cn } from '@/lib/utils';
import { ScreenRows } from './screen-rows';

const BY: Record<MapStillLine['by'], string> = {
  you: 'my-[0.4em] rounded-[0.5em] bg-fill-strong px-[0.5em] py-[0.15em] font-[500]',
  claude: '',
  did: 'truncate text-muted-foreground',
};

export const MapStill = memo(function MapStill({
  still,
  letters,
  aged,
}: {
  still: Shown;
  /** The letters' size in px. */
  letters: number;
  /** How long ago it was looked at, once that is a while. */
  aged: string | null;
}): ReactNode {
  return (
    <div
      inert
      data-map-still={still.t}
      className="relative flex size-full flex-col justify-end overflow-hidden leading-[1.4]"
      style={{ fontSize: letters }}
    >
      <div className="min-h-full shrink-0">
        {still.t === 'screen' ? (
          <ScreenRows text={still.text} className="text-[0.92em] leading-[1.3]" />
        ) : (
          still.lines.map((line, i) => (
            <p
              // biome-ignore lint/suspicious/noArrayIndexKey: its lines are known by nothing else
              key={i}
              className={cn('[overflow-wrap:anywhere]', BY[line.by])}
            >
              {line.text}
            </p>
          ))
        )}
      </div>
      {aged && (
        <span
          data-map-aged=""
          className="absolute right-0 bottom-0 rounded-sm bg-card px-1 text-[0.6875rem] text-muted-foreground leading-4"
        >
          {MAP.stillFrom(aged)}
        </span>
      )}
    </div>
  );
});
