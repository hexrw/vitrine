// What the commands share: the session, the printed report, small file helpers.
import { statSync } from 'node:fs';
import { type Db, open } from '../core/db.ts';
import { sessionUrl } from '../core/paths.ts';
import { ensureSession } from '../core/store.ts';
import { die, type Input, type OptionSpec } from './args.ts';

export function sessionId(input: Input): string {
  const sid =
    input.str('session') || process.env.VITRINE_SESSION || process.env.CLAUDE_CODE_SESSION_ID;
  if (!sid) {
    die('no session id: pass --session ID (inside Claude Code it is $CLAUDE_CODE_SESSION_ID)');
  }
  if (!/^[\w.-]+$/.test(sid) || /^\.+$/.test(sid)) {
    die(`not a usable session id: ${JSON.stringify(sid)} (letters, digits, - _ and . only)`);
  }
  return sid;
}

/** The store, with a row for this session (created on its first publish). */
export function openSession(input: Input): { db: Db; sid: string } {
  const sid = sessionId(input);
  const db = open();
  ensureSession(db, sid, { cwd: process.cwd() });
  return { db, sid };
}

export function printView(sid: string): void {
  console.log(`view: ${sessionUrl(sid)}`);
}

export function report(
  sid: string,
  id: number,
  kind: string,
  title: string | null | undefined,
  detail?: string | null,
): void {
  console.log(`added #${id} ${kind} "${title ?? ''}"${detail ? ` (${detail})` : ''}`);
  printView(sid);
}

export function warn(message: string): void {
  process.stderr.write(`vitrine: ${message}\n`);
}

export function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** The text itself, or standard input when it is "-". */
export async function textOrStdin(text: string): Promise<string> {
  return text === '-' ? await Bun.stdin.text() : text;
}

export const TITLE: OptionSpec = {
  name: 'title',
  short: 't',
  type: 'string',
  help: 'short label shown in the UI',
};

export const CAPTION: OptionSpec = {
  name: 'caption',
  short: 'c',
  type: 'string',
  help: 'one or two sentences on what this shows and what to look at',
};

export const SECTION: OptionSpec = {
  name: 'section',
  type: 'string',
  metavar: 'NAME',
  help: 'heading to group the item under on the page, such as "Before", "After" or "Staging"',
};
