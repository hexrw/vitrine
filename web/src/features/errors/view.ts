// What the error surfaces need from the page around them: the model of lib/errors.ts with this
// page's address, build, browser and connection filled in; whether anything typed would be lost by
// a reload; one reload at most for a page left behind by an update; and whether the server now
// serves a newer build than this page's.
import { serverAnswers } from '@/api/live';
import { BUILD } from '@/build';
import { isPairedDevice } from '@/features/remote/caller';
import { describeError, type ErrorContext, type ErrorView } from '@/lib/errors';

export type ViewContext = Omit<ErrorContext, 'at' | 'build' | 'userAgent' | 'online' | 'away'> & {
  at?: number;
};

/** Anything thrown as a surface shows it, with this page's facts. */
export function errorView(thrown: unknown, ctx: ViewContext): ErrorView {
  return describeError(thrown, {
    href: `${window.location.pathname}${window.location.search}`,
    ...ctx,
    at: ctx.at ?? Date.now(),
    build: BUILD,
    userAgent: navigator.userAgent,
    online: serverAnswers(),
    away: isPairedDevice(),
  });
}

/**
 * Whether a reload would lose something typed: a box with text in it (a prompt, an answer, a
 * note). The terminal's own hidden box and search fields do not count.
 */
export function hasUnsavedInput(): boolean {
  for (const box of document.querySelectorAll<HTMLTextAreaElement>('textarea')) {
    if (box.closest('.xterm') || box.readOnly || box.disabled) continue;
    if (box.value.trim() !== '') return true;
  }
  return document.querySelector('[data-unsaved]') !== null;
}

const RELOADED = 'vitrine.reloaded';

/**
 * Reloads the page once for a part that an update replaced, when nothing typed is at stake. Not
 * again within a minute of the last time, so a part that stays missing cannot loop.
 */
export function reloadOnce(): boolean {
  if (hasUnsavedInput()) return false;
  try {
    const last = Number(sessionStorage.getItem(RELOADED) ?? 0);
    if (Date.now() - last < 60_000) return false;
    sessionStorage.setItem(RELOADED, String(Date.now()));
  } catch {
    return false;
  }
  window.location.reload();
  return true;
}

const entryOf = (html: string): string | null =>
  /<script[^>]*type="module"[^>]*src="([^"]+)"/.exec(html)?.[1] ?? null;

/** Whether the server serves a newer build than this page (its entry script differs). */
export async function newerBuild(): Promise<boolean> {
  const mine = document.querySelector('script[type="module"][src]')?.getAttribute('src') ?? null;
  if (!mine) return false;
  try {
    const res = await fetch('/', { cache: 'no-store', headers: { Accept: 'text/html' } });
    if (!res.ok) return false;
    const theirs = entryOf(await res.text());
    return (
      theirs !== null &&
      new URL(theirs, location.href).pathname !== new URL(mine, location.href).pathname
    );
  } catch {
    return false;
  }
}
