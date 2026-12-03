import type * as React from 'react';
import { fileUrl } from '@/lib/files';
import { cn } from '@/lib/utils';

/** Tall pages are cropped to their top; wide or small shots are shown whole on the stage. */
export function fitOnLoad(event: React.SyntheticEvent<HTMLImageElement>): void {
  const img = event.currentTarget;
  img.dataset.fit = img.naturalHeight > img.naturalWidth * 0.8 ? 'tall' : 'whole';
}

/**
 * A card's pictures: the chosen or newest large, up to two more beside it.
 * The card gives the frame its fixed size, so nothing moves as they load.
 */
export function Covers({ keys, className }: { keys: readonly string[]; className?: string }) {
  const [main, ...rest] = keys;
  if (!main) return null;
  const side = rest.slice(0, 2);
  return (
    <div
      className={cn(
        'grid grid-rows-2 gap-px overflow-hidden bg-border',
        side.length > 0 ? 'grid-cols-[2fr_1fr]' : 'grid-cols-1',
        className,
      )}
    >
      <CoverImage src={main} className="row-span-2" />
      {side.map((key) => (
        <CoverImage key={key} src={key} className={side.length === 1 ? 'row-span-2' : undefined} />
      ))}
    </div>
  );
}

export function CoverImage({ src, className }: { src: string; className?: string | undefined }) {
  return (
    <img
      src={fileUrl(src)}
      alt=""
      loading="lazy"
      decoding="async"
      draggable={false}
      onLoad={fitOnLoad}
      className={cn(
        'block size-full min-h-0 bg-raised object-cover object-top data-[fit=whole]:object-scale-down data-[fit=whole]:object-center',
        className,
      )}
    />
  );
}
