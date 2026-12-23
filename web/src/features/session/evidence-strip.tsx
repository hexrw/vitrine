import type { Item } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Play } from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { textHeadQuery } from '@/api/page-queries';
import { KindIcon } from '@/components/kind-icon';
import { Button } from '@/components/ui/button';
import { linkHere } from '@/features/remote/caller';
import { fileUrl, hostOf } from '@/lib/files';
import { bytes, clock } from '@/lib/format';
import { REMOTE } from '@/lib/glossary-remote';
import { groupOf, KIND_LABEL } from '@/lib/kinds';
import { shotSources, type TileFit, tileView } from '@/lib/shots';
import { cn } from '@/lib/utils';
import { useExhibitContext } from './exhibit-context';
import { ItemActions } from './item-actions';

/** How a screenshot sits in the tile's frame (see tileView); the same rules as the wall. */
const FIT: Record<TileFit, string> = {
  fill: 'size-full object-cover object-top',
  page: 'size-full object-cover object-top',
  center: 'h-auto max-h-full w-auto max-w-full self-center object-contain',
  column: 'h-auto w-auto max-w-full',
};

/** The first few thumbnails of a row, fetched as the pointer comes to it, so opening it shows them. */
export function warmThumbnails(items: readonly Item[], count = 8): void {
  for (const item of items.slice(0, count)) {
    const key =
      item.kind === 'image'
        ? (item.thumbKey ?? item.objectKey)
        : item.kind === 'video'
          ? item.posterKey
          : null;
    if (key) new Image().src = fileUrl(key);
  }
}

const FRAME =
  'press relative grid aspect-[16/10] w-full justify-items-center overflow-hidden rounded-xl bg-muted p-0 text-left no-underline shadow-card outline-none ring-1 ring-card-edge hover:shadow-lift focus-visible:ring-[3px] focus-visible:ring-ring/50';

function TextPreview({ item }: { item: Item }) {
  const key = item.objectKey;
  const head = useQuery({ ...textHeadQuery(key ?? ''), enabled: key !== null });
  return (
    <span className="block size-full overflow-hidden whitespace-pre px-3 py-2.5 text-left font-mono text-[0.625rem] text-muted-foreground leading-[0.875rem] [mask-image:linear-gradient(to_bottom,#000_70%,transparent)]">
      {head.data?.slice(0, 900) ?? ''}
    </span>
  );
}

/** The picture in a tile: the shot itself, a video's poster, a note's words, or the kind's icon. */
function TileFace({ item }: { item: Item }) {
  if (item.kind === 'image') {
    const sources = shotSources(item);
    const view = tileView(item);
    return sources ? (
      <>
        <img
          loading="lazy"
          decoding="async"
          sizes={sources.srcSet ? 'auto, 320px' : undefined}
          srcSet={sources.srcSet}
          src={sources.src}
          alt=""
          width={sources.width}
          height={sources.height}
          className={cn('block min-h-0 min-w-0', FIT[view.fit])}
        />
        {view.fullPage && (
          <span
            aria-hidden="true"
            className="glass-media absolute right-1.5 bottom-1.5 rounded-full px-1.5 py-px font-medium text-[0.625rem]"
          >
            Full page
          </span>
        )}
      </>
    ) : (
      <span className="self-center text-muted-foreground text-xs">The file is missing</span>
    );
  }
  if (item.kind === 'video') {
    return (
      <>
        {item.posterKey ? (
          <img
            loading="lazy"
            decoding="async"
            src={fileUrl(item.posterKey)}
            alt=""
            className="block size-full bg-black object-contain"
          />
        ) : (
          <span className="block size-full bg-black" />
        )}
        <span
          aria-hidden="true"
          className="glass-media absolute top-1/2 left-1/2 grid size-10 -translate-1/2 place-items-center rounded-full"
        >
          <Play className="size-4 translate-x-px fill-current" />
        </span>
        {item.meta.duration ? (
          <span
            aria-hidden="true"
            className="glass-media absolute right-1.5 bottom-1.5 rounded-full px-1.5 py-px font-medium text-[0.625rem] tabular-nums"
          >
            {clock(item.meta.duration)}
          </span>
        ) : null}
      </>
    );
  }
  if (item.kind === 'note') {
    return (
      <span className="block size-full overflow-hidden whitespace-pre-line bg-card px-3 py-2.5 text-left text-[0.75rem] leading-4 [mask-image:linear-gradient(to_bottom,#000_70%,transparent)]">
        {item.body ?? ''}
      </span>
    );
  }
  if (item.kind === 'text') return <TextPreview item={item} />;
  const fine =
    item.kind === 'link'
      ? hostOf(item.url ?? '')
      : item.size !== null
        ? `${KIND_LABEL[item.kind]}, ${bytes(item.size)}`
        : KIND_LABEL[item.kind];
  return (
    <span className="grid size-full content-center justify-items-center gap-1.5 px-3 text-center">
      <KindIcon group={groupOf(item.kind)} className="size-6 text-muted-foreground" />
      <span className="line-clamp-1 text-muted-foreground text-xs">{fine}</span>
    </span>
  );
}

/**
 * One exhibit as a small uniform tile: its picture in the same frame as every
 * other tile, its title on one line and its menu. A screenshot opens the
 * lightbox, a link its page, a file downloads; anything else opens the viewer.
 */
export function Tile({ item }: { item: Item }) {
  const { openItem } = useExhibitContext();
  const name = item.title || KIND_LABEL[item.kind];
  const face = <TileFace item={item} />;
  let frame: ReactNode;
  // A link only the Mac can open (a paired device) opens the viewer, which says so.
  const link = item.kind === 'link' ? linkHere(item.url) : null;
  if (link?.href) {
    frame = (
      <a
        href={link.href}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`Open the link: ${name}`}
        className={FRAME}
      >
        {face}
      </a>
    );
  } else if (item.kind === 'file' && item.objectKey) {
    frame = (
      <a
        href={fileUrl(item.objectKey, { download: true })}
        download
        aria-label={`Download ${name}`}
        className={FRAME}
      >
        {face}
      </a>
    );
  } else {
    const verb = item.kind === 'image' ? 'Enlarge' : item.kind === 'video' ? 'Play' : 'Open';
    frame = (
      <button
        type="button"
        data-shot={item.kind === 'image' ? item.id : undefined}
        aria-label={`${verb}: ${name}`}
        onClick={() => openItem(item.id)}
        className={cn(FRAME, item.kind === 'image' ? 'cursor-zoom-in' : 'cursor-pointer')}
      >
        {face}
      </button>
    );
  }
  return (
    <figure
      data-item={item.id}
      data-kind={item.kind}
      data-tile=""
      tabIndex={-1}
      className="m-0 min-w-0 rounded-xl outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-offset-4 focus-visible:ring-offset-card"
    >
      {frame}
      <figcaption className="flex items-center gap-1 pt-1.5">
        <span
          className="min-w-0 flex-1 truncate font-medium text-[0.8125rem] leading-5"
          title={item.title ?? undefined}
        >
          {name}
        </span>
        <ItemActions item={item} className="-mr-1" />
      </figcaption>
    </figure>
  );
}

/**
 * A row's exhibits as one strip of tiles that scrolls sideways; the arrow
 * buttons page through it, ← and → step from tile to tile.
 */
export function Strip({ items, label }: { items: readonly Item[]; label: string }) {
  const ref = useRef<HTMLUListElement>(null);
  const [edges, setEdges] = useState({ start: true, end: true });

  useEffect(() => {
    const list = ref.current;
    if (!list) return;
    const measure = () => {
      const max = list.scrollWidth - list.clientWidth;
      setEdges((old) => {
        const next = { start: list.scrollLeft <= 2, end: list.scrollLeft >= max - 2 };
        return old.start === next.start && old.end === next.end ? old : next;
      });
    };
    measure();
    list.addEventListener('scroll', measure, { passive: true });
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => {
      list.removeEventListener('scroll', measure);
      observer.disconnect();
    };
  }, []);

  const page = (by: 1 | -1) => {
    const list = ref.current;
    if (list) list.scrollBy({ left: by * list.clientWidth * 0.85, behavior: 'smooth' });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const tiles = [...(ref.current?.querySelectorAll<HTMLElement>('figure[data-tile]') ?? [])];
    const at = tiles.findIndex((t) => t.contains(document.activeElement));
    const next = tiles[at + (event.key === 'ArrowRight' ? 1 : -1)];
    if (at < 0 || !next) return;
    event.preventDefault();
    const target = next.querySelector<HTMLElement>('a, button') ?? next;
    target.focus({ preventScroll: true });
    next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };

  return (
    <div className="relative">
      <ul
        ref={ref}
        aria-label={label}
        onKeyDown={onKeyDown}
        className="-mx-1 flex snap-x scroll-px-1 gap-3 overflow-x-auto px-1 pt-1 pb-2 [scrollbar-width:thin]"
      >
        {items.map((item) => (
          <li key={item.id} className="w-[11.5rem] shrink-0 snap-start sm:w-[13.5rem]">
            <Tile item={item} />
          </li>
        ))}
      </ul>
      {!edges.start && (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Scroll back"
          tabIndex={-1}
          onClick={() => page(-1)}
          className="glass absolute top-[calc(50%-1.5rem)] -left-2 rounded-full max-sm:hidden"
        >
          <ChevronLeft aria-hidden="true" />
        </Button>
      )}
      {!edges.end && (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Scroll on"
          tabIndex={-1}
          onClick={() => page(1)}
          className="glass absolute top-[calc(50%-1.5rem)] -right-2 rounded-full max-sm:hidden"
        >
          <ChevronRight aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}

/** Links and files are words, not pictures: in a strip's row they are one-line chips. */
export const isChip = (item: Item) => item.kind === 'link' || item.kind === 'file';

/** A link or a file as one line: its icon, its name (the link itself), where it goes, its menu. */
export function ItemChip({ item }: { item: Item }) {
  const name = item.title || item.url || KIND_LABEL[item.kind];
  const link = item.kind === 'link' ? linkHere(item.url) : null;
  const href =
    item.kind === 'link'
      ? (link?.href ?? null)
      : item.objectKey
        ? fileUrl(item.objectKey, { download: true })
        : null;
  const host = hostOf(item.url ?? '');
  const fine =
    item.kind === 'link'
      ? link && !link.href
        ? `${host}, ${REMOTE.onTheMac}`
        : host
      : item.size !== null
        ? bytes(item.size)
        : 'File';
  return (
    <figure
      data-item={item.id}
      data-kind={item.kind}
      data-tile=""
      tabIndex={-1}
      className="m-0 flex h-10 min-w-0 max-w-full items-center gap-2 rounded-full bg-fill pr-1 pl-3 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      <KindIcon group={groupOf(item.kind)} className="size-3.5 shrink-0 text-muted-foreground" />
      {href ? (
        <a
          href={href}
          {...(item.kind === 'link'
            ? { target: '_blank', rel: 'noopener noreferrer' }
            : { download: true })}
          className="min-w-0 truncate rounded-sm font-medium text-foreground text-sm no-underline outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset"
          title={item.caption ?? item.title ?? undefined}
        >
          {name}
        </a>
      ) : (
        <span className="min-w-0 truncate font-medium text-sm">{name}</span>
      )}
      <span className="shrink-0 text-muted-foreground text-xs max-sm:hidden">{fine}</span>
      <ItemActions item={item} />
    </figure>
  );
}
