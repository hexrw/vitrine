// A session's story (docs/web.md, "The story"): what it did in time order, built from what its page
// already loads: the first prompt, its records, its items, its commits, the pull requests it opened
// and the project sections it filled. Neighbours of one kind (checks, commits, items, criteria,
// decisions, changes outside version control) fold into one step; each step reads as one line.
// Pure, so the web tests run it without a DOM.
import { type DecisionGroup, decisionGroup } from '@shared/record-view';
import type { CommitInfo, Item, WorkRecord } from '@shared/types';
import { dayTitle, isoDay } from './days';
import { STORY } from './glossary-story';
import { onlyRecorded } from './owners-word';

export type StoryKind =
  | 'asked'
  | 'goal'
  | 'criterion'
  | 'decision'
  | 'owner'
  | 'check'
  | 'question'
  | 'action'
  | 'untracked'
  | 'item'
  | 'commit'
  | 'pr'
  | 'section';

/** How a step is marked: done well, failed, waiting on the owner, the owner's own, or plain. */
export type StoryTone = 'plain' | 'ok' | 'fail' | 'wait' | 'you';

export interface StoryEvent {
  kind: StoryKind;
  at: number;
  /** Unique in the story: the record's, item's or section's id, the commit's hash. */
  key: string;
  /** Its one line: the record's text, the commit's subject, the item's or section's title. */
  text: string;
  /** A question's answer, in the owner's words; null otherwise. */
  answer: string | null;
  tone: StoryTone;
  /**
   * What it says that is not its kind alone: a check's result, the owner's category, open, which
   * of its groups a decision is in (a choice, a finding, something left out).
   */
  state: string | null;
  /** The items shown with it: a record's evidence, a section's items, the item itself. */
  itemIds: number[];
  /** An item's kind (item events only). */
  itemKind: Item['kind'] | null;
}

export interface StoryStep {
  kind: StoryKind;
  key: string;
  /** When its first event happened. */
  at: number;
  tone: StoryTone;
  events: StoryEvent[];
  /** Every event's items, once each, in order. */
  itemIds: number[];
}

export interface StorySources {
  firstPrompt?: { text: string; at: number } | null;
  records?: readonly WorkRecord[];
  items?: readonly Item[];
  commits?: readonly CommitInfo[];
  /** The pull requests the session opened, when (the timeline's pr entries). */
  pullRequests?: readonly { at: number; title: string | null; url: string | null }[];
  sections?: readonly {
    id: string;
    title: string;
    filledAt: number | null;
    itemIds: readonly number[];
  }[];
}

const PROMPT_CHARS = 280;

/** One line of text: white space folded, cut at `max` characters with an ellipsis. */
export function oneLine(text: string, max = PROMPT_CHARS): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

const event = (
  fields: Pick<StoryEvent, 'kind' | 'at' | 'key' | 'text'> & Partial<StoryEvent>,
): StoryEvent => ({
  answer: null,
  tone: 'plain',
  state: null,
  itemIds: [],
  itemKind: null,
  ...fields,
});

function recordEvent(r: WorkRecord): StoryEvent | null {
  const base = { at: r.createdAt, key: `record-${r.id}`, text: r.text, itemIds: [...r.evidence] };
  switch (r.kind) {
    case 'goal':
      return event({ ...base, kind: 'goal' });
    case 'criterion':
      return event({ ...base, kind: 'criterion' });
    case 'decision':
      return event({ ...base, kind: 'decision', state: decisionGroup(r) });
    case 'verification':
      return event({
        ...base,
        kind: 'check',
        state: r.state,
        tone: r.state === 'passed' ? 'ok' : r.state === 'partial' ? 'wait' : 'fail',
      });
    case 'untracked':
      return event({
        ...base,
        kind: 'untracked',
        state: r.state,
        tone: r.state === 'open' ? 'wait' : 'plain',
      });
    case 'question':
      return event({
        ...base,
        kind: 'question',
        state: r.state,
        answer: r.answer,
        tone: r.state === 'open' ? 'wait' : 'plain',
      });
    case 'action':
      return event({
        ...base,
        kind: 'action',
        state: r.state,
        tone: r.state === 'open' ? 'wait' : 'plain',
      });
    case 'human':
      // Taken back, or recorded by mistake: not part of the story.
      if (r.state === 'retracted') return null;
      return event({
        ...base,
        kind: 'owner',
        state: onlyRecorded(r) ? 'recorded' : r.category,
        tone: 'you',
      });
    default:
      return null;
  }
}

/**
 * Every event of the story, oldest first; events at the same moment keep the order of their
 * sources (the prompt, records, sections, items, commits, pull requests). An item cited by a
 * record or a section shows with it, not as an event of its own.
 */
export function storyEvents({
  firstPrompt = null,
  records = [],
  items = [],
  commits = [],
  pullRequests = [],
  sections = [],
}: StorySources): StoryEvent[] {
  const events: StoryEvent[] = [];
  if (firstPrompt?.text.trim()) {
    events.push(
      event({ kind: 'asked', at: firstPrompt.at, key: 'asked', text: oneLine(firstPrompt.text) }),
    );
  }
  for (const r of records) {
    const e = recordEvent(r);
    if (e) events.push(e);
  }
  for (const s of sections) {
    if (s.filledAt === null) continue;
    events.push(
      event({
        kind: 'section',
        at: s.filledAt,
        key: `section-${s.id}`,
        text: s.title,
        itemIds: [...s.itemIds],
      }),
    );
  }
  const cited = new Set(events.flatMap((e) => e.itemIds));
  for (const item of items) {
    if (cited.has(item.id)) continue;
    events.push(
      event({
        kind: 'item',
        at: item.createdAt,
        key: `item-${item.id}`,
        text: item.title ?? '',
        itemIds: [item.id],
        itemKind: item.kind,
      }),
    );
  }
  commits.forEach((c, i) => {
    events.push(
      event({
        kind: 'commit',
        at: c.at,
        key: `commit-${c.sha ?? i}`,
        text: c.subject ?? c.sha ?? '',
      }),
    );
  });
  pullRequests.forEach((p, i) => {
    events.push(
      event({ kind: 'pr', at: p.at, key: `pr-${p.url ?? i}`, text: p.title ?? p.url ?? '' }),
    );
  });
  return events
    .map((e, i) => ({ e, i }))
    .sort((a, b) => a.e.at - b.e.at || a.i - b.i)
    .map(({ e }) => e);
}

/** Kinds whose neighbours fold into one step. */
const FOLDS: ReadonlySet<StoryKind> = new Set([
  'criterion',
  'decision',
  'check',
  'untracked',
  'item',
  'commit',
]);

/** A step's mark: a failure first, then what waits on the owner, then a pass, else its first's. */
function toneOf(events: readonly StoryEvent[]): StoryTone {
  const tones = new Set(events.map((e) => e.tone));
  if (tones.has('fail')) return 'fail';
  if (tones.has('wait')) return 'wait';
  if (tones.has('ok')) return 'ok';
  return events[0]?.tone ?? 'plain';
}

/** Neighbouring events of one kind that folds, as one step; every other event a step of its own. */
export function groupStory(events: readonly StoryEvent[]): StoryStep[] {
  const groups: StoryEvent[][] = [];
  for (const e of events) {
    const last = groups.at(-1);
    if (last && FOLDS.has(e.kind) && last[0]?.kind === e.kind) last.push(e);
    else groups.push([e]);
  }
  return groups.flatMap((list) => {
    const first = list[0];
    if (!first) return [];
    return [
      {
        kind: first.kind,
        key: first.key,
        at: first.at,
        tone: toneOf(list),
        events: list,
        itemIds: [...new Set(list.flatMap((e) => e.itemIds))],
      },
    ];
  });
}

/** The story of a session: its events, oldest first, neighbours of one kind folded. */
export const storyOf = (sources: StorySources): StoryStep[] => groupStory(storyEvents(sources));

/** One day of the story: its steps, under a small heading that names the day. */
export interface StoryDay {
  day: string;
  title: string;
  steps: StoryStep[];
}

/** The steps by the day each happened on, in this machine's time, their order kept. */
export function storyDays(steps: readonly StoryStep[], now: number, locale?: string): StoryDay[] {
  const today = isoDay(now);
  const days: StoryDay[] = [];
  for (const step of steps) {
    const day = isoDay(step.at);
    const last = days.at(-1);
    if (last?.day === day) last.steps.push(step);
    else days.push({ day, title: dayTitle(day, today, locale), steps: [step] });
  }
  return days;
}

const NONE: ReadonlySet<number> = new Set();

export interface StepLine {
  /** What happened, in a few words: "You asked", "Made 6 commits", "Checked". */
  lead: string;
  /** Its first event's line; empty when there is nothing more to say. */
  text: string;
  /** A question's answer, in the owner's words. */
  answer: string | null;
  /** The other events' lines, for a step of several. */
  rest: string[];
}

const CHECK_STATES = ['passed', 'failed', 'partial', 'blocked'] as const;
const OWNER_CATEGORIES = Object.keys(STORY.owner) as (keyof typeof STORY.owner)[];

/** The order a step of decisions counts its groups in: the choices first. */
const DECISIONS_TOLD: readonly DecisionGroup[] = ['decisions', 'findings', 'leftOut'];

/** "Made 3 decisions", or with findings or things left out among them "3 decisions, 2 findings". */
function decisionsLead(events: readonly StoryEvent[]): string {
  const told = DECISIONS_TOLD.map((group) => ({
    group,
    n: events.filter((e) => e.state === group).length,
  })).filter(({ n }) => n > 0);
  const [only, ...others] = told;
  if (only && others.length === 0) return STORY[only.group](only.n);
  return told.map(({ group, n }) => STORY.mixed[group](n)).join(', ');
}

function leadOf(step: StoryStep): string {
  const first = step.events[0];
  const n = step.events.length;
  const state = first?.state ?? null;
  switch (step.kind) {
    case 'asked':
      return STORY.asked;
    case 'goal':
      return STORY.goal;
    case 'criterion':
      return STORY.criteria(n);
    case 'decision':
      return decisionsLead(step.events);
    case 'owner': {
      const category = OWNER_CATEGORIES.find((c) => c === state) ?? 'other';
      return STORY.owner[category];
    }
    case 'check': {
      if (n > 1) return STORY.checks(n, step.events.filter((e) => e.tone === 'fail').length);
      const result = CHECK_STATES.find((c) => c === state) ?? 'passed';
      return STORY.check[result];
    }
    case 'question':
      return state === 'open' ? STORY.question.open : STORY.question.closed;
    case 'action':
      return state === 'open' ? STORY.action.open : STORY.action.closed;
    case 'untracked':
      return STORY.untracked(n);
    case 'item': {
      const kinds = new Set(step.events.map((e) => e.itemKind));
      const only = kinds.size === 1 ? first?.itemKind : null;
      return STORY.items(n, only === 'video' || only === 'image' ? only : null);
    }
    case 'commit':
      return STORY.commits(n);
    case 'pr':
      return STORY.pr;
    case 'section':
      return STORY.section;
  }
}

/**
 * An open question's record id: its one answer box is in the answer block above, and its step
 * offers a way there. Null for any other step, and once the question is answered or closed.
 */
export function openQuestionId(step: StoryStep): string | null {
  const first = step.events[0];
  if (step.kind !== 'question' || first?.state !== 'open') return null;
  return first.key.startsWith('record-') ? first.key.slice('record-'.length) : null;
}

/** A step in one line: what happened and its first line; the rest of a folded step beneath. */
export function stepLine(step: StoryStep, shown: ReadonlySet<number> = NONE): StepLine {
  const [first, ...others] = step.events;
  // An item shown under the step has its name there.
  const named = (e: StoryEvent) => e.kind !== 'item' || !e.itemIds.some((id) => shown.has(id));
  const text = first && named(first) ? first.text : '';
  return {
    lead: leadOf(step),
    text: step.kind === 'asked' ? `“${text}”` : oneLine(text),
    answer: first?.answer ? oneLine(first.answer) : null,
    rest: others
      .filter(named)
      .map((e) => oneLine(e.text))
      .filter((t) => t !== ''),
  };
}
