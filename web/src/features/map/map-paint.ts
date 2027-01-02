// The map's colours for its canvas, which knows no CSS variable: each is read once from the tokens
// in styles/app.css through an element of the page, and again when the theme or the contrast
// changes. A tile's colour is its session's own, as on its card, a little stronger: it is all that a
// tile shows besides its state, which it must not outshine.
import { ICON_COLORS } from '@shared/icons';

export interface Paint {
  region: string;
  edge: string;
  card: string;
  cardEdge: string;
  ink: string;
  soft: string;
  waiting: string;
  waitingInk: string;
  waitingEdge: string;
  busy: string;
  quiet: string;
  failed: string;
  ring: string;
  /** The edge of a long-living session. */
  gold: string;
  /** A tile chosen for a message to several. */
  picked: string;
  line: string;
  /** Under what a hand carries. */
  shadow: string;
  /** By the icon palette's names. */
  tile: Record<string, string>;
  /** As pale as a card is (`.session-card` in app.css). */
  tint: Record<string, string>;
  icon: Record<string, string>;
  font: string;
}

const TOKENS = {
  region: 'var(--glass)',
  edge: 'var(--glass-line)',
  card: 'var(--session-card)',
  cardEdge: 'var(--session-edge)',
  ink: 'var(--foreground)',
  soft: 'var(--muted-foreground)',
  waiting: 'var(--mark-waiting)',
  waitingInk: 'var(--waiting-ink)',
  waitingEdge: 'color-mix(in srgb, var(--mark-waiting) 50%, transparent)',
  busy: 'var(--mark-busy)',
  quiet: 'var(--mark-quiet)',
  failed: 'var(--destructive)',
  ring: 'var(--ring)',
  gold: 'var(--gold)',
  picked: 'color-mix(in srgb, var(--ring) 24%, var(--session-card))',
  line: 'color-mix(in srgb, var(--muted-foreground) 70%, transparent)',
} as const;

export function readPaint(at: HTMLElement): Paint {
  const probe = document.createElement('span');
  // Where less motion is asked for every element has a transition of 1 ms (app.css), and a colour
  // read at once would be the one before it.
  probe.style.setProperty('transition', 'none', 'important');
  at.append(probe);
  const style = getComputedStyle(probe);
  const read = (value: string) => {
    probe.style.color = value;
    return style.color;
  };
  const each = (value: (name: string) => string) =>
    Object.fromEntries(ICON_COLORS.map((name) => [name, read(value(name))]));
  const named = Object.fromEntries(
    Object.entries(TOKENS).map(([name, value]) => [name, read(value)]),
  ) as Record<keyof typeof TOKENS, string>;
  probe.style.boxShadow = 'var(--lift-shadow)';
  const paint = {
    ...named,
    // The colour alone of what the app's floating things cast.
    shadow: /^rgba?\([^)]*\)/.exec(style.boxShadow)?.[0] ?? 'transparent',
    icon: each((name) => `var(--icon-${name})`),
    tile: each((name) => `color-mix(in srgb, var(--icon-${name}) 12%, var(--session-card))`),
    tint: each(
      (name) =>
        `color-mix(in srgb, var(--icon-${name}) var(--session-tint-rest), var(--session-card))`,
    ),
    font: style.fontFamily,
  };
  probe.remove();
  return paint;
}

/** Calls `fn` when the page's colours may have changed: its theme, its contrast. */
export function onColours(fn: () => void): () => void {
  const observer = new MutationObserver(fn);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['class', 'data-contrast', 'style'],
  });
  const contrast = window.matchMedia('(prefers-contrast: more)');
  contrast.addEventListener('change', fn);
  return () => {
    observer.disconnect();
    contrast.removeEventListener('change', fn);
  };
}
