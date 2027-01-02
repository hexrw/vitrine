// What the master does to a session, through the same functions the pages' endpoints use: the
// daemon's existing calls (create, wake or queueWake, send, stop, rename, prompt) and the store's
// life-cycle marks. No new daemon call. Tests hand the master a fake of this interface.
//
// MasterAnswers: how a card answers what a session asks, through the functions To do's own
// presses use (the chat view's held requests, src/server/chat-live.ts; a recorded question's
// delivery, src/core/answers.ts).
import { deliverNow } from '../../core/answers.ts';
import type { Db } from '../../core/db.ts';
import { setKeepAwake } from '../../core/lifecycle.ts';
import { capRefusal, runningNow, sessionCaps } from '../../core/session-cap.ts';
import { recordSend, type Sender } from '../../core/session-sends.ts';
import { readLive } from '../../core/sessions.ts';
import { getSettings } from '../../core/settings.ts';
import { createWorktree } from '../../core/start.ts';
import { newSessionPrompt, ticketOf } from '../../core/ticket-start.ts';
import { keepStartTicket } from '../../core/tickets/start-ticket.ts';
import { archiveSessions, putToSleep } from '../../daemon/archive.ts';
import { call, hello, promptSender } from '../../daemon/client.ts';
import { socketPath } from '../../daemon/paths.ts';
import { modelRefusal, startOptionsRefusal } from '../../daemon/protocol.ts';
import { renameSession } from '../../daemon/rename.ts';
import { watchTrust } from '../../daemon/trust.ts';
import { isDefaultStart, startDefaults } from '../../shared/start-options.ts';
import type {
  ChatAnswer,
  ChatAnswerResponse,
  ChatRequest,
  HostedBacking,
  HostedSession,
} from '../../shared/types.ts';
import type { ChatLive } from '../chat-live.ts';
import { promptSession } from '../chat-routes.ts';
import { compactSession, openSession } from '../lifecycle.ts';
import { startKind } from '../start-kind.ts';

export interface StartInput {
  cwd: string;
  title: string | null;
  prompt: string | null;
  /** A Claude Code model alias or name; null: the default. */
  model: string | null;
  /** The Claude session to resume. */
  resume: string | null;
  /** Answer the folder trust dialog (a project's own folder). */
  trust: boolean;
  /** The ticket it is for: with no prompt, it starts on it (src/core/ticket-start.ts). */
  ticket?: string | null;
  /** What it runs in, asked for by name; absent: the setting startBacking. */
  backing?: HostedBacking;
  /** Started at once by the master, with no card the owner pressed: capped as such. */
  byItself?: boolean;
}

export interface MasterActs {
  /** Wakes a sleeping session (queued, as opening it does). */
  wake(id: string): Promise<void>;
  /** Esc in a working session. */
  stop(id: string): Promise<void>;
  /** Puts a running session to sleep. */
  sleep(id: string): Promise<void>;
  /** `/compact <focus>` now, refused unless idle. */
  compact(id: string, focus: string): Promise<void>;
  archive(id: string, archived: boolean): Promise<void>;
  keepAwake(id: string, on: boolean): Promise<void>;
  rename(id: string, title: string | null): Promise<void>;
  /** A new worktree in a project's folder, as New session makes one; its path. */
  worktree(input: { project: string; folder: string; name: string }): Promise<string>;
  start(input: StartInput): Promise<HostedSession>;
  /** Why a session asked to run in that cannot start in the folder now, in words, or null. */
  kindRefusal?(backing: HostedBacking, cwd: string): Promise<string | null>;
  /** The owner's own words typed in (Send as mine), with the chat's refusals. */
  prompt(id: string, text: string): Promise<HostedSession>;
}

/** The master as who sent a prompt: no session of its own to open, so by its name alone. */
const MASTER: Sender = {
  by: 'session',
  sessionId: null,
  hostedId: null,
  title: 'Vitrine’s master agent',
};

/** The real acts, on the session daemon at `socket`; `notify` tells the pages what changed. */
export function daemonActs(
  db: Db,
  notify: (sessions?: readonly string[]) => void,
  socket = socketPath(),
): MasterActs {
  const opts = { socket };
  const told = (session: HostedSession | null | undefined) =>
    notify(session?.claudeSessionId ? [session.claudeSessionId] : undefined);
  return {
    async wake(id) {
      told(await openSession(db, id, {}, opts));
    },
    async stop(id) {
      await call('send', { id, data: '\x1b' }, opts);
    },
    async sleep(id) {
      await putToSleep(db, id, 'idle', opts);
      notify();
    },
    async compact(id, focus) {
      told(await compactSession(db, id, focus, opts));
    },
    async archive(id, archived) {
      const done = await archiveSessions(db, [id], archived, 'owner', opts);
      notify(done.claude);
    },
    async keepAwake(id, on) {
      setKeepAwake(db, id, on);
      notify();
    },
    async rename(id, title) {
      // The one way to rename (src/daemon/rename.ts): the board's row is named with the record.
      const done = await renameSession(db, id, title, opts);
      if (!done) throw new Error('No such session.');
      notify(done.sessionId ? [done.sessionId] : undefined);
    },
    async worktree(input) {
      const made = await createWorktree(db, { ...input, base: null, branch: null });
      return made.worktree.path;
    },
    async start(input) {
      if (input.model) {
        // An older daemon ignores the model and would start the default one: asked first.
        const refused = modelRefusal(input.model, await hello(socket));
        if (refused) throw new Error(refused);
      }
      // The defaults only (the master has no say in start options), and never through a daemon
      // that would start claude without them.
      const settings = getSettings(db);
      const defaults = startDefaults(settings);
      if (!isDefaultStart(defaults)) {
        const refused = startOptionsRefusal(defaults, await hello(socket));
        if (refused) throw new Error(refused);
      }
      const { backing, refused: notSdk } = await startKind({
        asked: input.backing,
        cwd: input.cwd,
        options: defaults,
        settings,
        hello: () => hello(socket),
      });
      if (notSdk) throw new Error(notSdk);
      if (input.byItself) {
        // Not pressed by the owner: counted. Whether it may start by itself now was asked before it
        // was one (startRightAway in tools.ts): held, it is a card.
        const running = runningNow(db, await call('list', {}, opts));
        const over = capRefusal(sessionCaps(settings), running, 'master');
        if (over) throw new Error(over);
      }
      const prompt = newSessionPrompt(db, {
        typed: input.prompt,
        resume: input.resume,
        ticket: input.ticket ?? null,
        cwd: input.cwd,
      });
      const askedAt = Date.now();
      const session = await call(
        'create',
        {
          cwd: input.cwd,
          title: input.title,
          prompt,
          resume: input.resume,
          ...(input.model ? { model: input.model } : {}),
          ...(backing === 'chat' ? { backing } : {}),
        },
        opts,
      );
      // Nobody pressed for these words, so they never count as the owner's (ownerSaid, noteWritten).
      if (input.byItself && prompt) {
        recordSend(db, session, MASTER, { via: 'new', text: prompt }, askedAt);
      }
      keepStartTicket(db, session.id, ticketOf(db, input.ticket ?? null, input.cwd));
      if (input.trust && backing === 'terminal') {
        watchTrust(db, session.id, true, opts).catch((error: unknown) =>
          console.warn(
            `vitrine: trust check of ${session.id}: ${error instanceof Error ? error.message : String(error)}`,
          ),
        );
      }
      notify();
      return session;
    },
    async kindRefusal(backing, cwd) {
      const settings = getSettings(db);
      const options = startDefaults(settings);
      const ask = { asked: backing, cwd, options, settings, hello: () => hello(socket) };
      return (await startKind(ask)).refused;
    },
    async prompt(id, text) {
      const session = await promptSession(db, id, text, opts);
      told(session);
      return session;
    },
  };
}

export interface MasterAnswers {
  /** The requests held for the owner now (permissions, plans, question dialogs). */
  requests(): ChatRequest[];
  /** Answers a held request, as To do's card does; rejects when the answer does not fit it. */
  answer(id: string, answer: ChatAnswer): ChatAnswerResponse | Promise<ChatAnswerResponse>;
  /** Types a recorded question's answer given now into its session, as To do's box does. */
  deliver(question: string): Promise<void>;
}

/** The real answers: the chat view's held requests, and the answers' own delivery. */
export function serverAnswers(
  db: Db,
  chat: ChatLive | null,
  notify: (sessions?: readonly string[]) => void,
  socket = socketPath(),
): MasterAnswers {
  const sender = promptSender(socket);
  return {
    requests: () => chat?.requests() ?? [],
    async answer(id, answer) {
      if (!chat) throw new Error('the chat view is not running in this server');
      return chat.respond(id, answer);
    },
    async deliver(question) {
      const record = await deliverNow(db, question, sender, {
        liveElsewhere: (id) => readLive().has(id),
      });
      notify([record.sessionId]);
    },
  };
}
