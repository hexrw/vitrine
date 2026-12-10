// Tooltips whose code loads just after the first paint. vite.config.ts points every import of
// the stock `@/components/ui/tooltip` here, so Radix's tooltip, its positioning and its layers
// stay out of the board's first load. Until the code is here a trigger renders as itself, with
// the attributes the stock trigger gives it, and shows no tooltip; then each tooltip renders the
// stock one. A trigger that has focus as the code arrives keeps its element until it loses focus,
// so the swap never takes focus away.
import { Slot } from 'radix-ui';
import {
  type ComponentProps,
  createContext,
  type FocusEvent,
  type PointerEvent,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';
import { flushSync } from 'react-dom';
import type * as Stock from './ui/tooltip';

type StockModule = typeof Stock;

let stock: StockModule | null = null;
let loading = false;
const waiting = new Set<() => void>();

function load(): void {
  if (stock || loading) return;
  loading = true;
  import('./ui/tooltip').then(
    (m) => {
      stock = m;
      for (const wake of waiting) wake();
    },
    () => {
      loading = false; // tried again on the next hover or focus
    },
  );
}

function subscribe(wake: () => void): () => void {
  waiting.add(wake);
  return () => waiting.delete(wake);
}

/**
 * What a provider gives the tooltips under it. Each tooltip renders its own stock provider, so
 * the one thing Radix's provider shares between its tooltips is kept here: once one has opened,
 * the next opens at once until the skip delay has run out after the last one closed.
 */
class Group {
  private quick = false;
  private timer = 0;

  constructor(
    readonly delayDuration: number,
    readonly skipDelayDuration: number,
    readonly disableHoverableContent: boolean,
  ) {}

  isQuick(): boolean {
    return this.quick;
  }

  changed(open: boolean): void {
    if (this.skipDelayDuration <= 0) return;
    window.clearTimeout(this.timer);
    if (open) this.quick = true;
    else this.timer = window.setTimeout(() => (this.quick = false), this.skipDelayDuration);
  }
}

// The stock wrapper's delay and Radix's skip delay.
const GroupContext = createContext(new Group(0, 300, false));

type Part =
  | { stock: StockModule; enter: () => void }
  | { stock: null; setFocused: (focused: boolean) => void };

const PartContext = createContext<Part>({ stock: null, setFocused: () => {} });

export function TooltipProvider({
  delayDuration = 0,
  skipDelayDuration = 300,
  disableHoverableContent = false,
  children,
}: ComponentProps<StockModule['TooltipProvider']>) {
  const group = useMemo(
    () => new Group(delayDuration, skipDelayDuration, disableHoverableContent),
    [delayDuration, skipDelayDuration, disableHoverableContent],
  );
  useEffect(load, []);
  return <GroupContext value={group}>{children}</GroupContext>;
}

export function Tooltip(props: ComponentProps<StockModule['Tooltip']>) {
  const group = useContext(GroupContext);
  const loaded = useSyncExternalStore(subscribe, () => stock);
  const [focused, setFocused] = useState(false);
  if (loaded && !focused) return <LiveTooltip stock={loaded} group={group} {...props} />;
  return <PartContext value={{ stock: null, setFocused }}>{props.children}</PartContext>;
}

function LiveTooltip({
  stock: S,
  group,
  delayDuration,
  onOpenChange,
  children,
  ...props
}: ComponentProps<StockModule['Tooltip']> & { stock: StockModule; group: Group }) {
  const [quick, setQuick] = useState(false);
  // The pointer comes in before it moves, and Radix starts its delay as it moves.
  const enter = () => {
    if (group.isQuick() !== quick) flushSync(() => setQuick(group.isQuick()));
  };
  return (
    <S.TooltipProvider
      delayDuration={group.delayDuration}
      skipDelayDuration={group.skipDelayDuration}
      disableHoverableContent={group.disableHoverableContent}
    >
      <S.Tooltip
        {...props}
        delayDuration={quick ? 0 : delayDuration}
        onOpenChange={(open) => {
          group.changed(open);
          onOpenChange?.(open);
        }}
      >
        <PartContext value={{ stock: S, enter }}>{children}</PartContext>
      </S.Tooltip>
    </S.TooltipProvider>
  );
}

export function TooltipTrigger({
  asChild,
  onFocus,
  onBlur,
  onPointerEnter,
  ...props
}: ComponentProps<StockModule['TooltipTrigger']>) {
  const part = useContext(PartContext);
  if (part.stock) {
    return (
      <part.stock.TooltipTrigger
        asChild={asChild}
        onFocus={onFocus}
        onBlur={onBlur}
        onPointerEnter={(event) => {
          onPointerEnter?.(event);
          part.enter();
        }}
        {...props}
      />
    );
  }
  const Comp = asChild ? Slot.Root : 'button';
  return (
    <Comp
      data-slot="tooltip-trigger"
      data-state="closed"
      {...props}
      onFocus={(event: FocusEvent<HTMLButtonElement>) => {
        onFocus?.(event);
        part.setFocused(true);
        load();
      }}
      onBlur={(event: FocusEvent<HTMLButtonElement>) => {
        onBlur?.(event);
        part.setFocused(false);
      }}
      onPointerEnter={(event: PointerEvent<HTMLButtonElement>) => {
        onPointerEnter?.(event);
        load();
      }}
    />
  );
}

export function TooltipContent(props: ComponentProps<StockModule['TooltipContent']>) {
  const part = useContext(PartContext);
  return part.stock ? <part.stock.TooltipContent {...props} /> : null;
}
