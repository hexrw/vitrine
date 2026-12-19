// `vitrine notify`: a notification for the owner's Inbox (docs/inbox.md), from the session it runs
// in, or from a script outside any session. The text is kept as plain text, capped; a --key
// folds repeats into one notification; a session may send RATE_MAX in RATE_WINDOW_MS.
import { open } from '../core/db.ts';
import {
  InboxError,
  RATE_MAX,
  RATE_WINDOW_MS,
  sendNotification,
  TITLE_MAX,
} from '../core/inbox.ts';
import { publicUrl } from '../core/paths.ts';
import { ensureSession } from '../core/store.ts';
import { INBOX_SEVERITIES, SENT_KINDS } from '../shared/inbox-kinds.ts';
import type { InboxSeverity } from '../shared/types.ts';
import { CliError, type CommandSpec, type Input } from './args.ts';
import { textOrStdin } from './common.ts';

/** The session it runs in, when it runs in one. */
function sessionOf(input: Input): string | null {
  const sid =
    input.str('session') || process.env.VITRINE_SESSION || process.env.CLAUDE_CODE_SESSION_ID;
  if (!sid) return null;
  if (!/^[\w.-]+$/.test(sid) || /^\.+$/.test(sid)) {
    throw new CliError(`not a usable session id: ${JSON.stringify(sid)}`, 2);
  }
  return sid;
}

async function notify(input: Input): Promise<void> {
  const title = input.str('title') ?? '';
  const sid = sessionOf(input);
  const db = open();
  try {
    if (sid) ensureSession(db, sid, { cwd: process.cwd() });
    const body = input.str('body');
    const result = sendNotification(
      db,
      {
        title,
        body: body === undefined ? null : await textOrStdin(body),
        kind: input.str('kind'),
        severity: input.str('severity') as InboxSeverity | undefined,
        key: input.str('key') ?? null,
        about: input.str('about') ?? null,
      },
      sid,
    );
    const n = result.notification;
    if (result.outcome === 'muted' || !n) {
      console.log(
        `muted: the owner turned off ${input.str('kind') ?? 'note'} notifications, so nothing was kept`,
      );
      return;
    }
    const about = n.about ? `, about ${n.about.type} ${n.about.label}` : '';
    console.log(
      result.outcome === 'folded'
        ? `folded into "${n.title}" (${n.count} times, unread again${about})`
        : `added "${n.title}" (${n.kind}, ${n.severity}${about})`,
    );
    console.log(`inbox: ${publicUrl()}/inbox`);
  } catch (error) {
    if (error instanceof InboxError) {
      throw new CliError(`notify: ${error.message}`, error.status === 429 ? 1 : 2);
    }
    throw error;
  } finally {
    db.sqlite.close();
  }
}

export const NOTIFY: CommandSpec[] = [
  {
    name: 'notify',
    group: 'records',
    summary: "Send a notification to the owner's Inbox: something that happened, nothing to do",
    details: [
      'The Inbox holds what is worth knowing and waits on nobody; what needs the owner to act ' +
        'is a question (vitrine question) or an action item (vitrine action) instead.',
      `The title is one line of plain text (at most ${TITLE_MAX} characters); the body is short ` +
        'plain text. Neither is read as Markdown or HTML. A --key folds repeats: sending the ' +
        'same key again from this session updates that notification (its count, its time, ' +
        `unread again) instead of adding one. At most ${RATE_MAX} in ` +
        `${RATE_WINDOW_MS / 60_000} minutes per session. Outside a session it is sent from ` +
        'outside, about nothing unless --about says.',
    ],
    session: true,
    args: [
      { name: 'title', help: 'one line: what happened, such as "Deployed the shop to staging"' },
    ],
    options: [
      {
        name: 'body',
        type: 'string',
        metavar: 'TEXT',
        help: 'a few lines more; - reads it from standard input',
      },
      { name: 'kind', type: 'string', choices: SENT_KINDS, help: 'what it is (default note)' },
      {
        name: 'severity',
        type: 'string',
        choices: INBOX_SEVERITIES,
        help: 'info, notice or warning (default: the kind’s); a warning shows on open pages once',
      },
      {
        name: 'key',
        type: 'string',
        help: 'a short slug, such as deploy-staging: a later send with it updates the same one',
      },
      {
        name: 'about',
        type: 'string',
        metavar: 'WHAT',
        help:
          'session (default), project, none, todo:a1, setting:KEY, plugin:NAME@MARKETPLACE or ' +
          'page:NAME (board, todo, sessions, skills, plugins, usage, settings, ...)',
      },
    ],
    examples: [
      'vitrine notify "Deployed the shop to staging" --kind done --key deploy-staging',
      'vitrine notify "CI is red on main" --kind problem --body "The cart test fails since 9:40."',
      'vitrine notify "Waiting for the review on the pull request" --about todo:a1',
    ],
    run: notify,
  },
];
