// Commands that keep a session's work records: the card the owner reads
// instead of the transcript. Each prints the record's short name (g1, c2, v1)
// for later commands; `vitrine card` prints them all and what is missing.
import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { withAskLine } from '../core/access-ask.ts';
import { buildCard, type Card, parseRef, refOf } from '../core/card.ts';
import { verifiedText } from '../core/checks.ts';
import type { Db } from '../core/db.ts';
import { noteQuestion } from '../core/late-answers.ts';
import { sessionUrl } from '../core/paths.ts';
import { sectionsForSession } from '../core/project-sections.ts';
import {
  type AskAttachment,
  AskError,
  type AskOption,
  askQuestions,
  outcomeText,
  parseTable,
  WAIT_MAX_S,
  waitForAnswers,
} from '../core/questions.ts';
import {
  type ClosedVia,
  closeRecord,
  createRecord,
  HUMAN_CATEGORIES,
  listRecords,
  RecordError,
  updateRecord,
} from '../core/records.ts';
import { setTaskType } from '../core/store.ts';
import { listSuggestions, targetText } from '../core/suggestions.ts';
import { NOTHING_UNTRACKED, TASK_TYPE_DEFS, taskTypeDef } from '../core/task-types.ts';
import { reportedCheck } from '../shared/owners-check.ts';
import { criterionProof, type DecisionGroup, decisionGroups } from '../shared/record-view.ts';
import {
  type CriterionRecord,
  type HumanActionCategory,
  type QuestionRecord,
  RECORD_STATES,
  type RecordKind,
  type UntrackedTarget,
  type VerificationMethod,
  type WorkRecord,
} from '../shared/types.ts';
import { type CommandSpec, die, type Input, type OptionSpec } from './args.ts';
import { ASK_TURNED_BACK, checkAsk } from './ask-check.ts';
import {
  EVIDENCE,
  isFile,
  itemIdsOf,
  keepOwnersWord,
  missingLine,
  openSession,
  printHints,
  printView,
  resolveRef,
  textOrStdin,
  warn,
} from './common.ts';
import { sectionLines } from './sections.ts';

const METHODS: readonly VerificationMethod[] = [
  'test',
  'command',
  'browser',
  'screen',
  'code',
  'other',
];
const RESULTS = RECORD_STATES.verification.closed;
const TARGETS: readonly UntrackedTarget[] = ['server', 'database', 'service', 'file', 'other'];

/** Store errors (bad input) become command errors. */
function guard<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof RecordError) die(error.message);
    throw error;
  }
}

const quoted = (text: string) => `"${text.length > 70 ? `${text.slice(0, 69)}…` : text}"`;

function printRecord(verb: string, record: WorkRecord | null, extra = ''): void {
  if (!record) die('no such session', 1);
  console.log(`${verb} ${refOf(record)} ${record.kind} ${quoted(record.text)}${extra}`);
}

function create(db: Db, sid: string, input: Record<string, unknown>): WorkRecord {
  const record = guard(() => createRecord(db, sid, input, 'agent'));
  if (!record) die('no such session', 1);
  return record;
}

function evidenceText(ids: number[]): string {
  return ids.length > 0 ? ` (evidence ${ids.map((id) => `#${id}`).join(' ')})` : '';
}

// ------------------------------------------------------------------- goal

function goal(input: Input): void {
  const text = input.str('text') ?? '';
  const { db, sid } = openSession(input);
  const current = listRecords(db, sid).find((r) => r.kind === 'goal' && r.state === 'open');
  if (current) {
    printRecord(
      'updated',
      guard(() => updateRecord(db, current.id, { text }, 'agent')),
    );
    return;
  }
  printRecord('recorded', create(db, sid, { kind: 'goal', text }));
}

function criterion(input: Input): void {
  const texts = input.strs('texts');
  const doneWhen = input.strs('done-when');
  if (doneWhen.length > texts.length) {
    die('criterion: one --done-when per criterion at most, matched in order');
  }
  const { db, sid } = openSession(input);
  texts.forEach((text, n) => {
    const when = doneWhen[n];
    printRecord(
      'recorded',
      create(db, sid, { kind: 'criterion', text, ...(when ? { doneWhen: when } : {}) }),
    );
  });
}

/** "OPTION" or "OPTION: why it lost". */
function rejectedOption(text: string): { option: string; why: string | null } {
  const at = text.indexOf(': ');
  return at < 0
    ? { option: text, why: null }
    : { option: text.slice(0, at), why: text.slice(at + 2) };
}

function decision(input: Input): void {
  const { db, sid } = openSession(input);
  const record = create(db, sid, {
    kind: 'decision',
    text: input.str('text') ?? '',
    ...(input.str('why') !== undefined ? { why: input.str('why') } : {}),
    ...(input.strs('rejected').length > 0
      ? { rejected: input.strs('rejected').map(rejectedOption) }
      : {}),
    ...(input.flag('finding') ? { finding: true } : {}),
    ...(input.flag('out-of-scope') ? { outOfScope: true } : {}),
  });
  printRecord('recorded', record);
}

/** The optional fields that say how a check was confirmed, from the options given. */
function checkFields(input: Input): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  const options: [string, string][] = [
    ['cmd', 'command'],
    ['at', 'at'],
    ['expect', 'expect'],
    ['check-yourself', 'checkYourself'],
    ['na', 'na'],
    ['notes', 'notes'],
    ['why', 'why'],
    ['red', 'red'],
  ];
  for (const [option, field] of options) {
    const value = input.str(option);
    if (value !== undefined) fields[field] = value;
  }
  const steps = input.strs('step');
  if (steps.length > 0) fields.steps = steps;
  return fields;
}

function verify(input: Input): void {
  const notVerified = input.flag('not-verified');
  const result = input.str('result');
  const how = input.str('how');
  // `--meets c1,c2` as well as one option each.
  const meets = [
    ...new Set(
      input
        .strs('meets')
        .flatMap((refs) => refs.split(','))
        .map((ref) => ref.trim())
        .filter(Boolean),
    ),
  ];
  if (notVerified) {
    if (result !== undefined) die('verify: --not-verified has no --result');
    if (!input.str('why')) die('verify: --not-verified needs --why "why it was not checked"');
    if (meets.length > 0) die('verify: a check that was not verified meets no criteria');
    if (input.str('red')) die('verify: --red goes with a check that ran, not --not-verified');
  } else {
    if (!how) die(`verify: say how it was checked with --how (${METHODS.join(', ')})`);
    if (!result) die(`verify: give its --result (${RESULTS.join(', ')})`);
    if (input.str('why') !== undefined) die('verify: --why goes with --not-verified');
  }
  if (meets.length > 0 && result !== 'passed') die('verify: only a passed check meets criteria');
  const evidence = itemIdsOf(input);
  const { db, sid } = openSession(input);
  const criteria = meets.map((ref) => {
    const record = resolveRef(db, sid, ref);
    if (record.kind !== 'criterion') die(`verify: ${ref} is a ${record.kind}, not a criterion`);
    return record;
  });
  const record = create(db, sid, {
    kind: 'verification',
    text: input.str('text') ?? '',
    ...(notVerified ? { notVerified: true } : { state: result }),
    ...(how ? { method: how } : {}),
    ...checkFields(input),
    ...(criteria.length > 0 ? { meets: criteria.map((c) => c.id) } : {}),
    ...(evidence.length > 0 ? { evidence } : {}),
  });
  printRecord(
    'recorded',
    record,
    ` ${notVerified ? 'not checked' : result}${evidenceText(record.evidence)}`,
  );
  for (const c of criteria) {
    const ids = [...new Set([...c.evidence, ...evidence])];
    const met = guard(() => updateRecord(db, c.id, { state: 'met', evidence: ids }, 'agent'));
    printRecord('marked', met, ` met${evidenceText(met?.evidence ?? [])}`);
  }
}

const DATABASE_SCHEMES =
  /^(postgres(ql)?|mysql|mariadb|mongodb(\+srv)?|rediss?|clickhouse|sqlite|mssql|sqlserver|oracle|cassandra|neo4j)$/;
const SERVER_SCHEMES = /^(ssh|sftp|scp|rsync|telnet)$/;
const SERVICE_SCHEMES = /^(https?|wss?|s3|gs|ftps?|az|abfss?)$/;

/**
 * What --where names, when that is plain: a path is a file; host:path,
 * user@host or an ssh:// URL a server; a database URL (postgres://...) a
 * database; another URL (https://, s3://) a service. Several places,
 * separated by commas, must agree. Null when it is not plain.
 */
export function inferTarget(where: string): UntrackedTarget | null {
  const places = where
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (places.length > 1) {
    const kinds = new Set(places.map(inferTarget));
    const [only] = kinds;
    return kinds.size === 1 && only ? only : null;
  }
  const w = places[0] ?? '';
  if (/^(~(\/|$)|\/|\.\.?\/)/.test(w)) return 'file';
  const scheme = /^([a-z][\w+.-]*):\/\//i.exec(w)?.[1]?.toLowerCase();
  if (scheme) {
    if (DATABASE_SCHEMES.test(scheme)) return 'database';
    if (SERVER_SCHEMES.test(scheme)) return 'server';
    if (SERVICE_SCHEMES.test(scheme)) return 'service';
    return null;
  }
  if (/^[\w.-]+@[\w.-]+/.test(w) || /^[\w.-]+:(\/|~)/.test(w)) return 'server';
  return null;
}

function untracked(input: Input): void {
  const { db, sid } = openSession(input);
  if (input.flag('none')) {
    printRecord('recorded', create(db, sid, { kind: 'decision', text: NOTHING_UNTRACKED }));
    return;
  }
  const text = input.str('text');
  const where = input.str('where');
  if (!text || !where) die('untracked: give what changed and --where (or --none)');
  const target = (input.str('target') as UntrackedTarget | undefined) ?? inferTarget(where);
  if (!target) {
    die(`untracked: say what --where is with --target (${TARGETS.join(', ')})`);
  }
  const undo = input.str('undo');
  const evidence = itemIdsOf(input);
  const record = create(db, sid, {
    kind: 'untracked',
    text,
    target,
    where,
    ...(undo !== undefined ? { undo } : {}),
    ...(evidence.length > 0 ? { evidence } : {}),
  });
  printRecord('recorded', record);
  if (!undo) warn(`no --undo: add how to undo it with vitrine mark ${refOf(record)} --undo "..."`);
}

/** An item id (41 or #41) or a file path, as --attach and --option-attach take them. */
function attachmentOf(value: string): AskAttachment {
  return /^#?\d+$/.test(value)
    ? { kind: 'item', itemId: Number(value.replace('#', '')) }
    : { kind: 'file', path: value };
}

/** `vitrine question q7 remember "..."` and `went-on "..."`: the session's notes on its own question. */
async function questionNote(input: Input, ref: string, act: string): Promise<void> {
  if (!parseRef(ref) && !/^[\w-]{8,64}$/.test(ref)) {
    die(
      'question: give the question as one quoted argument (or q7 remember "...", q7 went-on "...")',
    );
  }
  if (act !== 'remember' && act !== 'went-on') {
    die(`question: ${ref} takes remember "..." or went-on "...", not ${act}`);
  }
  const words = input.str('words');
  if (words === undefined) die(`question: say what: vitrine question ${ref} ${act} "..."`);
  const text = await textOrStdin(words);
  const { db, sid } = openSession(input);
  const record = resolveRef(db, sid, ref);
  if (record.kind !== 'question') die(`question: ${ref} is a ${record.kind}, not a question`);
  const kind = act === 'remember' ? 'remember' : 'wentOn';
  const noted = guard(() => noteQuestion(db, sid, record.id, kind, text));
  if (kind === 'remember') {
    printRecord('noted for', noted, ': it comes back to you with a late answer');
    return;
  }
  printRecord('went on without', noted, ': still open for the owner, and nothing waits on it');
  if (!noted.remember) {
    warn(
      `no note for a late answer: vitrine question ${refOf(noted)} remember "..." says what you will need`,
    );
  }
}

async function question(input: Input): Promise<void> {
  const act = input.str('act');
  const named = input.str('text') ?? '';
  if (act !== undefined) return await questionNote(input, named, act);
  if (parseRef(named)) {
    die(
      `question: ${named} is the name of a question: add remember "..." or went-on "...", or read it with vitrine action ${named}`,
    );
  }
  const reads = ['detail', 'diagram', 'remember'] as const;
  if (reads.filter((name) => input.str(name) === '-').length > 1) {
    die('question: only one of --detail, --diagram and --remember can read standard input');
  }
  const options: AskOption[] = [];
  for (const { name, value } of input.sequence(['option', 'tip', 'explain', 'option-attach'])) {
    if (name === 'option') {
      options.push({ label: value });
      continue;
    }
    const last = options.at(-1);
    if (!last) die(`question: --${name} belongs to the --option before it: give that first`);
    if (name === 'option-attach') {
      last.attachments = [...(last.attachments ?? []), attachmentOf(value)];
      continue;
    }
    const field = name === 'tip' ? 'tip' : 'detail';
    if (last[field] != null) die(`question: one --${name} per --option ("${last.label}")`);
    last[field] = value;
  }
  const attachments: AskAttachment[] = input.strs('attach').map(attachmentOf);
  const diagram = input.str('diagram');
  if (diagram !== undefined) {
    if (diagram !== '-' && !isFile(diagram)) die(`question: no such file: ${diagram}`);
    attachments.push({
      kind: 'mermaid',
      source: diagram === '-' ? await textOrStdin('-') : readFileSync(diagram, 'utf8'),
    });
  }
  const table = input.str('table');
  if (table !== undefined) {
    if (!isFile(table)) die(`question: no such file: ${table}`);
    const parsed = parseTable(readFileSync(table, 'utf8'), extname(table).toLowerCase() === '.tsv');
    attachments.push({ kind: 'table', ...parsed });
  }
  const wait = input.num('wait');
  if (wait !== undefined && (wait < 1 || wait > WAIT_MAX_S)) {
    die(`question: --wait takes 1 to ${WAIT_MAX_S} seconds`);
  }
  const given = input.str('detail');
  const detail = given !== undefined ? await textOrStdin(given) : undefined;
  const note = input.str('remember');
  const remember = note !== undefined ? await textOrStdin(note) : undefined;
  const { db, sid } = openSession(input);
  const fallback = input.str('default');
  const text = input.str('text') ?? '';
  // A question that reads like a missing login or tool: Vitrine looks first (ask-check.ts); one
  // offering options is a decision, recorded at once.
  const checked = await checkAsk(db, sid, text, {
    from: 'question',
    options: options.length,
    looked: input.flag('looked'),
    lookedName: '--looked',
  });
  if (checked && !checked.pass) {
    console.log(checked.text);
    process.exitCode = ASK_TURNED_BACK;
    return;
  }
  if (checked?.text) console.log(checked.text);
  const told = withAskLine(detail, checked?.line ?? null);
  let record: QuestionRecord;
  try {
    const [made] = await askQuestions(db, sid, [
      {
        text,
        ...(fallback !== undefined ? { defaultAction: fallback } : {}),
        ...(told !== null ? { detail: told } : {}),
        ...(options.length > 0 ? { options } : {}),
        ...(input.flag('multiple') ? { multiple: true } : {}),
        ...(input.flag('options-only') ? { freeText: false } : {}),
        ...(attachments.length > 0 ? { attachments } : {}),
        ...(remember !== undefined ? { remember } : {}),
      },
    ]);
    if (!made) die('no such session', 1);
    record = made;
  } catch (error) {
    if (error instanceof AskError) die(`question: ${error.message}`);
    throw error;
  }
  printRecord('recorded', record);
  if (!fallback)
    warn(
      `no --default: say what you will do if nobody answers (vitrine mark ${refOf(record)} --default "...")`,
    );
  if (wait !== undefined) {
    console.log(outcomeText(await waitForAnswers(db, [record.id], { seconds: wait })));
  }
}

/**
 * The category of `vitrine human` without a category flag: an answer to the question --re names
 * is information the owner supplied, and what closes the action item it names a step they did;
 * null for anything else, which needs the flag.
 */
export function defaultCategory(related: WorkRecord | null): HumanActionCategory | null {
  if (related?.kind === 'question') return 'supplied';
  if (related?.kind === 'action') return 'manual';
  return null;
}

function human(input: Input): void {
  const categories = HUMAN_CATEGORIES.filter((c) => input.flag(c));
  if (categories.length > 1 || (categories.length === 0 && !input.str('re'))) {
    die(`human: give exactly one of ${HUMAN_CATEGORIES.map((c) => `--${c}`).join(', ')}`);
  }
  if (input.flag('asked') === input.flag('own')) {
    die('human: give --asked (the session asked for it) or --own (the human did it unasked)');
  }
  const evidence = itemIdsOf(input);
  const { db, sid } = openSession(input);
  const re = input.str('re');
  const related = re ? resolveRef(db, sid, re) : null;
  const category = categories[0] ?? defaultCategory(related);
  if (!category) {
    die(`human: give exactly one of ${HUMAN_CATEGORIES.map((c) => `--${c}`).join(', ')}`);
  }
  const text = input.str('text') ?? '';
  const record = create(db, sid, {
    kind: 'human',
    text,
    category,
    asked: input.flag('asked'),
    ...(related ? { relatesTo: related.id } : {}),
    ...(evidence.length > 0 ? { evidence } : {}),
  });
  printRecord('recorded', record, related ? ` (re ${refOf(related)})` : '');
  // Settled in the chat: the record says so (SettledBy 'chat').
  const chat = { internal: { closedVia: 'chat' satisfies ClosedVia } };
  if (related?.kind === 'question' && related.state === 'open') {
    const answered = guard(() =>
      closeRecord(db, related.id, { state: 'answered', answer: text }, 'agent', chat),
    );
    printRecord('marked', answered, ' answered');
  }
  // What the owner did closes the action item it concerns.
  if (related?.kind === 'action' && related.state === 'open') {
    const done = guard(() => closeRecord(db, related.id, { state: 'done' }, 'agent', chat));
    printRecord('marked', done, ' done');
  }
}

// ------------------------------------------------------------------- mark

/** Option name -> the record field it sets, and the kinds that have it. */
const FIELD_OPTIONS: [string, string, readonly RecordKind[]][] = [
  [
    'text',
    'text',
    ['goal', 'criterion', 'decision', 'verification', 'untracked', 'question', 'human', 'action'],
  ],
  ['why', 'why', ['decision', 'action', 'verification']],
  ['notes', 'notes', ['verification']],
  ['cmd', 'command', ['verification']],
  ['at', 'at', ['verification']],
  ['expect', 'expect', ['verification']],
  ['red', 'red', ['verification']],
  ['check-yourself', 'checkYourself', ['verification']],
  ['na', 'na', ['verification', 'criterion']],
  ['done-when', 'doneWhen', ['criterion']],
  ['where', 'where', ['untracked', 'action']],
  ['undo', 'undo', ['untracked']],
  ['default', 'defaultAction', ['question']],
  ['answer', 'answer', ['question']],
];

/** A question or an action item moved to a closing state, whose --why is why it was closed. */
function closesTodo(kind: RecordKind, state: string | undefined): boolean {
  if (kind !== 'question' && kind !== 'action') return false;
  return state !== undefined && (RECORD_STATES[kind].closed as readonly string[]).includes(state);
}

function mark(input: Input): void {
  const ref = input.str('ref') ?? '';
  const state = input.str('state');
  const evidence = itemIdsOf(input);
  const { db, sid } = openSession(input);
  const record = resolveRef(db, sid, ref);
  const patch: Record<string, unknown> = {};
  if (state !== undefined) {
    const states = [...RECORD_STATES[record.kind].open, ...RECORD_STATES[record.kind].closed];
    if (!(states as readonly string[]).includes(state)) {
      die(`mark: a ${record.kind} is one of ${states.join(', ')}, not ${state}`);
    }
    patch.state = state;
  }
  for (const [option, field, kinds] of FIELD_OPTIONS) {
    const value = input.str(option);
    if (value === undefined) continue;
    // --why with dropped (or done) is why a question or an action item was closed.
    if (option === 'why' && closesTodo(record.kind, state)) {
      patch.closedWhy = value;
      continue;
    }
    if (!kinds.includes(record.kind)) die(`mark: --${option} does not apply to a ${record.kind}`);
    patch[field] = value;
  }
  const steps = input.strs('step');
  if (steps.length > 0) {
    if (record.kind !== 'verification') die(`mark: --step does not apply to a ${record.kind}`);
    patch.steps = steps;
  }
  for (const [option, field] of [
    ['finding', 'finding'],
    ['out-of-scope', 'outOfScope'],
  ] as const) {
    if (!input.flag(option)) continue;
    if (record.kind !== 'decision') die(`mark: --${option} does not apply to a ${record.kind}`);
    patch[field] = true;
  }
  if (evidence.length > 0) patch.evidence = [...new Set([...record.evidence, ...evidence])];
  if (Object.keys(patch).length === 0) die('mark: give a state, -e ID or a field to change');
  keepOwnersWord('mark', record, patch);
  const updated = guard(() => updateRecord(db, record.id, patch, 'agent'));
  printRecord('marked', updated, ` ${updated?.state ?? ''}${evidenceText(evidence)}`);
}

// ------------------------------------------------------------------- type

function typeCommand(input: Input): void {
  const name = input.str('name');
  const { db, sid } = openSession(input);
  if (name === undefined) {
    const card = buildCard(db, sid);
    console.log(typeLine(card));
    for (const d of TASK_TYPE_DEFS) console.log(`  ${d.name.padEnd(14)} ${d.description}`);
    console.log(`  ${'none'.padEnd(14)} not real work: no records expected`);
    return;
  }
  if (name !== 'none' && !taskTypeDef(name)) {
    die(`type: one of ${TASK_TYPE_DEFS.map((d) => d.name).join(', ')}, or none`);
  }
  const outcome = setTaskType(db, sid, name === 'none' ? null : name, 'agent');
  const card = buildCard(db, sid);
  if (outcome === 'kept') {
    console.log(`kept: the owner set this session's type (${card.session?.taskType ?? 'none'})`);
    return;
  }
  console.log(typeLine(card));
  if (card.type) console.log(`keep: ${card.type.keep}`);
}

// ------------------------------------------------------------------- card

/** The card's lines in order: a kind of record, or one group of the decisions. */
const SECTIONS: [RecordKind | DecisionGroup, string][] = [
  ['goal', 'goal'],
  ['criterion', 'criteria'],
  ['findings', 'findings'],
  ['decisions', 'decisions'],
  ['leftOut', 'left out'],
  ['verification', 'checks'],
  ['untracked', 'untracked'],
  ['question', 'needs you'],
  ['action', 'to do'],
  ['human', 'human'],
];

const BY: Record<string, string> = {
  classifier: 'the classifier',
  agent: 'this session',
  owner: 'the owner',
};

function typeLine(card: Card): string {
  const s = card.session;
  if (card.type) {
    const by = s?.taskTypeBy ? `set by ${BY[s.taskTypeBy]}; ` : '';
    return `type      ${card.type.name} (${by}vitrine type TYPE changes it)`;
  }
  if (s?.taskTypeBy) return `type      none: left alone (set by ${BY[s.taskTypeBy]})`;
  return 'type      not set yet (vitrine type TYPE sets it)';
}

/** What showed a criterion met, by its short name; '' when it is not met, or nothing can be said. */
function metBy(r: CriterionRecord, c: Card): string {
  const proof = criterionProof(r, c.records);
  if (proof?.by === 'check') return `met by ${refOf(proof.check)}`;
  if (proof?.by === 'owner') return `met by ${refOf(proof.record)}`;
  if (proof?.by === 'report') return `met on your report ${refOf(proof.record)}, not confirmed`;
  return proof?.by === 'none' && c.gated ? 'met, without a check' : '';
}

/** The record's own fields, in a few words. */
function detail(r: WorkRecord, byId: Map<string, WorkRecord>, c: Card): string {
  switch (r.kind) {
    case 'decision':
      return [
        r.why ? `why: ${r.why}` : '',
        r.rejected.length > 0 ? `not: ${r.rejected.map((o) => o.option).join(', ')}` : '',
      ]
        .filter(Boolean)
        .join('; ');
    case 'verification':
      return [
        r.notVerified ? `not checked: ${r.why ?? ''}` : r.method,
        r.command ? `\`${r.command}\`` : '',
        r.at ? `at ${r.at}` : '',
        r.steps && r.steps.length > 0 ? `${r.steps.length} steps` : '',
        r.checkYourself ? 'check it yourself' : '',
        r.red ? `watched failing first: ${r.red}` : '',
        r.na ? `n/a: ${r.na}` : '',
        r.notes ?? '',
      ]
        .filter(Boolean)
        .join('; ');
    case 'criterion':
      return [r.doneWhen ? `done when: ${r.doneWhen}` : '', r.na ? `n/a: ${r.na}` : '', metBy(r, c)]
        .filter(Boolean)
        .join('; ');
    case 'untracked':
      return `${r.target} ${r.where}; undo: ${r.undo ?? 'NOT GIVEN'}`;
    case 'question':
      if (r.answer) return `answer: ${r.answer}`;
      if (r.wentOn && r.state === 'open') return `you went on with: ${r.wentOn.text}`;
      return `default: ${r.defaultAction ?? 'NOT GIVEN'}`;
    case 'action': {
      const draft = r.draft?.split('\n')[0];
      return [
        r.actionKind,
        r.where ? `where: ${r.where}` : '',
        r.to ? `to: ${r.to}` : '',
        draft !== undefined ? `draft: ${draft.length > 40 ? `${draft.slice(0, 39)}…` : draft}` : '',
      ]
        .filter(Boolean)
        .join('; ');
    }
    case 'human': {
      const related = r.relatesTo ? byId.get(r.relatesTo) : undefined;
      return [
        r.asked ? 'asked' : 'own initiative',
        related ? `re ${refOf(related)}` : '',
        r.ownerWord?.word === 'disputed' ? 'the owner says it is not what they said' : '',
        r.ownerWord?.word === 'confirmed' ? 'confirmed by the owner' : '',
        r.state === 'done' && reportedCheck(r) ? 'your report, not confirmed by the owner' : '',
      ]
        .filter(Boolean)
        .join('; ');
    }
    default:
      return '';
  }
}

function card(input: Input): void {
  const { db, sid } = openSession(input, 'card');
  const c = buildCard(db, sid);
  console.log(typeLine(c));
  const byId = new Map(c.records.map((r) => [r.id, r]));
  const decided = decisionGroups(c.records);
  for (const [of, label] of SECTIONS) {
    const list: WorkRecord[] =
      decided.find((g) => g.group === of)?.records ?? c.records.filter((r) => r.kind === of);
    list.forEach((r, n) => {
      const state = r.kind === 'human' && r.state === 'done' ? r.category : r.state;
      const extra = detail(r, byId, c);
      const proof = r.evidence.length > 0 ? `  ${r.evidence.map((id) => `#${id}`).join(' ')}` : '';
      console.log(
        `${(n === 0 ? label : '').padEnd(10)}${refOf(r).padEnd(4)}${state.padEnd(9)} ${r.text}` +
          `${extra ? `  (${extra})` : ''}${proof}`,
      );
    });
  }
  c.unrecorded.forEach((n, i) => {
    console.log(
      `${(i === 0 ? 'noticed' : '').padEnd(10)}${n.what}: no untracked record names ${n.where}`,
    );
  });
  // The project's sections and where this session stands in each (vitrine section).
  const sections = sectionsForSession(db, sid, c.session?.projectId ?? null);
  sectionLines(sections).forEach((line, i) => {
    console.log(`${(i === 0 ? 'sections' : '').padEnd(10)}${line}`);
  });
  printHints(c);
  // The improvements this session suggested (vitrine suggest), each with its state.
  listSuggestions(db, { sessionId: sid }).forEach((r, i) => {
    const text = r.text.length > 80 ? `${r.text.slice(0, 79)}…` : r.text;
    console.log(
      `${(i === 0 ? 'suggested' : '').padEnd(10)}${r.id}  ${r.state}  ${targetText(r.target, r.scope)}  "${text}"`,
    );
  });
  printView(sid);
  console.log(missingLine(db, sid));
}

// --------------------------------------------------------------- verified

function verified(input: Input): void {
  const { db, sid } = openSession(input, 'verified');
  console.log(verifiedText(listRecords(db, sid), sessionUrl(sid)));
}

// ------------------------------------------------------------------- specs

const CATEGORY_HELP: Record<string, string> = {
  approved: 'they approved something (a plan, a change, a result)',
  rejected: 'they rejected something',
  cancelled: 'they cancelled or stopped something',
  checked:
    'they checked or verified something themselves (your report until they confirm it on the page)',
  manual: 'they did a manual step: made an account, changed a setting',
  supplied: 'they supplied information or a credential',
  instructed: 'they gave an instruction that changes the plan',
  other: 'anything else they did or decided',
};

const TEXT = (help: string) => ({ name: 'text', help });
const NOTES: OptionSpec = {
  name: 'notes',
  type: 'string',
  help: 'what was seen, in a sentence or two',
};

export const RECORDS: CommandSpec[] = [
  {
    name: 'goal',
    group: 'records',
    summary: "Set the session's goal: what it is for, in one line",
    details: [
      'Replaces the text of the open goal, or records one (g1). Close it with ' +
        'vitrine mark g1 met (or dropped) when the work ends.',
    ],
    session: true,
    args: [TEXT('the goal, as an outcome: "Removing a coupon updates the cart total"')],
    examples: ['vitrine goal "Removing a coupon updates the cart total"'],
    run: goal,
  },
  {
    name: 'criterion',
    group: 'records',
    summary: 'Add acceptance criteria, one per argument',
    details: [
      'Each becomes c1, c2... Tick one off in the same call as its check: vitrine verify ... ' +
        '--result passed --meets c1, or with evidence: vitrine mark c1 met -e 12. --done-when ' +
        'says what will show it is met (ideally a command), one per criterion in order. The card ' +
        'and the page name the check that met each one, or say "met, without a check". A ' +
        'criterion that no longer applies: vitrine mark c2 dropped.',
    ],
    session: true,
    args: [{ name: 'texts', count: '+', help: 'one criterion per argument, each checkable' }],
    options: [
      {
        name: 'done-when',
        type: 'string',
        multiple: true,
        metavar: 'CHECK',
        help: 'what will show it is met, such as "bun test tests/cart.test.ts passes"',
      },
    ],
    examples: [
      'vitrine criterion "The total drops when a coupon is removed" "The checkout shows the new total"',
      'vitrine criterion "Removing a coupon updates the total" --done-when "bun test tests/cart.test.ts passes"',
    ],
    run: criterion,
  },
  {
    name: 'decision',
    group: 'records',
    summary: 'Record a decision or finding, with why and what was rejected',
    details: [
      'For a choice the owner would want explained later, and for findings of an ' +
        'investigation or review. Reverse one with vitrine mark d1 reversed.',
      '--finding marks a fact checked against the code, the data or the logs, such as what a ' +
        'ticket says against what the code does: the card and the page list those first, under ' +
        'Findings.',
      '--out-of-scope marks what was seen on the way and deliberately left, with --why: listed ' +
        'under Left out, and at the end of vitrine verified, until it is marked reversed ' +
        '(done after all, or no longer true).',
    ],
    session: true,
    args: [TEXT('what was decided or found')],
    options: [
      { name: 'why', type: 'string', help: 'the reason, in a sentence' },
      {
        name: 'rejected',
        type: 'string',
        multiple: true,
        metavar: 'OPTION',
        help: 'an option not taken, as "OPTION" or "OPTION: why not"',
      },
      {
        name: 'finding',
        type: 'boolean',
        help: 'a fact checked against the code, the data or the logs, not a choice',
      },
      {
        name: 'out-of-scope',
        type: 'boolean',
        help: 'something seen and deliberately left: vitrine verified lists it under Left out',
      },
    ],
    examples: [
      'vitrine decision "Recompute the total on the server" --why "one source of truth" ' +
        '--rejected "Recompute in the browser: drifts from the invoice"',
      'vitrine decision "The ticket says every coupon fails; only percentage coupons do" --finding ' +
        '--why "src/cart/total.ts rounds before it subtracts"',
      'vitrine decision "The receipt still rounds to whole numbers" --out-of-scope ' +
        '--why "a different template, not in this ticket"',
    ],
    run: decision,
  },
  {
    name: 'verify',
    group: 'records',
    summary: 'Record a check: what, how it was confirmed, and its result',
    details: [
      '--how says how it was checked, and the page shows it in one word: test or command ' +
        '(Ran), browser or screen (Seen: in a browser, or in an app, a simulator, a terminal), ' +
        'code (Read only: reasoned from the code, nothing ran), other. --result is passed, ' +
        'failed, partial or blocked. For a bugfix, record the failing check that reproduces the ' +
        'bug before the fix, then the same check passing after it; or give --red on the passing ' +
        'one, with how it was seen failing.',
      'Say how, with what fits the work and nothing more: --cmd for the exact command; --at ' +
        'for where (a URL, a path, a host); --step for each step to reproduce it, in order, ' +
        'with --expect for what should happen; --check-yourself for what the owner can do in a ' +
        'minute to see it. A refactor needs a command and its result; a change a person can ' +
        'see deserves steps, a capture and a check-it-yourself line. When a usual field does ' +
        'not apply, say why in one line with --na: it is shown, and not suggested again.',
      'Something that matters but was not checked: --not-verified --why "...", with ' +
        '--check-yourself when the owner could check it. It never counts as passed.',
      'Attach proof with -e (item ids from vitrine ls), or publish it with --for v1 on add, ' +
        'shot, record or batch. --meets c1 also marks criterion c1 met. A check the human did ' +
        'themselves is vitrine human --checked, not this. vitrine verified prints all checks ' +
        'as a block to end a reply with.',
    ],
    session: true,
    args: [TEXT('what was checked, such as "Removed a coupon from a cart with three items"')],
    options: [
      { name: 'how', type: 'string', choices: METHODS, help: 'how it was checked (required)' },
      { name: 'result', type: 'string', choices: RESULTS, help: 'what came out (required)' },
      { name: 'cmd', type: 'string', metavar: 'COMMAND', help: 'the exact command that was run' },
      { name: 'at', type: 'string', metavar: 'WHERE', help: 'where: a URL, a path or a host' },
      {
        name: 'step',
        type: 'string',
        multiple: true,
        help: 'a step to reproduce it, one per option, in order',
      },
      { name: 'expect', type: 'string', help: 'what should happen after the steps' },
      {
        name: 'check-yourself',
        type: 'string',
        metavar: 'HOW',
        help: 'what the owner can do in a minute to see it themselves',
      },
      {
        name: 'na',
        type: 'string',
        metavar: 'WHY',
        help: 'why a usual field (steps, a capture, a command) does not apply here',
      },
      {
        name: 'not-verified',
        type: 'boolean',
        help: 'it was not checked: say why with --why (no --how or --result needed)',
      },
      { name: 'why', type: 'string', help: 'why it was not verified' },
      {
        name: 'red',
        type: 'string',
        metavar: 'HOW',
        help: 'how it was seen failing before the fix; shown as "watched failing first"',
      },
      NOTES,
      EVIDENCE,
      {
        name: 'meets',
        type: 'string',
        multiple: true,
        metavar: 'REF',
        help:
          'criteria this passed check meets (c1, or c1,c2): each is marked met with the same ' +
          'evidence, and its line names this check',
      },
    ],
    examples: [
      'vitrine verify "Cart test reproduces the stale total" --how test --result failed ' +
        '--cmd "bun test tests/cart.test.ts" --notes "expected 35.70, got 42.00"',
      'vitrine verify "Cart test" --how test --result passed --cmd "bun test tests/cart.test.ts" ' +
        '--meets c1 --na "no screen changed: the total is computed on the server"',
      'vitrine verify "Coupon test" --how test --result passed --cmd "bun test tests/coupon.test.ts" ' +
        '--red "without the fix: expected 35.70, got 42.00"',
      'vitrine verify "Removed a coupon in Chrome" --how browser --result passed ' +
        '--at http://localhost:3000/cart/42 --step "Open the cart with SAVE15 applied" ' +
        '--step "Remove SAVE15" --expect "The total drops from 42.00 to 35.70" -e 12 ' +
        '--check-yourself "Watch #12, or open /cart/42 on staging and remove SAVE15"',
      'vitrine verify "Receipt email shows the new total" --not-verified ' +
        '--why "no mail provider here" --check-yourself "Buy with a test card; the receipt says 35.70"',
    ],
    run: verify,
  },
  {
    name: 'untracked',
    group: 'records',
    summary: 'Record a change made outside git or Ansible, and how to undo it',
    details: [
      'Every change that no repository tracks: a server, a database, a cloud resource, a ' +
        'service setting, a file in no git or Ansible repository, an account. Record it when ' +
        'you make it, with --undo. Later: vitrine mark u1 undone (reverted) or captured (now ' +
        'in git or Ansible). --none records that the session changed nothing outside version ' +
        'control.',
      '--target is inferred when --where makes it plain: a path is a file; host:/path, ' +
        'user@host or ssh:// a server; postgres://, mysql://, redis:// and the like a database; ' +
        'https:// or s3:// a service. Give it otherwise. --where may list several places, ' +
        'separated by commas; a folder covers the files beneath it.',
    ],
    session: true,
    args: [
      {
        name: 'text',
        count: '?',
        help: 'what changed, such as "Raised the PHP memory limit to 512M"',
      },
    ],
    options: [
      {
        name: 'where',
        type: 'string',
        help: 'which server, database, service or path; several separated by commas',
      },
      { name: 'target', type: 'string', choices: TARGETS, help: 'what kind of place --where is' },
      { name: 'undo', type: 'string', help: 'how to undo it' },
      EVIDENCE,
      {
        name: 'none',
        type: 'boolean',
        help: 'the session changed nothing outside version control',
      },
    ],
    examples: [
      'vitrine untracked "Raised the PHP memory limit to 512M" --where web-1:/etc/php/8.3/fpm/php.ini ' +
        '--undo "set memory_limit back to 256M and restart php8.3-fpm"',
      'vitrine untracked "Deactivated coupon 4" --where shop-prod.coupons --target database ' +
        '--undo "UPDATE coupons SET active = true WHERE id = 4"',
      'vitrine untracked --none',
    ],
    run: untracked,
  },
  {
    name: 'question',
    group: 'records',
    summary: 'Record a question only the owner can answer, with what you will do meanwhile',
    details: [
      'Shown on the board as waiting for the owner; it does not stop the session. Give the ' +
        'default you take if nobody answers, and the likely answers with --option: the owner ' +
        'picks one or writes their own. An answer they give in Vitrine reaches you as a prompt, ' +
        'or with their next prompt, naming the question (q1 and its record id). When the ' +
        'owner answers in chat: vitrine human "..." --approved --asked --re q1 records it and ' +
        'marks q1 answered.',
      'An answer may come hours later, after you were compacted, slept or went on. It then brings ' +
        'the whole question, what you recorded since and your own note: --remember, or vitrine ' +
        'question q7 remember "..." later, which replaces it. Say what you were doing and why ' +
        'this came up; what each option makes you do next (files, commands, the branch); what ' +
        'you do if no answer comes, and when; where to pick the thread up (the handoff, a file, ' +
        'a commit). The owner can read it under the question.',
      'Going on without the answer: vitrine question q7 went-on "<what you did and why>". The ' +
        'question stays open and answerable, but no longer counts as holding you up. One that ' +
        'no longer matters is dropped instead: vitrine mark q7 dropped --why "...".',
      'A question that reads like a missing login, password, code, token, account, app or tool ' +
        'is searched for first, as vitrine access does. When Vitrine has things that may cover ' +
        'it, the first ask is not recorded (exit status 4): it lists them with the commands to ' +
        'use them. Asking nearly the same again within 30 minutes records it, telling the owner ' +
        'what Vitrine found; --looked does so at once after your own vitrine access in that time.',
    ],
    session: true,
    args: [
      TEXT('the question; or the short name of one you asked (q7), with remember or went-on'),
      { name: 'act', help: 'remember or went-on, for a question you asked', count: '?' },
      { name: 'words', help: 'its text; - reads standard input', count: '?' },
    ],
    options: [
      { name: 'default', type: 'string', metavar: 'WHAT', help: 'what you do if nobody answers' },
      {
        name: 'remember',
        type: 'string',
        metavar: 'TEXT|-',
        help:
          'a note to your later self, sent back to you with a late answer (at most 1,500 ' +
          'characters); - reads standard input',
      },
      {
        name: 'detail',
        type: 'string',
        metavar: 'MARKDOWN',
        help: 'a longer description, Markdown (at most 4,000 characters); - reads standard input',
      },
      {
        name: 'attach',
        type: 'string',
        multiple: true,
        metavar: 'ID|PATH',
        help:
          "an item of this session's page (41 or #41), or a file of the session's folder: an " +
          'image, PDF or text is published to the page; .mmd is a diagram, .csv or .tsv a table ' +
          '(at most 6 attachments)',
      },
      {
        name: 'diagram',
        type: 'string',
        metavar: 'FILE|-',
        help: "a Mermaid diagram's source, from a file or standard input",
      },
      {
        name: 'table',
        type: 'string',
        metavar: 'FILE',
        help: 'a small table from a CSV or TSV file, its first line the columns (8 x 20 at most)',
      },
      {
        name: 'option',
        type: 'string',
        multiple: true,
        metavar: 'ANSWER',
        help: 'an answer the owner may pick (at most 10); --tip, --explain and --option-attach after it describe it',
      },
      {
        name: 'tip',
        type: 'string',
        multiple: true,
        metavar: 'LINE',
        help: 'the --option before it: one line shown on hover (at most 150 characters)',
      },
      {
        name: 'explain',
        type: 'string',
        multiple: true,
        metavar: 'MARKDOWN',
        help: 'the --option before it: a longer explanation (at most 2,000 characters)',
      },
      {
        name: 'option-attach',
        type: 'string',
        multiple: true,
        metavar: 'ID|PATH',
        help: 'the --option before it: an attachment, as --attach takes it (at most 3 per option)',
      },
      { name: 'multiple', type: 'boolean', help: 'the owner may pick several options' },
      {
        name: 'options-only',
        type: 'boolean',
        help: 'the owner picks among the options and writes no answer of their own',
      },
      {
        name: 'wait',
        type: 'int',
        metavar: 'SECONDS',
        help:
          'wait up to this long (at most 100) and print the answer if the owner gives it; ' +
          'else it arrives as a prompt',
      },
      {
        name: 'looked',
        type: 'boolean',
        help:
          'you ran vitrine access for this in the last 30 minutes: a question for a login or a ' +
          'tool is recorded at once, telling the owner what Vitrine found',
      },
    ],
    examples: [
      'vitrine question "Keep the old coupon endpoint?" --default "keep it for one release" ' +
        '--option "Keep it for one release" --option "Remove it now"',
      'vitrine question "Where should the cart total go?" --default "keep it under the items" ' +
        '--detail "Wide screens leave the right side empty; both mockups are attached." ' +
        '--attach shots/cart-today.png --diagram flow.mmd ' +
        '--option "Sidebar" --tip "Always visible on wide screens" --explain "The total ' +
        'stays in view while scrolling." --option-attach shots/sidebar.png ' +
        '--option "Under the items" --tip "Where it is today" --wait 60',
      'vitrine question q7 remember "Building the cart page on branch cart-total; Sidebar means ' +
        'moving Total.tsx into Aside.tsx. No answer by noon: I keep it under the items. Handoff: notes/cart.md"',
      'vitrine question q7 went-on "Kept it under the items, to finish the page today"',
    ],
    run: question,
  },
  {
    name: 'human',
    group: 'records',
    summary: 'Record what the human did or decided, in their terms',
    details: [
      'The moment they tell you in chat, or do something outside the session: approved, ' +
        'rejected or cancelled something; checked something themselves; did a manual step ' +
        '(made an account, changed a setting); supplied information or a credential (never ' +
        'the secret itself); gave an instruction that changes the plan. Never inferred from ' +
        "silence. Answers given through Claude Code's own question, plan and permission " +
        'dialogs are read from the transcript: do not record those.',
      'Give one category flag and --asked (you asked for it) or --own (they did it unasked). ' +
        '--re names the record it concerns; an open question it names is marked answered, an ' +
        'open action item done. With --re naming a question or an action item the category ' +
        'flag may be left out (an answer is --supplied, a step --manual).',
    ],
    session: true,
    args: [TEXT('what they did or decided, such as "Approved the migration plan"')],
    options: [
      ...HUMAN_CATEGORIES.map(
        (c): OptionSpec => ({ name: c, type: 'boolean', help: CATEGORY_HELP[c] ?? c }),
      ),
      { name: 'asked', type: 'boolean', help: 'the session asked for it' },
      { name: 'own', type: 'boolean', help: 'the human did it on their own initiative' },
      {
        name: 're',
        type: 'string',
        metavar: 'REF',
        help: 'the record it concerns (q1, a1, c2, v1, u1, d1)',
      },
      EVIDENCE,
    ],
    examples: [
      'vitrine human "Approved the migration plan" --approved --asked --re q1',
      'vitrine human "Checked the cart on their phone: total is right" --checked --own --re c1',
      'vitrine human "Created the Stripe test account" --manual --asked',
    ],
    run: human,
  },
  {
    name: 'mark',
    group: 'records',
    summary: 'Change a record: its state, its evidence or a field',
    details: [
      'REF is a short name from vitrine card: g1, c2, d1, v3, u1, q1, a1, h1. States: goal ' +
        'open, met, dropped; criterion open, met, failed, dropped; decision made, reversed; ' +
        'check passed, failed, partial, blocked; untracked open, undone, captured; question ' +
        'open, answered, dropped; action open, done, dropped; human done, retracted. -e adds ' +
        'evidence to what it has. An action item has its own command: vitrine action a1 ...',
    ],
    session: true,
    args: [
      { name: 'ref', help: 'the record, such as c2' },
      { name: 'state', count: '?', help: 'its new state, such as met' },
    ],
    options: [
      EVIDENCE,
      { name: 'text', type: 'string', help: 'new text' },
      {
        name: 'why',
        type: 'string',
        help: "a decision's reason, why a check was not verified, or why a question or action item is dropped",
      },
      NOTES,
      { name: 'cmd', type: 'string', metavar: 'COMMAND', help: "a check's command" },
      { name: 'at', type: 'string', metavar: 'WHERE', help: "a check's place" },
      {
        name: 'step',
        type: 'string',
        multiple: true,
        help: "a check's steps to reproduce, in order (replaces them)",
      },
      { name: 'expect', type: 'string', help: 'what should happen after the steps' },
      { name: 'red', type: 'string', metavar: 'HOW', help: 'how a check was seen failing first' },
      {
        name: 'check-yourself',
        type: 'string',
        metavar: 'HOW',
        help: 'what the owner can do in a minute to see it',
      },
      {
        name: 'na',
        type: 'string',
        metavar: 'WHY',
        help: 'why a usual field does not apply (a check), or why a criterion needs no check',
      },
      { name: 'done-when', type: 'string', metavar: 'CHECK', help: "a criterion's done-when" },
      { name: 'finding', type: 'boolean', help: 'a decision that is a fact checked, not a choice' },
      { name: 'out-of-scope', type: 'boolean', help: 'a decision that is something left out' },
      { name: 'where', type: 'string', help: "an untracked change's place" },
      { name: 'undo', type: 'string', help: 'how to undo an untracked change' },
      { name: 'default', type: 'string', metavar: 'WHAT', help: "a question's default" },
      { name: 'answer', type: 'string', help: "a question's answer" },
    ],
    examples: [
      'vitrine mark c1 met -e 12 -e 13',
      'vitrine mark v2 --check-yourself "Open /cart/42 and remove SAVE15: the total reads 35.70"',
      'vitrine mark u1 --undo "restore /etc/hosts from /etc/hosts.bak"',
      'vitrine mark u1 captured',
      'vitrine mark g1 met',
    ],
    run: mark,
  },
  {
    name: 'type',
    group: 'records',
    summary: "Show or set the session's task type",
    details: [
      'The type decides what the card expects. Without a name it shows the type and the list. ' +
        "A classifier sets it from the first prompt; yours wins over it, the owner's over " +
        "yours. 'none' means not real work: no records expected.",
    ],
    session: true,
    args: [
      {
        name: 'name',
        count: '?',
        help: 'feature, bugfix, investigation, review, ops, docs, refactor, chore or none',
      },
    ],
    examples: ['vitrine type', 'vitrine type bugfix'],
    run: typeCommand,
  },
  {
    name: 'verified',
    group: 'records',
    summary: 'Print how the work was confirmed, as a block to end a reply with',
    details: [
      'Verified (what, and how: Ran, Seen, Read only; watched failing first), what did not ' +
        'pass, what was not checked and why, what the owner can do to check it themselves ' +
        '(shortest first), all from the checks recorded with vitrine verify; then Left out ' +
        '(vitrine decision --out-of-scope) and the view line. A check run again counts once. ' +
        'End a reply that reports work done with it, in your own words where that reads better.',
    ],
    session: true,
    examples: ['vitrine verified'],
    run: verified,
  },
  {
    name: 'card',
    group: 'records',
    summary: "Show the session's card: type, records, and what is missing",
    details: [
      'Each record with its short name, state and evidence; changes noticed outside version ' +
        'control that no record names yet; up to three suggestions on how the work was ' +
        'confirmed, under "worth a look"; the improvements it suggested (vitrine suggest) with ' +
        'their states; then the view line and the same missing line as vitrine ls, with the ' +
        'commands that fix it.',
    ],
    session: true,
    run: card,
  },
];
