// The top of a session's page: its goal and the one summary it shows, the criteria with how each
// was met, the evidence and the files it names, the same way for every session.
import { criterionProof } from '@shared/record-view';
import type {
  ActivityFacts,
  CriterionRecord,
  DiffFile,
  DiffResponse,
  Item,
  WorkRecord,
} from '@shared/types';
import { repositoriesOf } from './diff';
import { CHECK_LABEL, MET_WITHOUT_CHECK } from './glossary-checks';
import { humanActionWords } from './owners-word';
import { plainText } from './timeline';
import { labelOf } from './verified';

/** Where the summary came from: the session's own words, Claude Code's recap, its report, the ask. */
export type SummarySource = 'session' | 'recap' | 'report' | 'prompt';

export interface OverviewSummary {
  text: string;
  source: SummarySource;
}

/**
 * The session's summary, or in its place, in this order: Claude Code's recap of where it
 * stands, its latest report, and what it was first asked. Null when none says anything.
 */
export function overviewSummary(
  summary: string | null,
  facts: Pick<ActivityFacts, 'recap' | 'lastMessage' | 'firstPrompt'> | null,
): OverviewSummary | null {
  const own = summary?.trim();
  if (own) return { text: own, source: 'session' };
  const recap = facts?.recap?.trim();
  if (recap) return { text: recap, source: 'recap' };
  const report = facts?.lastMessage ? plainText(facts.lastMessage) : '';
  if (report) return { text: report, source: 'report' };
  const prompt = facts?.firstPrompt?.trim();
  if (prompt) return { text: prompt, source: 'prompt' };
  return null;
}

/** A run of a text's lines: words as written, or the points of a list. `at`: its line's number. */
export interface SummaryPart {
  kind: 'text' | 'list';
  lines: { at: number; text: string }[];
}

/** A line that only gives the pull request's address, after "Pull request:" or alone. */
const LINK_LINE =
  /^(?:(?:pull request|merge request|PR|MR):\s*https?:\/\/\S+|https?:\/\/\S+\/(?:pull|pull-requests|merge_requests)\/\d+\S*)$/i;
/** The same at the end of a line of words, for the link reports end with. */
const LINK_END = /(?<=[.!?])\s+(?:pull request|merge request|PR|MR):\s*https?:\/\/\S+$/i;
const POINT = /^\s*[•*-]\s+/;

/**
 * A summary's text in the parts it is drawn in: its points as lists, the rest as written. The pull
 * request's address at its end is left out, as the answer block's line has the pull request itself.
 */
export function summaryParts(text: string): SummaryPart[] {
  const lines = text.trimEnd().split('\n');
  const last = lines.length - 1;
  if (last > 0 && LINK_LINE.test((lines[last] ?? '').replace(POINT, '').trim())) lines.pop();
  else lines[last] = (lines[last] ?? '').replace(LINK_END, '');
  return partsOf(lines);
}

/** Any other text in the same parts, all of it kept. */
export const textParts = (text: string): SummaryPart[] => partsOf(text.trimEnd().split('\n'));

function partsOf(lines: readonly string[]): SummaryPart[] {
  const parts: SummaryPart[] = [];
  let ended = false;
  for (const [at, line] of lines.entries()) {
    const kind = POINT.test(line) ? 'list' : 'text';
    let part = parts.at(-1);
    if (!line.trim()) {
      // A blank line ends a paragraph; between two points it is only the list's own air.
      ended = part?.kind === 'text';
      continue;
    }
    if (ended || part?.kind !== kind) {
      part = { kind, lines: [] };
      parts.push(part);
    }
    ended = false;
    part.lines.push({ at, text: kind === 'list' ? line.replace(POINT, '') : line });
  }
  return parts;
}

/** What the session is for: its newest goal that still stands; null when it recorded none. */
export function overviewGoal(records: readonly WorkRecord[]): string | null {
  const goals = records.filter((r) => r.kind === 'goal' && r.state !== 'dropped');
  const newest = goals.reduce<WorkRecord | null>(
    (best, r) => (!best || r.createdAt >= best.createdAt ? r : best),
    null,
  );
  return newest?.text.trim() || null;
}

/** How many tiles of evidence the answer block shows. */
const TILES = 4;

/** The evidence the answer block shows: the newest video first, then the newest pictures. */
export function proofTiles(items: readonly Item[], max = TILES): Item[] {
  const newest = (kind: Item['kind']) =>
    items.filter((i) => i.kind === kind).sort((a, b) => b.createdAt - a.createdAt);
  const [video, ...videos] = newest('video');
  return [...(video ? [video] : []), ...newest('image'), ...videos].slice(0, max);
}

/** As many columns as there are tiles, and two for a single one: a picture, not a banner. */
export const tileColumns = (tiles: number): 2 | 3 | 4 => (tiles >= 4 ? 4 : tiles === 3 ? 3 : 2);

/** An acceptance criterion as a line: whether it is met, and how that was confirmed. */
export interface CriterionLine {
  id: string;
  text: string;
  state: 'met' | 'failed' | 'open';
  how: string | null;
}

/** The criteria that still stand, in the order they were set. `linked`: checks could name them. */
export function criterionLines(records: readonly WorkRecord[], linked: boolean): CriterionLine[] {
  return records
    .filter((r): r is CriterionRecord => r.kind === 'criterion' && r.state !== 'dropped')
    .map((r) => ({
      id: r.id,
      text: r.text,
      state: r.state === 'met' ? 'met' : r.state === 'failed' ? 'failed' : 'open',
      how: r.state === 'met' ? howMet(r, records, linked) : null,
    }));
}

function howMet(
  record: CriterionRecord,
  records: readonly WorkRecord[],
  linked: boolean,
): string | null {
  const proof = criterionProof(record, records);
  if (proof?.by === 'check') return `${CHECK_LABEL[labelOf(proof.check)]}: ${proof.check.text}`;
  if (proof?.by === 'owner' || proof?.by === 'report')
    return `${humanActionWords(proof.record)}: ${proof.record.text}`;
  if (proof?.by === 'reason') return `${MET_WITHOUT_CHECK}: ${proof.why}`;
  return proof?.by === 'none' && linked ? MET_WITHOUT_CHECK : null;
}

/** How many changed files the answer block names. */
const FILES = 5;

/** The files a session changed, across repositories, the most changed first, and how many more. */
export function changedFiles(
  diff: DiffResponse | undefined,
  max = FILES,
): { files: DiffFile[]; more: number } {
  if (!diff) return { files: [], more: 0 };
  const lines = (f: DiffFile) => (f.added ?? 0) + (f.removed ?? 0);
  const all = repositoriesOf(diff)
    .filter((r) => r.state === 'ready')
    .flatMap((r) => r.files)
    .sort((a, b) => lines(b) - lines(a) || a.path.localeCompare(b.path));
  return { files: all.slice(0, max), more: Math.max(0, all.length - max) };
}
