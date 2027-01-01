// What a mark needs that can be tested without a page: the drawing as an image address (the
// server checked the body; an image cannot run or load anything either), the colour's token, and
// how the drawings the page asks for are put into batches, and what a project's or a session's mark
// is drawn from where the palette and search name one. components/icon-mark.tsx draws it.
import type { IconColor } from '@shared/icons';
import type { IconChoice, ProjectRef, SearchHit, Session } from '@shared/types';
import { displayTitle } from './names';

export interface Glyph {
  body: string;
  width: number;
  height: number;
}

/** The drawing as a CSS image: an SVG document of its body, in a data address. */
export const glyphUrl = (g: Glyph): string =>
  `url("data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${g.width} ${g.height}">${g.body}</svg>`,
  )}")`;

/** The same as the source of an image for a canvas, in a colour of its own: it has no page's. */
export const glyphSource = (g: Glyph, colour: string): string =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${g.width}" height="${g.height}" viewBox="0 0 ${g.width} ${g.height}" color="${colour.replace(/[<>&"]/g, '')}">${g.body}</svg>`,
  )}`;

/** A default's letter as a drawing. */
export const letterGlyph = (letter: string): Glyph => ({
  body: `<text x="10" y="15" text-anchor="middle" fill="currentColor" style="font:600 14px system-ui,sans-serif">${letter.replace(/[<>&"]/g, '')}</text>`,
  width: 20,
  height: 20,
});

/** The same as a CSS image, so it is drawn and never part of the text around it. */
export const letterUrl = (letter: string): string => glyphUrl(letterGlyph(letter));

/** The palette colour's token (its light and dark values are in app.css). */
export const inkOf = (color: IconColor): string => `var(--icon-${color})`;

/** The most names one request asks for. */
export const BATCH_MAX = 100;

/**
 * The next request's names: those wanted and not known (nor being asked), at most BATCH_MAX,
 * sorted, so the same rows ask the same address (and the browser's cache answers it).
 */
export const nextBatch = (wanted: Iterable<string>, known: ReadonlyMap<string, unknown>) =>
  [...new Set(wanted)]
    .filter((name) => !known.has(name))
    .sort()
    .slice(0, BATCH_MAX);

/** What a mark is drawn from (IconMark's props): the icon chosen, the name, the default's seed. */
export interface MarkOf {
  icon: IconChoice | null;
  label: string;
  seed: string;
}

/** A project's mark: its default's letter and colour come from its name, as on every page. */
export const projectMark = (p: Pick<ProjectRef, 'name' | 'icon'>): MarkOf => ({
  icon: p.icon ?? null,
  label: p.name,
  seed: p.name,
});

/** A session's mark from the board's card: the name it shows under, its Claude session id. */
export const cardMark = (
  s: Pick<Session, 'id' | 'name' | 'cwd' | 'ticket' | 'icon'> & { givenTitle?: string | null },
): MarkOf => ({ icon: s.icon ?? null, label: displayTitle(s).name, seed: s.id });

/**
 * A search hit's mark: a hit that is a session shows the session's (`card`, its board card's mark,
 * or its default from the hit's title while the board does not hold it); a hit inside a session or
 * a ticket shows its kind instead, so none. Search finds no projects.
 */
export function hitMark(
  hit: Pick<SearchHit, 'kind' | 'sessionId' | 'title'>,
  card: MarkOf | undefined,
): MarkOf | null {
  if (hit.kind !== 'session' || !hit.sessionId) return null;
  return card ?? { icon: null, label: hit.title ?? '', seed: hit.sessionId };
}
