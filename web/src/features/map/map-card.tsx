// A session as a card of the map: the Sessions list's own card, grown to a place with room in it.
// Small it is a mark, a title and a state; larger it says what the session asks or does, and from
// near what is known of it. The nearest show their chat or their terminal live in the room under
// that (`data-map-room`; use-previews.ts says which), with a line to answer or to write to them.
// Hidden from a screen reader, which has the map's list (map-list.tsx).
import { ArrowUpRight, Check, MessageSquare, SquareTerminal } from 'lucide-react';
import { type CSSProperties, lazy, memo, type ReactNode, Suspense } from 'react';
import { IconMark } from '@/components/icon-mark';
import { LongMark } from '@/components/long-mark';
import { StateShape } from '@/components/state-shape';
import { cardTint } from '@/features/terminal/session-card';
import { loadMapPreview } from '@/lazy';
import { MAP } from '@/lib/glossary-map';
import { withoutState } from '@/lib/map/phone';
import { type MapNode, relationsInWords, type Scene } from '@/lib/map/scene';
import { lettersFor, type Shown } from '@/lib/map/still';
import type { Stills } from '@/lib/map/stills-held';
import { kindOffer } from '@/lib/session-kind';
import { shortAgo } from '@/lib/terminal-list';
import { cn } from '@/lib/utils';
import { MapStill } from './map-still';
import { type Preview, type Previews, usePreview } from './use-previews';
import type { Said } from './use-said';
import { useStill } from './use-stills';

const MapPreview = lazy(loadMapPreview);

/** What a press on a card's own buttons does. */
export interface CardActs {
  open: (node: MapNode) => void;
  /** Shows its other side: the chat, or the terminal. */
  turn: (node: MapNode, to: 'chat' | 'terminal') => void;
  /** Puts the message box on it. */
  write: (node: MapNode) => void;
  /** Brings up what it asks. */
  answer: (node: MapNode) => void;
}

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
  /** Among those chosen for one message to all of them. */
  picked: boolean;
  /** Any are: blue says that then, and the one in focus is ringed in ink. */
  picking: boolean;
  /** What it shows live; null: it is not among the nearest, or has nothing yet. */
  preview: Preview | null;
  /** Where all screens show: its screen, small; null: the map shows, or there is nothing yet. */
  still: Shown | null;
  /** How long ago that was looked at, once that is a while. */
  aged: string | null;
  /** It takes a message from here. */
  takes: boolean;
  /** What it asks is up beside it. */
  asking: boolean;
  acts: CardActs;
}

/** What its mark says of a long-living one: the object is another at each answer of the server. */
const longNow = ({ long }: MapNode): string =>
  long === null ? '' : long === true ? 'long' : `long ${long.state} ${long.why}`;

const same = (a: MapCardProps, b: MapCardProps): boolean =>
  a.step === b.step &&
  a.near === b.near &&
  a.dim === b.dim &&
  a.chosen === b.chosen &&
  a.picked === b.picked &&
  a.picking === b.picking &&
  a.now === b.now &&
  a.said?.text === b.said?.text &&
  a.said?.tone === b.said?.tone &&
  a.facts.join('\n') === b.facts.join('\n') &&
  a.node.rect.x === b.node.rect.x &&
  a.node.rect.y === b.node.rect.y &&
  a.node.title === b.node.title &&
  a.node.session?.firstPrompt === b.node.session?.firstPrompt &&
  a.node.session?.tickets?.[0] === b.node.session?.tickets?.[0] &&
  a.node.shape === b.node.shape &&
  a.node.lead === b.node.lead &&
  longNow(a.node) === longNow(b.node) &&
  a.node.at === b.node.at &&
  a.node.color === b.node.color &&
  a.node.mark.icon?.name === b.node.mark.icon?.name &&
  a.preview === b.preview &&
  a.still === b.still &&
  a.aged === b.aged &&
  a.takes === b.takes &&
  a.asking === b.asking &&
  a.acts === b.acts;

const NO_FACTS: readonly string[] = [];

/** Of one that sleeps everything is paler, what its chat's rows colour too. */
const FAINT = { '--foreground': 'var(--muted-foreground)' } as CSSProperties;

/** The line `.session-card` in app.css draws, inside the gold edge of a long-living one. */
const edge = (colour: string) => ({ '--session-ring': colour }) as CSSProperties;
/** As every session's card that waits has. */
const WAITING_EDGE = edge('color-mix(in srgb, var(--mark-waiting) 50%, transparent)');

/** In a hand: what floats casts a shadow, and blue is then the place it goes to, not its ring. */
const HELD =
  'data-[map-held=node]:z-1 data-[map-held=node]:outline-transparent data-[map-held=node]:[box-shadow:inset_0_0_0_1px_var(--session-edge),var(--lift-shadow)]! data-[map-held=region]:opacity-35! data-[map-held=node]:data-[long=true]:[box-shadow:inset_0_0_0_1.5px_var(--gold),var(--lift-shadow)]!';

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
  picked,
  picking,
  preview,
  still,
  aged,
  takes,
  asking,
  acts,
}: MapCardProps): ReactNode {
  const { rect, mark, title, waits } = node;
  const [wide, high] = [rect.w * step, rect.h * step];
  // Narrow, the title has the card's whole width under its mark and its state, and the lines that
  // fit; with room it stands between them, as in the Sessions list.
  const roomy = wide >= 200;
  // From here on there is a second line for every card, and the title leaves it room.
  const two = wide >= 180;
  // What waits says what it asks as soon as there is a line for it.
  const asks = waits && said && wide >= 140;
  const live = near && preview !== null;
  // Its screen, live or as it was last: the rest of the card is what stands round that.
  const screen = live || still !== null;
  const small = !live && still !== null && wide < 320;
  const prompt = node.session?.firstPrompt?.trim();
  const first = prompt && (
    // Whole lines only: what stands over and under it may leave room for half a one.
    <p
      className={cn(
        'mt-1 line-clamp-5 max-h-[round(down,100%-0.25rem,1rem)] text-muted-foreground text-xs leading-4',
        roomy && 'pl-[calc(var(--session-icon)+0.375rem)]',
      )}
    >
      {prompt}
    </p>
  );
  const ticket = node.session?.tickets?.[0];
  // Its buttons leave a smaller card no room for both, and two sessions may differ in the end of
  // their names alone.
  const tight = live && !picking && wide < 330 && (chosen ? 'hidden' : 'group-hover/map:hidden');
  const name = (
    <span
      title={screen ? [ticket, title].filter(Boolean).join(' ') : undefined}
      className={cn(
        'min-w-0 font-[500]',
        screen
          ? cn('flex-1 truncate leading-[1.125rem]', small ? 'text-xs' : 'text-sm')
          : roomy
            ? 'line-clamp-2 flex-1 text-sm leading-[1.125rem]'
            : 'line-clamp-2 break-words text-xs leading-4',
      )}
      style={
        two
          ? undefined
          : { WebkitLineClamp: Math.max(2, Math.floor((high - 40) / 16) - (asks ? 1 : 0)) }
      }
    >
      {ticket && !small && (
        <span className={cn('font-normal text-muted-foreground', tight)}>{ticket} </span>
      )}
      {title}
    </span>
  );
  const words = said &&
    (two || asks) &&
    (!screen || waits || said.tone === 'failed' || (!live && said.tone === 'blocked')) && (
      <p
        className={cn(
          'text-xs leading-4',
          screen ? cn('min-w-0 flex-1', small ? 'line-clamp-1' : 'line-clamp-2') : '',
          !screen && (near ? 'line-clamp-4' : two ? 'line-clamp-2' : 'line-clamp-1 break-all'),
          // Under the title, not under the icon.
          roomy && !screen && 'pl-[calc(var(--session-icon)+0.375rem)]',
          TONE[said.tone],
        )}
        // As many lines as the card has room for under a title of two.
        style={
          near || !two || screen
            ? undefined
            : { WebkitLineClamp: Math.max(2, Math.floor((high - (roomy ? 58 : 76)) / 16)) }
        }
      >
        {/* Its mark says that it waits or works: these are for what it asks or does. */}
        {/* Blocked is said in the word too: a shape alone would be passed over. */}
        {(node.shape !== 'blocked' && withoutState(said.text, node.word)) || said.text}
      </p>
    );
  return (
    <div
      data-map-card={node.key}
      data-needs={waits || undefined}
      data-long={Boolean(node.long)}
      data-map-chosen={chosen || undefined}
      data-chosen={picked || undefined}
      className={cn(
        'session-card group/map absolute flex flex-col overflow-hidden text-foreground',
        near ? 'p-3' : 'p-2',
        live ? 'gap-2' : 'gap-1',
        chosen && 'outline-2 outline-offset-2',
        // The ink itself: one that sleeps has paler words (FAINT), not a paler ring.
        chosen && (picking ? 'outline-primary' : 'outline-ring'),
        // While something is carried one looks for a place among all of them.
        dim && 'opacity-50 in-[[data-arranging]]:opacity-100',
        HELD,
      )}
      style={{
        ...cardTint(mark),
        ...(node.faint && !dim ? FAINT : null),
        // Its fill and its tick say it: an edge as well would be the focus's ring once more.
        ...(picked
          ? waits
            ? WAITING_EDGE
            : edge(node.long ? 'transparent' : 'var(--session-edge)')
          : null),
        left: rect.x * step,
        top: rect.y * step,
        width: wide,
        height: high,
      }}
    >
      <div className="flex min-w-0 items-start gap-1.5">
        <span data-session-icon="" className="grid h-[1.125rem] shrink-0 place-items-center">
          {picked ? (
            <span className="grid size-(--session-icon) place-items-center rounded-full bg-ring text-background">
              <Check className="size-3" strokeWidth={3} />
            </span>
          ) : (
            <IconMark {...mark} size="line" className="size-(--session-icon)" />
          )}
        </span>
        {roomy ? (
          name
        ) : (
          <span className="h-[1.125rem] flex-1 truncate text-muted-foreground text-xs leading-[1.125rem]">
            {node.lead && MAP.lead}
          </span>
        )}
        {live && !picking && (
          <CardButtons node={node} shows={preview.t} chosen={chosen} acts={acts} />
        )}
        <span className="flex h-[1.125rem] shrink-0 items-center gap-1 text-muted-foreground text-xs tabular-nums">
          {roomy && node.lead && <span>{MAP.lead}</span>}
          <LongMark long={node.long} />
          <StateShape shape={node.shape} />
          {wide >= (small ? 240 : 140) && <span>{shortAgo(node.at, now)}</span>}
        </span>
      </div>
      {!roomy && name}
      {!screen && words}
      <div data-map-room="" className="min-h-0 flex-1 overflow-hidden">
        {!live && still && (
          <MapStill still={still} letters={lettersFor(wide, still.t)} aged={aged} />
        )}
        {!screen && (near || (wide >= 250 && !said)) && first}
        {live && node.session && (
          // The first time its code is still on its way: what stood there stays until then.
          <Suspense
            fallback={
              still ? (
                <MapStill still={still} letters={lettersFor(wide, still.t)} aged={aged} />
              ) : (
                first
              )
            }
          >
            <MapPreview
              preview={preview}
              sessionId={node.session.claudeSessionId ?? ''}
              cwd={node.session.cwd}
              now={now}
            />
          </Suspense>
        )}
      </div>
      {live && waits && (
        <div className="flex min-w-0 items-end gap-2">
          {words}
          {!asking && (
            <button
              type="button"
              tabIndex={-1}
              onClick={() => acts.answer(node)}
              className="inline-flex h-6 shrink-0 items-center rounded-md bg-primary px-2 text-primary-foreground text-xs"
            >
              {MAP.answer}
            </button>
          )}
        </div>
      )}
      {live && !waits && words}
      {/* A tile has no button: a press on it goes closer, and there it has. */}
      {!live && screen && words && <div className="flex min-w-0 items-end">{words}</div>}
      {live && takes && (
        // The box itself lies over this line once the session is in focus (map-front.tsx). While
        // several are chosen none is written to alone; its room stays, or every chat would move.
        <button
          type="button"
          tabIndex={-1}
          data-map-message=""
          onClick={() => acts.write(node)}
          className={cn(
            '-mx-2 shrink-0 cursor-text rounded-md px-2 text-left text-muted-foreground text-xs hover:bg-fill',
            // Its words on the card's last line, where the others have them.
            chosen && !picking ? 'flex h-(--map-box,2rem) items-end' : '-my-1 h-6',
            // While the pointer is on the card, as its buttons: on each of them it was noise. In a
            // hand the box is away, and the line is back.
            'invisible',
            !picking && !chosen && 'group-hover/map:visible',
            !picking && 'group-data-[map-held=node]/map:visible',
          )}
        >
          {MAP.message}
        </button>
      )}
      {near && !screen && (
        <div className="flex min-w-0 items-end gap-2">
          <p className="line-clamp-2 min-w-0 flex-1 text-muted-foreground text-xs leading-4">
            {facts.join(' · ')}
          </p>
          <button
            type="button"
            tabIndex={-1}
            onClick={() => acts.open(node)}
            // One of this computer is about to show what it does: the button would only flash.
            className={cn(
              'h-6 shrink-0 items-center gap-1 rounded-md bg-fill px-2 text-primary text-xs hover:bg-fill-strong',
              node.linked ? 'inline-flex' : 'hidden group-hover/map:inline-flex',
            )}
          >
            {MAP.open}
            {node.linked && <ArrowUpRight className="size-3" />}
          </button>
        </div>
      )}
    </div>
  );
}, same);

const SIDES = [
  { side: 'chat', Icon: MessageSquare, title: MAP.toChat },
  { side: 'terminal', Icon: SquareTerminal, title: MAP.toTerminal },
] as const;

/** Its two sides and the way into the session: while it is chosen or the pointer is on it. */
function CardButtons({
  node,
  shows,
  chosen,
  acts,
}: {
  node: MapNode;
  shows: Preview['t'];
  chosen: boolean;
  acts: CardActs;
}): ReactNode {
  const on = shows === 'chat' ? 'chat' : 'terminal';
  const button =
    'grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-fill-strong hover:text-primary';
  return (
    <span
      className={cn('-my-[0.1875rem] shrink-0', chosen ? 'flex' : 'hidden group-hover/map:flex')}
    >
      {kindOffer(node.session).terminal &&
        SIDES.map(({ side, Icon, title }) => (
          <button
            key={side}
            type="button"
            tabIndex={-1}
            title={title}
            data-map-side={side}
            aria-pressed={on === side}
            onClick={() => acts.turn(node, side)}
            className={cn(button, on === side && 'bg-fill-strong text-primary')}
          >
            <Icon className="size-3.5" />
          </button>
        ))}
      <button
        type="button"
        tabIndex={-1}
        title={MAP.open}
        onClick={() => acts.open(node)}
        className={cn(button, 'ml-1.5')}
      >
        <ArrowUpRight className="size-3.5" />
      </button>
    </span>
  );
}

interface PlacedProps
  extends Pick<
    MapCardProps,
    'node' | 'step' | 'near' | 'now' | 'dim' | 'chosen' | 'picked' | 'picking' | 'asking' | 'acts'
  > {
  scene: Scene;
  said: (node: MapNode) => Said | null;
  previews: Previews;
  /** Where all screens show: what each tile shows. */
  stills: Stills | null;
  /** Whether it takes a message from here. */
  takes: (node: MapNode) => boolean;
}

/** A card with what it says: asked again only when something of it changed, not as the map moves. */
const Placed = memo(function Placed({
  scene,
  said,
  previews,
  stills,
  takes,
  ...card
}: PlacedProps): ReactNode {
  const { node, near } = card;
  const preview = usePreview(previews, near ? (node.session?.id ?? null) : null);
  const id = node.session?.id ?? null;
  const still = useStill(stills, id);
  const since = stills && id ? stills.agedFrom(id, card.now) : null;
  const facts = near
    ? [
        node.project,
        ...(node.session?.tickets ?? []).slice(1, 3),
        ...relationsInWords(scene, node.key),
      ].filter((fact): fact is string => !!fact)
    : NO_FACTS;
  return (
    <MapCard
      {...card}
      said={said(node)}
      facts={facts}
      preview={preview}
      still={still}
      aged={since === null ? null : shortAgo(since, card.now)}
      takes={takes(node)}
    />
  );
});

/** The sessions near enough to be cards. */
export const MapCards = memo(function MapCards({
  keys,
  lit,
  focus,
  picked,
  answering,
  ...rest
}: Omit<PlacedProps, 'node' | 'dim' | 'chosen' | 'picked' | 'picking' | 'asking'> & {
  keys: readonly string[];
  /** Those not dimmed; null: none is. */
  lit: ReadonlySet<string> | null;
  focus: string | null;
  picked: ReadonlySet<string>;
  /** The one whose request is up beside it. */
  answering: string | null;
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
          picked={picked.has(key)}
          picking={picked.size > 0}
          asking={answering === key}
        />
      )
    );
  });
});
