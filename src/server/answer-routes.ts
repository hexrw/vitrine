// The owner's answers to sessions' questions (src/core/answers.ts): give one now or for the next
// prompt, change or withdraw one that waits, send one that waits now; what the owner answered a
// session, and changing one it has heard (src/core/changed-answers.ts). Mounted on the terminal
// bridge, so behind the same checks as every hosted-sessions endpoint (src/server/terminals.ts):
// an answer sent now is typed into a session. Each request names a question by its id; the
// server looks the question and its session up itself, and the text goes into the session as
// text, as a prompt, never as keys.
import type { Context, Hono } from 'hono';
import {
  AnswerError,
  deliverNow,
  editAnswer,
  giveAnswer,
  hostedFor,
  type PromptSender,
  startSending,
  undeliveredAnswers,
  withdrawAnswer,
} from '../core/answers.ts';
import {
  askKey,
  asksThis,
  lostDialogPrompt,
  readAskDialog,
  screenQuestion,
} from '../core/ask-dialog.ts';
import { sessionAsking } from '../core/calls.ts';
import { changeAnswer, givenAnswers } from '../core/changed-answers.ts';
import type { Db } from '../core/db.ts';
import { getHosted, hasTerminal } from '../core/hosted.ts';
import { locateTranscript } from '../core/indexer.ts';
import { unarchive } from '../core/lifecycle.ts';
import { noteWord, sendAsOwner } from '../core/sent-from.ts';
import { readLive } from '../core/sessions.ts';
import { getSession } from '../core/store.ts';
import { sessionsOf, todoItems } from '../core/todo.ts';
import { answerAskDialog } from '../daemon/ask.ts';
import { call } from '../daemon/client.ts';
import type {
  AnswerFrom,
  AnswerResponse,
  AnswersResponse,
  AnswerVia,
  DialogAnswerResponse,
  DialogResponse,
  GivenAnswersResponse,
  QuestionRecord,
  SentFrom,
  SessionAsking,
} from '../shared/types.ts';
import { callerOf } from './gate.ts';
import { sentFrom } from './sent-from.ts';

export const ANSWERS_PATH = '/api/hosted-sessions/answers';
export const DIALOGS_PATH = '/api/hosted-sessions/dialogs';
/** A dialog read is answered only for this long after it was read. */
const SEEN_MS = 24 * 60 * 60_000;
const ANSWER_MAX = 8000;

export interface AnswerRoutesOptions {
  /** How a prompt reaches a hosted session (the daemon's prompt call). */
  sender: PromptSender;
  /** The session daemon's socket, for reading a screen and pressing keys. */
  socket: string;
  /** Tells the pages that a session's records changed. */
  notify: (sessions: string[]) => void;
}

const VIAS: readonly AnswerVia[] = ['now', 'next'];

/** Where the owner gives an answer, from who asks: this machine's page, a paired device, a linked computer. */
function answerFrom(c: Context): AnswerFrom {
  const { kind } = callerOf(c);
  return kind === 'device' ? 'phone' : kind === 'computer' ? 'computer' : 'page';
}

export function answerRoutes(
  app: Hono,
  db: Db,
  { sender, notify, socket }: AnswerRoutesOptions,
  body: (req: Request) => Promise<Record<string, unknown>>,
): void {
  const respond = (c: Context, record: QuestionRecord) => {
    const item = todoItems(db, [record])[0];
    if (!item) return c.json({ error: 'the session of this question is not on the board' }, 404);
    return c.json({ item } satisfies AnswerResponse);
  };
  const refused = (c: Context, error: unknown) => {
    if (error instanceof AnswerError) return c.json({ error: error.message }, error.status);
    throw error;
  };
  /** A session not running here whose Claude session runs in another terminal. */
  const liveElsewhere = (state: string, session: string) =>
    state !== 'running' && readLive().has(session);
  /** Types as the owner, with where they wrote it (src/core/sent-from.ts). */
  const asOwner = (from: SentFrom | null): PromptSender => ({
    prompt: (id, text) => {
      const row = getHosted(db, id);
      const type = () => sender.prompt(id, text);
      return row ? sendAsOwner(db, row, { via: 'answer', text, from }, type) : type();
    },
  });
  /** Sends an answer that is `sending` in the background; the pages hear when it ends. */
  const send = (record: QuestionRecord, from: SentFrom | null) => {
    void deliverNow(db, record.id, asOwner(from), { liveElsewhere: (id) => readLive().has(id) })
      .catch(() => {})
      .finally(() => notify([record.sessionId]));
  };

  app.get(ANSWERS_PATH, (c) => {
    const session = c.req.query('session') || undefined;
    const records = undeliveredAnswers(db, session);
    return c.json({
      items: todoItems(db, records),
      ...(session ? { session: sessionsOf(db, [session]).get(session) ?? null } : {}),
    } satisfies AnswersResponse);
  });

  app.post(ANSWERS_PATH, async (c) => {
    const input = await body(c.req.raw);
    const id = typeof input.question === 'string' ? input.question : '';
    const text = typeof input.text === 'string' ? input.text : '';
    const via = VIAS.find((v) => v === input.via);
    if (!id || !via) return c.json({ error: 'expected { question, text, via: now | next }' }, 400);
    try {
      const from = sentFrom(c, db);
      const record = giveAnswer(db, id, text, via, Date.now(), answerFrom(c), from);
      noteWord(db, record.sessionId, from);
      notify([record.sessionId]);
      if (via === 'now') send(record, from);
      return respond(c, record);
    } catch (error) {
      return refused(c, error);
    }
  });

  app.get(`${ANSWERS_PATH}/given`, (c) => {
    const session = c.req.query('session') ?? '';
    if (!/^[\w.-]{1,100}$/.test(session)) return c.json({ error: 'expected ?session=ID' }, 400);
    return c.json({
      session: sessionsOf(db, [session]).get(session) ?? null,
      items: givenAnswers(db, session),
    } satisfies GivenAnswersResponse);
  });

  app.post(`${ANSWERS_PATH}/:question/change`, async (c) => {
    const input = await body(c.req.raw);
    const via = VIAS.find((v) => v === input.via);
    if (!via || typeof input.text !== 'string' || typeof input.id !== 'string') {
      return c.json({ error: 'expected { text, via: now | next, id, why? }' }, 400);
    }
    const sent = sentFrom(c, db);
    try {
      const { record, first } = changeAnswer(db, c.req.param('question'), {
        text: input.text,
        why: typeof input.why === 'string' ? input.why : null,
        via,
        id: input.id,
        from: answerFrom(c),
        sentFrom: sent,
      });
      // The same press again (a retry after a lost answer) changed nothing, so nothing is sent.
      if (first) {
        noteWord(db, record.sessionId, sent);
        notify([record.sessionId]);
        if (via === 'now') send(record, sent);
      }
      return respond(c, record);
    } catch (error) {
      return refused(c, error);
    }
  });

  app.patch(`${ANSWERS_PATH}/:question`, async (c) => {
    const input = await body(c.req.raw);
    const text = typeof input.text === 'string' ? input.text : '';
    try {
      const record = editAnswer(db, c.req.param('question'), text);
      notify([record.sessionId]);
      return respond(c, record);
    } catch (error) {
      return refused(c, error);
    }
  });

  app.post(`${ANSWERS_PATH}/:question/send`, (c) => {
    try {
      const record = startSending(db, c.req.param('question'));
      notify([record.sessionId]);
      send(record, sentFrom(c, db));
      return respond(c, record);
    } catch (error) {
      return refused(c, error);
    }
  });

  // ------------------------------------------------- Claude Code's own dialog

  /** Dialogs read from screens, by session and call: only these are answered from the board. */
  const seen = new Map<string, { asking: SessionAsking; at: number }>();
  const seenKey = (session: string, callId: string) => `${session}\n${callId}`;
  const locate = (session: string, cwd: string | null) => () =>
    locateTranscript(session, cwd ?? getSession(db, session)?.cwd ?? null);

  /** The dialog a running hosted session waits on, from its screen (and transcript); or null. */
  const readDialog = async (session: string): Promise<SessionAsking | null> => {
    const hosted = hostedFor(db, session);
    const live = readLive().get(session);
    if (hosted?.state !== 'running' || live?.status !== 'waiting') return null;
    // No screen: what it asks is a held request, answered from its card (chat-routes.ts).
    if (!hasTerminal(hosted)) return null;
    const screen = readAskDialog((await call('read', { id: hosted.id }, { socket })).text);
    if (!screen) return null;
    const known = sessionAsking(session, locate(session, live.cwd), {
      waitingFor: live.waitingFor,
      cwd: live.cwd,
    });
    const first = known?.questions[0];
    const asking: SessionAsking =
      known && first && known.questions.length === 1 && asksThis(screen, first)
        ? known
        : (() => {
            const question = screenQuestion(screen);
            return {
              callId: askKey(question),
              at: Date.now(),
              questions: [question],
              ...(screen.several ? { more: true } : {}),
            };
          })();
    const now = Date.now();
    for (const [key, value] of seen) if (now - value.at > SEEN_MS) seen.delete(key);
    seen.set(seenKey(session, asking.callId), { asking, at: now });
    return asking;
  };

  app.get(`${DIALOGS_PATH}/:session`, async (c) => {
    const session = c.req.param('session');
    if (!/^[\w.-]{1,100}$/.test(session)) return c.json({ error: 'no such session' }, 404);
    return c.json({ asking: await readDialog(session) } satisfies DialogResponse);
  });

  app.post(`${DIALOGS_PATH}/:session`, async (c) => {
    const session = c.req.param('session');
    const input = await body(c.req.raw);
    const callId = typeof input.call === 'string' ? input.call : '';
    const answer = typeof input.answer === 'string' ? input.answer.trim() : '';
    if (!callId || !answer || answer.length > ANSWER_MAX) {
      return c.json({ error: `expected { call, answer } (at most ${ANSWER_MAX} characters)` }, 400);
    }
    const open = (why: string) => c.json({ error: `Open the session: ${why}` }, 409);
    const remembered = seen.get(seenKey(session, callId));
    const question = remembered?.asking.questions[0];
    if (!remembered || !question) return open('this dialog was not read here');
    if (remembered.asking.more) return open('the dialog asks several questions');
    const hosted = hostedFor(db, session);
    if (!hosted) return open('Vitrine does not run this session');
    const live = readLive().get(session);
    const waiting = hosted.state === 'running' && live?.status === 'waiting';
    // The dialog went with its process: the session slept, or ended, since it was read.
    const restarted = hosted.state !== 'running' || (hosted.startedAt ?? 0) > remembered.at;
    if (!waiting && restarted) {
      if (liveElsewhere(hosted.state, session)) return open('it runs in another terminal');
      unarchive(db, [hosted.id]);
      await asOwner(sentFrom(c, db)).prompt(hosted.id, lostDialogPrompt(question, answer));
      seen.delete(seenKey(session, callId));
      notify([session]);
      return c.json({ how: 'prompt' } satisfies DialogAnswerResponse);
    }
    if (!waiting) return open('the dialog is no longer on its screen');
    const outcome = await answerAskDialog(hosted.id, question, answer, { socket });
    if (!outcome.ok) {
      return open(outcome.pressed ? `${outcome.reason} (keys were pressed)` : outcome.reason);
    }
    seen.delete(seenKey(session, callId));
    noteWord(db, session, sentFrom(c, db));
    notify([session]);
    return c.json({ how: 'dialog' } satisfies DialogAnswerResponse);
  });

  app.delete(`${ANSWERS_PATH}/:question`, (c) => {
    try {
      const record = withdrawAnswer(db, c.req.param('question'));
      notify([record.sessionId]);
      return respond(c, record);
    } catch (error) {
      return refused(c, error);
    }
  });
}
