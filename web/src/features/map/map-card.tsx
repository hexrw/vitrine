// A session as a card of the map: the Sessions list's own card, grown to a place with room in it.
// Small it is a mark, a title and a state; larger it says what the session asks or does, and from
// near what is known of it. The room under its words is kept for what the session shows
// (`data-map-room`). Hidden from a screen reader, which has the map's list (map-list.tsx).
import { ArrowUpRight } from 'lucide-react';
import { memo, type ReactNode } from 'react';
import { IconMark } from '@/components/icon-mark';
import { StateShape } from '@/components/state-shape';
import { cardTint } from '@/features/terminal/session-card';
import { MAP } from '@/lib/glossary-map';
import { type MapNode, relationsInWords, type Scene } from '@/lib/map/scene';
import { shortAgo } from '@/lib/terminal-list';
import { cn } from '@/lib/utils';
import type { Said } from './use-said';

interface MapCardProps {
  node: MapNode;
  /** Its inside is laid out at this size; the cards' layer does the rest of the scaling. */
  step: number;
  /** Near enough for everything it has to say. */
  near: boolean;
  said: Said | null;
  /** What is known of it, one fact each; only from near. */
  facts: readonly string[];
  now: number;
  dim: boolean;
  chosen: boolean;
  onOpen: (node: MapNode) => void;
}

const same = (a: MapCardProps, b: MapCardProps): boolean =>
  a.step === b.step &&
  a.near === b.near &&
  a.dim === b.dim &&
  a.chosen === b.chosen &&
  a.now === b.now &&
  a.said?.text === b.said?.text &&
  a.said?.tone === b.said?.tone &&
  a.facts.join('\n') === b.facts.join('\n') &&
  a.node.rect.x === b.node.rect.x &&
  a.node.rect.y === b.node.rect.y &&
  a.node.title === b.node.title &&
  a.node.shape === b.node.shape &&
  a.node.lead === b.node.lead &&
  a.node.at === b.node.at &&
  a.node.color === b.node.color &&
  a.node.mark.icon?.name === b.node.mark.icon?.name &&
  a.onOpen === b.onOpen;

const NO_FACTS: readonly string[] = [];

const TONE: Record<Said['tone'], string> = {
  plain: 'text-muted-foreground',
  waiting: 'text-waiting-ink',
  failed: 'text-destructive',
  blocked: 'text-foreground',
};

export const MapCard = memo(function MapCard({
  node,
  step,
  near,
  said,
  facts,
  now,
  dim,
  chosen,
  onOpen,
}: MapCardProps): ReactNode {
  const { rect, mark, title, waits } = node;
  const wide = rect.w * step;
  const roomy = wide >= 200;
  return (
    <div
      data-map-card={node.key}
      data-needs={waits || undefined}
      data-active={chosen || undefined}
      className={cn(
        'session-card group/map absolute flex flex-col gap-1 overflow-hidden text-foreground',
        near ? 'p-3' : 'p-2',
        dim && 'opacity-35',
        node.faint && !dim && 'opacity-60',
      )}
      style={{
        ...cardTint(mark),
        left: rect.x * step,
        top: rect.y * step,
        width: wide,
        height: rect.h * step,
      }}
    >
      <div className="flex min-w-0 items-start gap-1.5">
        <span className="grid h-[1.125rem] shrink-0 place-items-center">
          <IconMark {...mark} size="line" />
        </span>
        <span
          className={cn(
            'min-w-0 flex-1 font-[500] text-sm leading-[1.125rem]',
            roomy ? 'line-clamp-2' : 'truncate',
          )}
        >
          {title}
        </span>
        <span className="flex h-[1.125rem] shrink-0 items-center gap-1 text-muted-foreground text-xs tabular-nums">
          <StateShape shape={node.shape} />
          {wide >= 160 && <span>{shortAgo(node.at, now)}</span>}
        </span>
      </div>
      {said && wide >= 160 && (
        <p
          className={cn(
            'text-xs leading-4',
            near ? 'line-clamp-4' : 'line-clamp-2',
            TONE[said.tone],
          )}
        >
          {said.text}
        </p>
      )}
      <div data-map-room="" className="min-h-0 flex-1" />
      {near && (
        <div className="flex min-w-0 items-end gap-2">
          <p className="line-clamp-2 min-w-0 flex-1 text-muted-foreground text-xs leading-4">
            {facts.join(' · ')}
          </p>
          <button
            type="button"
            tabIndex={-1}
            onClick={() => onOpen(node)}
            className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md bg-fill px-2 text-xs hover:bg-fill-strong"
          >
            {MAP.open}
            {node.linked && <ArrowUpRight className="size-3" />}
          </button>
        </div>
      )}
    </div>
  );
}, same);

interface PlacedProps
  extends Pick<MapCardProps, 'node' | 'step' | 'near' | 'now' | 'dim' | 'chosen' | 'onOpen'> {
  scene: Scene;
  said: (node: MapNode) => Said | null;
}

/** A card with what it says: asked again only when something of it changed, not as the map moves. */
const Placed = memo(function Placed({ scene, said, ...card }: PlacedProps): ReactNode {
  const { node, near } = card;
  const facts = near
    ? [
        node.lead ? MAP.lead : null,
        node.project,
        ...(node.session?.tickets ?? []).slice(0, 2),
        ...relationsInWords(scene, node.key),
      ].filter((fact): fact is string => !!fact)
    : NO_FACTS;
  return <MapCard {...card} said={said(node)} facts={facts} />;
});

/** The sessions near enough to be cards. */
export const MapCards = memo(function MapCards({
  keys,
  lit,
  focus,
  ...rest
}: Omit<PlacedProps, 'node' | 'dim' | 'chosen'> & {
  keys: readonly string[];
  /** Those not dimmed; null: none is. */
  lit: ReadonlySet<string> | null;
  focus: string | null;
}): ReactNode {
  return keys.map((key) => {
    const node = rest.scene.node.get(key);
    return (
      node && (
        <Placed
          key={key}
          {...rest}
          node={node}
          dim={lit !== null && !lit.has(key)}
          chosen={focus === key}
        />
      )
    );
  });
});
