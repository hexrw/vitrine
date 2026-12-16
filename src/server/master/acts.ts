// What the master does to a session, through the same functions the pages' endpoints use: the
// daemon's existing calls (create, wake or queueWake, send, stop, rename, prompt) and the store's
// life-cycle marks. No new daemon call. Tests hand the master a fake of this interface.
import type { Db } from '../../core/db.ts';
import { setKeepAwake } from '../../core/lifecycle.ts';
import { createWorktree } from '../../core/start.ts';
import { archiveSessions, putToSleep } from '../../daemon/archive.ts';
import { call, hello } from '../../daemon/client.ts';
import { socketPath } from '../../daemon/paths.ts';
import { modelRefusal } from '../../daemon/protocol.ts';
import { renameSession } from '../../daemon/rename.ts';
import { watchTrust } from '../../daemon/trust.ts';
import type { HostedSession } from '../../shared/types.ts';
import { promptSession } from '../chat-routes.ts';
import { compactSession, openSession } from '../lifecycle.ts';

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
  /** The owner's own words typed in (Send as mine), with the chat's refusals. */
  prompt(id: string, text: string): Promise<HostedSession>;
}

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
      const session = await call(
        'create',
        {
          cwd: input.cwd,
          title: input.title,
          prompt: input.prompt,
          resume: input.resume,
          ...(input.model ? { model: input.model } : {}),
        },
        opts,
      );
      if (input.trust) {
        watchTrust(db, session.id, true, opts).catch((error: unknown) =>
          console.warn(
            `vitrine: trust check of ${session.id}: ${error instanceof Error ? error.message : String(error)}`,
          ),
        );
      }
      notify();
      return session;
    },
    async prompt(id, text) {
      const session = await promptSession(db, id, text, opts);
      told(session);
      return session;
    },
  };
}
