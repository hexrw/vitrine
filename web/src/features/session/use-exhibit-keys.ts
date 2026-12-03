import { useNavigate } from '@tanstack/react-router';
import { revealDelta } from '@/lib/spatial';
import { lastBoardSearch } from '../board/last-search';
import { useShortcuts } from '../shortcuts/registry';
import { jumpTo } from './section-index';

const main = () => document.getElementById('main');

/** Exhibits in reading order, leaving out those a filter or a closed section hides. */
function exhibits(): HTMLElement[] {
  const root = main();
  if (!root) return [];
  return [...root.querySelectorAll<HTMLElement>('figure[data-item]')].filter(
    (el) => !el.closest('[hidden]'),
  );
}

/** Where the window's free area starts: under the top bar and, on a narrow screen, the section strip. */
function chromeBottom(): number {
  let bottom = 0;
  for (const el of document.querySelectorAll<HTMLElement>('header, nav[aria-label="Sections"]')) {
    const position = getComputedStyle(el).position;
    const rect = el.getBoundingClientRect();
    // The wide screen's section rail is sticky too, but beside the page, not over it.
    if ((position === 'sticky' || position === 'fixed') && rect.width > window.innerWidth / 2) {
      bottom = Math.max(bottom, rect.bottom);
    }
  }
  return bottom;
}

const focusedExhibit = (): HTMLElement | null => {
  const active = document.activeElement;
  return active instanceof HTMLElement ? active.closest<HTMLElement>('figure[data-item]') : null;
};

/** Focuses an exhibit (a screenshot's button, otherwise the exhibit) and shows all of it that fits. */
function focusExhibit(figure: HTMLElement) {
  const target = figure.querySelector<HTMLElement>('button[data-shot]') ?? figure;
  target.focus({ preventScroll: true });
  const delta = revealDelta(figure.getBoundingClientRect(), {
    top: chromeBottom() + 12,
    bottom: window.innerHeight - 12,
  });
  if (delta !== 0) window.scrollBy(0, delta);
}

function stepExhibit(by: 1 | -1) {
  const list = exhibits();
  if (list.length === 0) return;
  const current = focusedExhibit();
  const at = current ? list.indexOf(current) : -1;
  if (at >= 0) {
    const next = list[at + by];
    if (next) focusExhibit(next);
    return;
  }
  const active = document.activeElement;
  const root = main();
  if (active && root && active !== root && root.contains(active)) {
    // From a section heading or a control: the next exhibit after it, or the last before it.
    const after = (el: HTMLElement) =>
      Boolean(active.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
    const next = by > 0 ? list.find(after) : list.findLast((el) => !after(el));
    if (next) focusExhibit(next);
    return;
  }
  // Nothing focused yet: start at the exhibit at the top of the window.
  const top = chromeBottom();
  const start = list.find((el) => el.getBoundingClientRect().bottom > top) ?? list[0];
  if (start) focusExhibit(start);
}

function stepSection(by: 1 | -1) {
  const root = main();
  if (!root) return;
  const sections = [...root.querySelectorAll<HTMLElement>('section.lazy-section[id]')].filter(
    (s) => !s.hidden && s.querySelector('h2, h3'),
  );
  if (sections.length === 0) return;
  const active = document.activeElement;
  let at = sections.findIndex((s) => active instanceof Node && s.contains(active));
  if (at < 0) {
    const line = chromeBottom() + 16;
    at = sections.findLastIndex((s) => s.getBoundingClientRect().top <= line);
    if (at < 0 && by < 0) return;
  }
  const next = sections[Math.max(0, Math.min(sections.length - 1, at + by))];
  if (next) jumpTo(next.id);
}

/** Enter on a focused video plays it and hands the keys to its player. */
function openFocused(): boolean {
  const figure = focusedExhibit();
  if (!figure || document.activeElement !== figure) return false;
  if (figure.dataset.kind !== 'video') return false;
  const player = figure.querySelector<HTMLElement>('[data-player]');
  player?.focus();
  figure
    .querySelector('video')
    ?.play()
    .catch(() => {
      // Playback can be refused; the player shows the poster and its play button.
    });
  return true;
}

function editFocused(): boolean {
  const trigger = focusedExhibit()?.querySelector<HTMLElement>('[data-edit-trigger]');
  trigger?.click();
  return trigger !== undefined && trigger !== null;
}

/** The session page's keys: j/k between exhibits, [ and ] between sections, Enter, e, u. */
export function useExhibitKeys(): void {
  const navigate = useNavigate();
  useShortcuts('session', {
    'session.next': () => stepExhibit(1),
    'session.prev': () => stepExhibit(-1),
    'session.nextSection': () => stepSection(1),
    'session.prevSection': () => stepSection(-1),
    'session.open': openFocused,
    'session.edit': editFocused,
    'session.back': () => void navigate({ to: '/', search: lastBoardSearch() }),
  });
}
