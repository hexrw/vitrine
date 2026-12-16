// Icons that fit a session (its titles, goal, ticket and first prompt) or a project (its name):
// first the icons common words of software work call for, then what a search of the kept sets
// finds for the text's own words, then a few general ones; with the palette's colours least used
// by the project's recent sessions. For `vitrine icon --suggest` and the picker.
import { and, eq } from 'drizzle-orm';
import type { IconColor } from '../shared/icons.ts';
import type { Db } from './db.ts';
import { givenTitleOf } from './given-titles.ts';
import type { IconSource } from './icon-source.ts';
import { leastUsedColors } from './icon-store.ts';
import * as t from './schema.ts';

/** Words of software work and the icons they call for (Lucide names, checked against the set). */
// biome-ignore format: a table
const CONCEPTS: readonly [RegExp, readonly string[]][] = [
  [/^(bug|bugs|bugfix|crash|regression|broken)$/, ['lucide:bug', 'lucide:bug-off']],
  [/^(fix|fixes|fixing|repair|patch)$/, ['lucide:wrench', 'lucide:bandage']],
  [/^(test|tests|testing|e2e|spec|specs|qa)$/, ['lucide:flask-conical', 'lucide:test-tube-diagonal']],
  [/^(deploy|deploys|release|releases|ship|launch|rollout)$/, ['lucide:rocket', 'lucide:package-check']],
  [/^(database|db|sql|sqlite|postgres|migration|migrations|schema)$/, ['lucide:database', 'lucide:database-zap']],
  [/^(doc|docs|documentation|readme|guide|write|writing)$/, ['lucide:book-open', 'lucide:notebook-pen']],
  [/^(ui|design|css|style|styles|theme|colour|color|palette|look)$/, ['lucide:palette', 'lucide:paintbrush']],
  [/^(icon|icons|logo|image|images|picture)$/, ['lucide:shapes', 'lucide:image']],
  [/^(layout|page|pages|screen|view|row|rows|list)$/, ['lucide:layout-dashboard', 'lucide:panels-top-left']],
  [/^(auth|login|logout|password|token|oauth|session)$/, ['lucide:key-round', 'lucide:lock-keyhole']],
  [/^(security|secure|permission|permissions|gate|csrf)$/, ['lucide:shield-check', 'lucide:shield']],
  [/^(search|find|filter|filters|query)$/, ['lucide:search', 'lucide:filter']],
  [/^(api|endpoint|endpoints|route|routes|server|backend)$/, ['lucide:server', 'lucide:plug']],
  [/^(cli|terminal|shell|command|commands|bash)$/, ['lucide:terminal', 'lucide:square-terminal']],
  [/^(performance|perf|speed|slow|fast|latency|load)$/, ['lucide:gauge', 'lucide:zap']],
  [/^(chart|charts|metrics|usage|stats|analytics|dashboard|cost)$/, ['lucide:chart-line', 'lucide:chart-column']],
  [/^(email|mail|inbox|notification|notifications|notify|alert|alerts)$/, ['lucide:mail', 'lucide:bell']],
  [/^(chat|message|messages|conversation|reply|replies)$/, ['lucide:message-square', 'lucide:messages-square']],
  [/^(payment|payments|checkout|cart|shop|store|order|orders|billing)$/, ['lucide:shopping-cart', 'lucide:credit-card']],
  [/^(calendar|date|dates|day|days|schedule|cron)$/, ['lucide:calendar', 'lucide:calendar-clock']],
  [/^(time|timer|clock|timeout|deadline)$/, ['lucide:clock', 'lucide:timer']],
  [/^(video|videos|record|recording|movie)$/, ['lucide:video', 'lucide:clapperboard']],
  [/^(screenshot|screenshots|camera|capture|photo)$/, ['lucide:camera', 'lucide:scan']],
  [/^(git|branch|branches|merge|commit|rebase|pr|pull|worktree)$/, ['lucide:git-branch', 'lucide:git-pull-request']],
  [/^(review|reviews|audit|check|checks|inspect)$/, ['lucide:eye', 'lucide:clipboard-check']],
  [/^(refactor|cleanup|clean|tidy|simplify)$/, ['lucide:sparkles', 'lucide:brush-cleaning']],
  [/^(ai|claude|model|llm|agent|agents|prompt|prompts|helper)$/, ['lucide:bot', 'lucide:brain']],
  [/^(settings|config|configuration|setup|options|preferences)$/, ['lucide:settings', 'lucide:sliders-horizontal']],
  [/^(file|files|folder|folders|upload|download|storage|disk)$/, ['lucide:folder', 'lucide:hard-drive']],
  [/^(map|maps|location|geo)$/, ['lucide:map', 'lucide:map-pin']],
  [/^(user|users|account|accounts|profile|team|people)$/, ['lucide:user', 'lucide:users']],
  [/^(mobile|phone|ios|android|touch)$/, ['lucide:smartphone', 'lucide:tablet-smartphone']],
  [/^(keyboard|key|keys|shortcut|shortcuts)$/, ['lucide:keyboard', 'lucide:command']],
  [/^(cache|memory|queue|slot|heavy)$/, ['lucide:layers', 'lucide:cpu']],
  [/^(network|http|fetch|cdn|web|internet|offline)$/, ['lucide:globe', 'lucide:wifi']],
  [/^(build|bundle|compile|ci|pipeline|lint)$/, ['lucide:hammer', 'lucide:package']],
  [/^(log|logs|logging|trace|debug|debugging|investigate|investigation)$/, ['lucide:scroll-text', 'lucide:microscope']],
  [/^(import|export|sync|backup|restore)$/, ['lucide:refresh-cw', 'lucide:archive-restore']],
  [/^(delete|remove|trash|archive)$/, ['lucide:trash-2', 'lucide:archive']],
  [/^(ticket|tickets|jira|issue|issues|todo|task|tasks)$/, ['lucide:ticket', 'lucide:list-todo']],
  [/^(game|games|play|fun)$/, ['lucide:gamepad-2', 'lucide:dices']],
  [/^(money|price|prices|budget|invoice)$/, ['lucide:coins', 'lucide:receipt']],
];

/** When the words call for nothing: general, cheerful ones. */
const GENERAL = [
  'lucide:sparkles',
  'lucide:rocket',
  'lucide:compass',
  'lucide:lightbulb',
  'lucide:leaf',
  'lucide:star',
];

const STOP = new Set(
  'the a an and or of to in on for with from at by is it this that be as are was were not no do does did can could should would will just into onto out up down over under about than then there here what which who when where why how all any some more most other such only own same so too very new make made add adds added use uses using get set lets let need needs want wants one two its our your my their them they you we i me us please also now still each every few'.split(
    ' ',
  ),
);

/** The words worth looking up in a text, in order, each once. */
export function keyWords(text: string): string[] {
  const seen = new Set<string>();
  for (const word of text.toLowerCase().split(/[^a-z0-9]+/)) {
    if (word.length < 2 || STOP.has(word) || /^\d+$/.test(word)) continue;
    seen.add(word);
    if (seen.size >= 16) break;
  }
  return [...seen];
}

/** The icons the concepts in these words call for, in the words' order. */
export function conceptIcons(words: readonly string[]): string[] {
  const out: string[] = [];
  for (const word of words) {
    // A plural finds what its singular does: emails, as email.
    const forms = [word, word.replace(/s$/, '')];
    for (const [pattern, names] of CONCEPTS) {
      if (forms.some((f) => pattern.test(f)))
        for (const n of names) if (!out.includes(n)) out.push(n);
    }
  }
  return out;
}

/** What a session is about, as text: its titles, goal, tickets and first prompt. */
export function sessionText(db: Db, sessionId: string): string {
  const row = db
    .select({ name: t.sessions.name, ticket: t.sessions.ticket, summary: t.sessions.summary })
    .from(t.sessions)
    .where(eq(t.sessions.id, sessionId))
    .get();
  const goal = db
    .select({ text: t.workRecords.text })
    .from(t.workRecords)
    .where(and(eq(t.workRecords.sessionId, sessionId), eq(t.workRecords.kind, 'goal')))
    .get();
  const first =
    db
      .select({ text: t.activity.firstPrompt })
      .from(t.activity)
      .where(eq(t.activity.sessionId, sessionId))
      .get()?.text ?? '';
  return [givenTitleOf(db, sessionId), row?.name, goal?.text, row?.summary, first.slice(0, 400)]
    .filter(Boolean)
    .join(' ');
}

/**
 * About `limit` icons for the text: the concepts' first, then the kept sets' best match for each
 * other word, then general ones; and the colours least used by the project's recent sessions.
 */
export async function suggestIcons(
  db: Db,
  source: IconSource,
  text: string,
  {
    projectId = null,
    sessionId = null,
    limit = 6,
    colors = 4,
  }: {
    projectId?: string | null;
    sessionId?: string | null;
    limit?: number;
    colors?: number;
  } = {},
): Promise<{ names: string[]; colors: IconColor[] }> {
  const words = keyWords(text);
  const names = conceptIcons(words).slice(0, limit);
  for (const word of words) {
    if (names.length >= limit) break;
    const found = await source.search(word, { limit: 3 });
    const fresh = found.names.find((n) => !names.includes(n));
    if (fresh) names.push(fresh);
  }
  for (const n of GENERAL) if (names.length < limit && !names.includes(n)) names.push(n);
  return { names, colors: leastUsedColors(db, projectId, sessionId).slice(0, colors) };
}
