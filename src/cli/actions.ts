// `vitrine action`: what the session needs the owner to do outside the conversation (post a
// comment, send a message, do something by hand), kept as one item per thing. A later call
// with the item's short name (a1) or its --key changes it, as a new version; `action list`
// and `action sweep` show what is open and what has gone stale.
import {
  AnswerError,
  deliverNow,
  giveAnswer,
  goneSessions,
  type PromptSender,
  undeliveredAnswers,
  withdrawAnswer,
} from '../core/answers.ts';
import { parseRef, refOf } from '../core/card.ts';
import { givenAnswers, givenLine } from '../core/changed-answers.ts';
import { type Db, open } from '../core/db.ts';
import { getHosted } from '../core/hosted.ts';
import { findByKey, getRecord, RecordError, updateRecord, versionCounts } from '../core/records.ts';
import { getSession } from '../core/store.ts';
import {
  allOpen,
  closingState,
  DAY_MS,
  expiresAt,
  openOf,
  STALE_MS,
  sessionsOf,
  staleOf,
  sweepTodo,
  type TodoRecord,
  ticketSessions,
  todoTimes,
  upsertAction,
} from '../core/todo.ts';
import { putOffs } from '../core/todo-later.ts';
import { promptSender } from '../daemon/client.ts';
import { answerChoice } from '../shared/answers.ts';
import { ACTION_KINDS, type ActionRecord, type QuestionRecord } from '../shared/types.ts';
import { type CommandSpec, die, type Input } from './args.ts';
import { ASK_TURNED_BACK, checkAsk } from './ask-check.ts';
import {
  insideSession,
  keepOwnersWord,
  openSession,
  resolveRef,
  sessionId,
  textOrStdin,
} from './common.ts';
import { sendAs } from './sent-by.ts';

const VERBS = ['open', 'done', 'dropped'] as const;
type Verb = (typeof VERBS)[number];
const isVerb = (v: string | undefined): v is Verb => VERBS.some((x) => x === v);

/** Store errors (bad input) become command errors. */
function guard<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof RecordError) die(error.message);
    throw error;
  }
}

const clip = (text: string, n = 70) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);
const quoted = (text: string) => `"${clip(text)}"`;

/** 40 min, 5 h, 3 d. */
export function span(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.round(ms / DAY_MS)} d`;
}

const kindWord = (r: TodoRecord) => (r.kind === 'action' ? r.actionKind : 'question');

/** One line for an open item: its name, kind, title, and its clock. */
function line(db: Db, r: TodoRecord, now: number, withSession: boolean): string {
  const times = todoTimes(db);
  const left = expiresAt(r, times, putOffs(db).get(r.id)) - now;
  const session = withSession
    ? `[${clip(getSession(db, r.sessionId)?.name ?? r.sessionId.slice(0, 8), 24)}] `
    : '';
  const where = r.kind === 'action' && r.where ? `  ${clip(r.where, 50)}` : '';
  return (
    `  ${session}${refOf(r).padEnd(4)}${kindWord(r).padEnd(9)} ${clip(r.text, 60)}${where}` +
    `  (unchanged ${span(now - r.updatedAt)}, ${left > 0 ? `expires in ${span(left)}` : 'expires at the next sweep'})`
  );
}

/** The other open items of the session, with the hint to update one instead of adding it again. */
function others(db: Db, sid: string, except: string, now: number): void {
  const open = openOf(db, sid).filter((r) => r.id !== except);
  if (open.length === 0) return;
  console.log(
    'also open for the owner here; when one is the same thing, change it (vitrine action REF ...) and drop the new one:',
  );
  for (const r of open) console.log(line(db, r, now, false));
}

/** The item in full: its fields, its draft as written, its clock. */
function show(db: Db, r: TodoRecord, now: number): void {
  const versions = versionCounts(db, [r.id]).get(r.id) ?? 1;
  const by =
    r.updatedBy === 'owner' ? 'the owner' : r.updatedBy === 'system' ? 'Vitrine' : 'a session';
  const clock =
    r.closedAt === null
      ? `expires in ${span(expiresAt(r, todoTimes(db), putOffs(db).get(r.id)) - now)}`
      : `closed ${span(now - r.closedAt)} ago by ${r.closedBy === 'owner' ? 'the owner' : r.closedBy === 'system' ? 'Vitrine' : 'a session'}`;
  console.log(
    `${refOf(r)} ${r.kind} ${r.state} (${kindWord(r)}), version ${versions}, ` +
      `changed ${span(now - r.updatedAt)} ago by ${by}, ${clock}`,
  );
  const field = (name: string, value: string | null) => {
    if (value) console.log(`${name.padEnd(7)}${value}`);
  };
  field('title', r.text);
  if (r.kind === 'action') {
    field('where', r.where);
    field('to', r.to);
    field('why', r.why);
    field('key', r.key);
    if (r.draft !== null) console.log(`draft:\n${r.draft}`);
  } else {
    if (r.detail) console.log(`detail:\n${r.detail}`);
    for (const label of r.options ?? []) {
      const choice = r.choices?.find((c) => c.label === label);
      field('option', choice?.tip ? `${label}: ${choice.tip}` : label);
      if (choice?.detail) console.log(choice.detail);
    }
    field('default', r.defaultAction);
    field('answer', r.answer);
    if (r.remember) console.log(`your note for a late answer:\n${r.remember.text}`);
    if (r.wentOn) console.log(`went on with:\n${r.wentOn.text}`);
  }
}

/** The fields given on the command line, as a record patch. */
async function fields(input: Input): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  const kind = input.str('kind');
  if (kind !== undefined) out.actionKind = kind;
  for (const name of ['where', 'to', 'why'] as const) {
    const value = input.str(name);
    if (value !== undefined) out[name] = value;
  }
  const draft = input.str('draft');
  if (draft !== undefined) out.draft = await textOrStdin(draft);
  return out;
}

async function action(input: Input): Promise<void> {
  const what = input.str('what');
  const more = input.str('more');
  const { db, sid } = openSession(input);
  const now = Date.now();
  const short = what ? parseRef(what) : null;

  // vitrine action a1 [STATE | NEW TITLE] [--draft ...]: change the item it names.
  if (what && short && (short.kind === 'action' || short.kind === 'question')) {
    const record = resolveRef(db, sid, what) as TodoRecord;
    const patch = await fields(input);
    if (input.str('key') !== undefined) patch.key = input.str('key');
    // --why with done or dropped is why it was closed, for a question as for an action item.
    if (more !== undefined && isVerb(more) && more !== 'open' && patch.why !== undefined) {
      patch.closedWhy = patch.why;
      delete patch.why;
    }
    // The item's own fields, beyond why it was closed.
    const own = Object.keys(patch).filter((k) => k !== 'closedWhy');
    if (record.kind === 'question' && own.length > 0) {
      die(
        `action: ${what} is a question; --kind, --where, --to, --why, --draft and --key are for action items`,
      );
    }
    if (more !== undefined) {
      // One word is a state; a new title is more than one.
      if (isVerb(more)) patch.state = more === 'open' ? 'open' : closingState(record.kind, more);
      else if (!/\s/.test(more.trim())) {
        die(
          `action: ${what} takes open, done or dropped, not ${more} (a new title is more than one word)`,
        );
      } else patch.text = more;
    }
    if (Object.keys(patch).length === 0) {
      show(db, record, now);
      return;
    }
    keepOwnersWord('action', record, patch);
    const before = versionCounts(db, [record.id]).get(record.id) ?? 1;
    const updated = guard(() => updateRecord(db, record.id, patch, 'agent')) as TodoRecord | null;
    if (!updated) die('no such record', 1);
    const after = versionCounts(db, [updated.id]).get(updated.id) ?? 1;
    if (patch.state !== undefined && own.length === 0) {
      console.log(
        updated.state === 'open' && record.state === 'open'
          ? `kept ${refOf(updated)} open: still needed (expires in ${span(expiresAt(updated, todoTimes(db)) - now)})`
          : `marked ${refOf(updated)} ${updated.state}`,
      );
      return;
    }
    console.log(
      `updated ${refOf(updated)} ${updated.kind} ${quoted(updated.text)}` +
        (after > before ? ` (version ${after})` : ' (no change)'),
    );
    return;
  }
  if (more !== undefined) {
    die(`action: give the title as one quoted argument (or a short name such as a1, then a state)`);
  }
  if (!what)
    die('action: give the title of what the owner should do, such as "Post the review reply"');

  // vitrine action "TITLE" [--key K] ...: a new item, or the one the key names.
  const patch = await fields(input);
  const key = input.str('key');
  // A new item asking the owner to provide something: Vitrine looks first (ask-check.ts).
  const known = key
    ? (findByKey(db, [sid], 'action', key) ??
      findByKey(db, ticketSessions(db, sid).slice(1), 'action', key))
    : null;
  if (patch.actionKind === 'provide' && !known) {
    const checked = await checkAsk(db, sid, what, {
      from: 'action',
      looked: input.flag('looked'),
      lookedName: '--looked',
    });
    if (checked && !checked.pass) {
      console.log(checked.text);
      process.exitCode = ASK_TURNED_BACK;
      return;
    }
    if (checked?.text) console.log(checked.text);
    if (checked?.line) {
      const why = typeof patch.why === 'string' ? patch.why.trim() : '';
      patch.why = why ? `${why} ${checked.line}` : checked.line;
    }
  }
  const result = guard(() =>
    upsertAction(db, sid, { text: what, ...patch, ...(key !== undefined ? { key } : {}) }, 'agent'),
  );
  if (!result) die('no such session', 1);
  const r: ActionRecord = result.record;
  const detail = [r.actionKind, r.to ? `to ${r.to}` : '', r.draft !== null ? 'with a draft' : '']
    .filter(Boolean)
    .join(', ');
  if (result.created) {
    console.log(`recorded ${refOf(r)} action ${quoted(r.text)} (${detail})`);
    others(db, sid, r.id, now);
    return;
  }
  const versions = versionCounts(db, [r.id]).get(r.id) ?? 1;
  const where =
    r.sessionId === sid ? '' : `, kept by session ${r.sessionId.slice(0, 8)} of the same ticket`;
  console.log(
    `updated ${refOf(r)} action ${quoted(r.text)} (key ${r.key}, version ${versions}${where}` +
      `${result.reopened ? `; open again, it was ${result.reopened}` : ''})`,
  );
}

// ------------------------------------------------------------- list, sweep

/** One line for an answer that has not reached its session yet (how it travels, unless not). */
function answerLine(db: Db, q: QuestionRecord, withSession: boolean, travels = true): string {
  const session = withSession
    ? `[${clip(getSession(db, q.sessionId)?.name ?? q.sessionId.slice(0, 8), 24)}] `
    : '';
  const how = !travels
    ? ''
    : q.delivery?.state === 'sending'
      ? ' being sent now'
      : ' waits for the next prompt';
  const failed =
    travels && q.delivery?.failed
      ? ` (sending now failed: ${clip(q.delivery.failed.reason, 60)})`
      : '';
  return `  ${session}${refOf(q).padEnd(4)}${clip(q.text, 50)}: "${clip(q.answer ?? '', 50)}"${how}${failed}`;
}

function list(input: Input): void {
  const { db, sid } = openSession(input, 'action list');
  const all = input.flag('all');
  const now = Date.now();
  const open = all ? allOpen(db) : openOf(db, sid);
  const undelivered = undeliveredAnswers(db, all ? undefined : sid);
  // An answer for a session that is gone waits for no prompt: apart, with the way to withdraw it.
  const gone = goneSessions(
    db,
    undelivered.map((q) => q.sessionId),
  );
  const answers = undelivered.filter((q) => !gone.has(q.sessionId));
  const left = undelivered.filter((q) => gone.has(q.sessionId));
  if (open.length === 0) {
    console.log(all ? 'nothing open for the owner' : 'nothing open for the owner in this session');
  } else {
    console.log(
      `${open.length} open for the owner${all ? '' : ' in this session'} (vitrine action REF shows one in full):`,
    );
    for (const r of open) console.log(line(db, r, now, all));
  }
  if (answers.length > 0) {
    console.log(
      `${answers.length} ${answers.length === 1 ? 'answer' : 'answers'} from the owner not delivered yet:`,
    );
    for (const q of answers) console.log(answerLine(db, q, all));
  }
  if (left.length > 0) {
    console.log(
      `${left.length} ${left.length === 1 ? 'answer' : 'answers'} left for a session that is gone (archived, or its folder removed); not open:`,
    );
    for (const q of left) {
      const why = gone.get(q.sessionId) === 'archived' ? 'archived' : 'its folder is gone';
      console.log(`${answerLine(db, q, true, false)} (${why}; vitrine answer --withdraw ${q.id})`);
    }
  }
}

// ------------------------------------------------------------------ answer

/** The question an answer names: its record id, or its short name (q1) in the session. */
function questionOf(db: Db, input: Input, ref: string): QuestionRecord {
  const short = parseRef(ref);
  const record = short ? resolveRef(db, sessionId(input), ref) : getRecord(db, ref);
  if (record?.kind !== 'question') die(`answer: no question ${ref}`);
  return record;
}

/** `vitrine answer --withdraw REF`: the answer goes, and the question is open again. */
function withdraw(input: Input, ref: string): void {
  if (input.str('text') !== undefined) {
    die('answer: --withdraw takes the question only, no answer text');
  }
  if (input.flag('now') || input.flag('next')) die('answer: --withdraw, or --now or --next');
  const db = open();
  const q = questionOf(db, input, ref);
  try {
    withdrawAnswer(db, q.id);
  } catch (error) {
    if (error instanceof AnswerError) die(`answer: ${error.message}`);
    throw error;
  }
  console.log(`withdrew the answer to ${refOf(q)}: the question is open again`);
}

/** Types an answer sent now, under the name of whoever runs the command (sent-by.ts). */
function answerSender(db: Db): PromptSender {
  const daemon = promptSender();
  return {
    prompt: async (id, text) => {
      const row = getHosted(db, id);
      if (!row) return daemon.prompt(id, text);
      await sendAs(db, row, { via: 'answer', text }, () => daemon.prompt(id, text));
    },
  };
}

/** Why no session answers a question, its own included: the answer would arrive as the owner's. */
const OWNER_ANSWERS =
  'only the owner answers a session’s question: on To do, on the session’s page, or with vitrine answer outside a Claude Code session. ' +
  'An answer they gave you in the chat is recorded with vitrine human "<their words>" --asked --re q1';

async function answer(input: Input): Promise<void> {
  if (insideSession()) die(OWNER_ANSWERS, 2);
  const ref = input.str('question') ?? '';
  if (input.flag('withdraw')) return withdraw(input, ref);
  const text = (await textOrStdin(input.str('text') ?? '')).trim();
  if (!text) die('answer: give the answer as text (or - to read it from standard input)');
  if (input.flag('now') && input.flag('next')) die('answer: --now or --next, not both');
  const db = open();
  const q = questionOf(db, input, ref);
  const session = sessionsOf(db, [q.sessionId]).get(q.sessionId);
  const choice = answerChoice(session ?? { hostedId: null }, Date.now());
  const via = input.flag('now')
    ? 'now'
    : input.flag('next')
      ? 'next'
      : choice.actions[0] === 'next'
        ? 'next'
        : 'now';
  let record: QuestionRecord;
  try {
    record = giveAnswer(db, q.id, text, via, Date.now(), 'command');
    if (via === 'now') record = await deliverNow(db, q.id, answerSender(db));
  } catch (error) {
    if (error instanceof AnswerError || error instanceof RecordError)
      die(`answer: ${error.message}`);
    throw error;
  }
  const d = record.delivery;
  if (d?.wait === 'held') {
    console.log(`answered ${refOf(record)}: handed to the session's call that waits for it`);
  } else if (d?.state === 'sent' || d?.state === 'delivered') {
    console.log(`answered ${refOf(record)}: sent to the session now`);
  } else if (d?.failed && via === 'now') {
    console.log(
      `answered ${refOf(record)}: kept for the session's next prompt; it could not be sent now: ${d.failed.reason}`,
    );
  } else {
    console.log(`answered ${refOf(record)}: kept for the session's next prompt`);
  }
}

/** `vitrine answers`: what the owner answered a session, newest first. It changes nothing. */
function answers(input: Input): void {
  const { db, sid } = openSession(input);
  const given = givenAnswers(db, sid);
  if (input.flag('json')) {
    console.log(JSON.stringify(given, null, 2));
    return;
  }
  if (given.length === 0) {
    console.log('the owner has answered nothing here yet');
    return;
  }
  for (const g of given) console.log(givenLine(g));
}

function sweep(input: Input): void {
  const { db, sid } = openSession(input);
  const all = input.flag('all');
  const now = Date.now();
  const swept = sweepTodo(db, now);
  const days = todoTimes(db).expiryDays;
  console.log(
    `swept: ${swept.expired.length} expired (open and unchanged for ${days} d), ` +
      `${swept.purged} closed ones deleted for good`,
  );
  for (const r of swept.expired.filter((x) => all || x.sessionId === sid)) {
    console.log(`  expired ${refOf(r)} ${quoted(r.text)}`);
  }
  const stale = all
    ? allOpen(db).filter((r) => now - r.updatedAt >= STALE_MS)
    : staleOf(db, sid, now);
  if (stale.length === 0) {
    console.log(`nothing stale: no open item unchanged for ${STALE_MS / DAY_MS} days`);
    return;
  }
  console.log(`stale (unchanged for ${STALE_MS / DAY_MS} days or more):`);
  for (const r of stale) console.log(line(db, r, now, all));
  console.log(
    'ask the owner about each: still needed (vitrine action REF open), changed (vitrine action ' +
      'REF --draft ...), or closed (vitrine action REF done, or dropped)',
  );
}

// ------------------------------------------------------------------- specs

export const ACTIONS: CommandSpec[] = [
  {
    name: 'action',
    group: 'records',
    summary: 'Record what the owner must do outside this chat, or change it: one item per thing',
    details: [
      'When you ask the owner to do something outside the conversation (post a comment, send ' +
        'a message, do a step by hand, review or approve something, provide something), record ' +
        'it with its exact draft text when there is one. It prints the short name (a1); the ' +
        "owner's To do page lists it with a copy button for the draft.",
      'Never add a second item for the same thing: change the one you have with vitrine action ' +
        'a1 ... (a new version; earlier ones stay readable), or give a --key and use the same ' +
        'key again: a later call with it updates that item, in this session or another session ' +
        'of the same ticket. A new item lists the session’s other open ones.',
      'vitrine action a1 shows it in full. vitrine action a1 done (or dropped) closes it when ' +
        'the owner says so; vitrine action a1 open keeps it open when it is still needed. ' +
        'An item nobody changes for 30 days (the owner’s setting) expires. q1 and the other ' +
        'questions take open, done (answered) and dropped too.',
      'A new --kind provide item that reads like a missing login, password, code, token, ' +
        'account, app or tool is searched for first, as vitrine access does. When Vitrine has ' +
        'things that may cover it, it is not recorded the first time (exit status 4) and they ' +
        'are listed with the commands to use them; recording nearly the same again within 30 ' +
        'minutes goes through, its --why telling the owner what Vitrine found.',
    ],
    session: true,
    args: [
      {
        name: 'what',
        count: '?',
        help: 'the title, in the imperative ("Post the review reply on the pull request"); or a short name such as a1',
      },
      {
        name: 'more',
        count: '?',
        help: 'after a short name: open, done or dropped, or a new title',
      },
    ],
    options: [
      {
        name: 'kind',
        type: 'string',
        choices: ACTION_KINDS,
        help: 'what it asks (default manual)',
      },
      { name: 'where', type: 'string', help: 'where to do it: a URL or a place' },
      { name: 'to', type: 'string', metavar: 'WHOM', help: 'whom a message goes to' },
      {
        name: 'draft',
        type: 'string',
        metavar: 'TEXT',
        help: 'the exact text to post or send, kept as written; - reads it from standard input',
      },
      {
        name: 'why',
        type: 'string',
        help: 'why it is needed, in one line; with done or dropped, why it was closed',
      },
      {
        name: 'key',
        type: 'string',
        help: 'a short slug for it, such as pr7-reply: a later call with the same key updates it',
      },
      {
        name: 'looked',
        type: 'boolean',
        help:
          'with --kind provide: you ran vitrine access for this in the last 30 minutes, so a ' +
          'new item asking for a login or a tool is recorded at once, telling the owner what ' +
          'Vitrine found',
      },
    ],
    examples: [
      'vitrine action "Post the review reply on the pull request" --kind comment --where ' +
        "https://github.com/acme/shop/pull/7 --key pr7-reply --draft - <<'EOF'",
      'vitrine action "Send the release date to the support team" --kind message --to "#support" ' +
        '--draft "The coupon fix ships on Thursday."',
      'vitrine action a1 --draft - < reply.md        # a new version of a1',
      'vitrine action a1 done                         # the owner said it is done',
      'vitrine action a1                              # show it in full',
    ],
    run: action,
  },
  {
    name: 'action list',
    group: 'records',
    summary: 'List the open action items and questions for the owner, one line each',
    details: ['This session’s, or every session’s with --all.'],
    session: true,
    options: [{ name: 'all', type: 'boolean', help: 'every session, not only this one' }],
    examples: ['vitrine action list', 'vitrine action list --all'],
    run: list,
  },
  {
    name: 'answer',
    group: 'records',
    summary: "Answer a session's question as the owner: now, or with the next prompt; or withdraw",
    details: [
      'Closes the question as answered with your words and sends them to its session: --now ' +
        "types them into the session's terminal as a prompt (a Vitrine-hosted session; a " +
        'sleeping one is woken first, a working one queues it); --next keeps them until your ' +
        "next prompt to that session, which carries them once (Vitrine's prompt hook). Without " +
        'either: now while its prompt cache is alive, else with the next prompt. An answer that ' +
        'cannot be sent now waits for the next prompt, with the reason. vitrine action list ' +
        'shows the answers not delivered yet. --withdraw takes an answer that still waits ' +
        'back: the question is open again (as Withdraw in the chat and on To do); an answer ' +
        'left for a session that is gone (archived, or its folder removed) is withdrawn so.',
      'The owner’s alone: refused inside a Claude Code session, for its own questions too (exit 2). ' +
        'A session records what the owner told it in the chat with vitrine human --re q1.',
    ],
    session: true,
    args: [
      { name: 'question', help: "the question's record id, or its short name (q1) with --session" },
      {
        name: 'text',
        count: '?',
        help: 'the answer (none with --withdraw); - reads it from standard input',
      },
    ],
    options: [
      { name: 'now', type: 'boolean', help: 'send it now (waking the session when asleep)' },
      { name: 'next', type: 'boolean', help: 'send it with your next prompt to the session' },
      {
        name: 'withdraw',
        type: 'boolean',
        help: 'take back an answer that still waits (no text): the question opens again',
      },
    ],
    examples: [
      'vitrine answer 0193c2d4-5e6f-7a8b-9c0d-1e2f3a4b5c6d "Keep it for one release" --next',
      'vitrine answer q1 "Remove it now" --session 4f2a9c1e-0b7d-4e8a-9f3c-2d1e0a9b8c7f --now',
      'vitrine answer --withdraw 0193c2d4-5e6f-7a8b-9c0d-1e2f3a4b5c6d',
    ],
    run: answer,
  },
  {
    name: 'answers',
    group: 'records',
    summary: 'List what the owner answered a session, newest first',
    details: [
      'Its questions with their answers (and the answer before, where the owner changed it), the ' +
        'questions of Claude Code’s own cards, and the permissions and plans decided there. It ' +
        'changes nothing: the owner changes an answer in Vitrine, on the session’s page, in its ' +
        'chat or on To do.',
    ],
    session: true,
    options: [{ name: 'json', type: 'boolean', help: 'as JSON' }],
    examples: ['vitrine answers', 'vitrine answers --session 4f2a9c1e-0b7d-4e8a-9f3c-2d1e0a9b8c7f'],
    run: answers,
  },
  {
    name: 'action sweep',
    group: 'records',
    summary: 'Expire and purge as the server does, then list stale open items',
    details: [
      'Open items unchanged for the expiry setting (30 days by default) expire; closed action ' +
        'items and expired questions go for good after the trash’s retention. Then it lists ' +
        "this session's open items unchanged for a week (--all: every session's), to confirm, " +
        'update or close each with the owner.',
    ],
    session: true,
    options: [{ name: 'all', type: 'boolean', help: 'every session, not only this one' }],
    examples: ['vitrine action sweep'],
    run: sweep,
  },
];
