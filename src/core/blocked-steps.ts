// What lifts each kind of refusal (docs/blocked.md, "The step"): who can, the exact step, the words
// the owner may send the session as they are, the command to copy and the setting to open. For a
// blocker Vitrine makes itself; a session says its own.
import type { BlockedBy, BlockerNeeds } from '../shared/types.ts';
import { clip } from './redact.ts';

export interface StepWords {
  needs: BlockerNeeds;
  step: string;
  say: string | null;
  command: string | null;
  setting: string | null;
}

const NO_VERDICT = /^(?:Auto mode could not evaluate|Classifier unavailable)/i;

const may = (target: string | null): string =>
  target
    ? `You may do this: ${clip(target, 200)}. Do it now and go on.`
    : 'You may do that. Go on.';
const again = (target: string | null): string =>
  target ? `Try this again now: ${clip(target, 200)}` : 'Try that again now.';

/** A tool that says plainly that nobody is signed in, and what signs in. */
export interface LoginSign {
  program: RegExp;
  says: RegExp;
  command: string;
  name: string;
}

/**
 * Only words a program writes for this and nothing else, and only after that program was called:
 * any other error that speaks of a login is no sure sign.
 */
export const LOGIN_SIGNS: readonly LoginSign[] = [
  {
    program: /^gh\b/,
    says: /To get started with GitHub CLI, please run:\s+gh auth login|gh auth login` to authenticate|The token in .+ is invalid/,
    command: 'gh auth login',
    name: 'GitHub',
  },
  {
    program: /^glab\b/,
    says: /glab auth login/,
    command: 'glab auth login',
    name: 'GitLab',
  },
  {
    program: /^git (?:push|pull|fetch|clone|ls-remote)\b/,
    says: /^fatal: (?:Authentication failed for|could not read (?:Username|Password) for)|Permission denied \(publickey/m,
    command: 'git fetch',
    name: 'the git server',
  },
  {
    program: /^aws\b/,
    says: /Unable to locate credentials|The SSO session associated with this profile has expired|Token has expired and refresh failed/,
    command: 'aws sso login',
    name: 'AWS',
  },
  {
    program: /^(?:npm|pnpm|yarn) /,
    says: /\bENEEDAUTH\b/,
    command: 'npm login',
    name: 'npm',
  },
  {
    program: /^(?:npx )?wrangler\b/,
    says: /You are not authenticated\. Please run `wrangler login`/,
    command: 'wrangler login',
    name: 'Cloudflare',
  },
];

/** The login a failed command says is missing; null when nothing says so for sure. */
export function missingLogin(parts: readonly string[], output: string): LoginSign | null {
  return (
    LOGIN_SIGNS.find((s) => s.says.test(output) && parts.some((p) => s.program.test(p))) ?? null
  );
}

const SIGNED_IN = 'I have signed in. Try it again and go on.';

/** The step of a refusal, by who refused. */
export function blockerWords({
  by,
  guard,
  reason,
  target,
}: {
  by: BlockedBy;
  guard: string | null;
  reason: string | null;
  target: string | null;
}): StepWords {
  const none = { say: null, command: null, setting: null };
  if (by === 'auto') {
    return NO_VERDICT.test(reason ?? '')
      ? {
          ...none,
          needs: 'other',
          step: 'The safety check gave no answer this time. Tell the session to try again in a minute.',
          say: again(target),
        }
      : {
          ...none,
          needs: 'owner',
          step: 'Tell the session that it may do this: the safety check reads your words.',
          say: may(target),
        };
  }
  if (by === 'rule') {
    return {
      ...none,
      needs: 'setting',
      step: 'A rule in Claude Code’s permissions refuses it. Type /permissions in the session to see and change its deny rules, or do this yourself.',
      command: target,
    };
  }
  if (by === 'hook') {
    return {
      ...none,
      needs: 'setting',
      step: 'A hook in Claude Code’s settings refused it. Type /hooks in the session to see it, or do this yourself.',
      command: target,
    };
  }
  if (by === 'login') {
    const sign = LOGIN_SIGNS.find((s) => reason?.startsWith(`${s.name}: `));
    return {
      ...none,
      needs: 'login',
      step: sign
        ? `Sign in to ${sign.name} in a terminal, then tell the session.`
        : 'Sign in, then tell the session.',
      say: SIGNED_IN,
      command: sign?.command ?? null,
    };
  }
  switch (guard) {
    case 'never-run':
      return {
        ...none,
        needs: 'setting',
        step: 'It is on your never-run list. Take the line off the list, or run the command yourself.',
        command: target,
        setting: 'neverRun',
      };
    case 'away':
      return {
        ...none,
        needs: 'owner',
        step: 'Nobody was there to allow it. Tell the session to try again, then answer its prompt.',
        say: again(target),
      };
    case 'long':
      return {
        ...none,
        needs: 'owner',
        step: 'Tell the session that it may: for 30 minutes after you write, it is let do this. To allow it always, tick it on the session’s page.',
        say: may(target),
      };
    case 'owner-only':
      return {
        ...none,
        needs: 'owner',
        step: 'Only you do this. Do it yourself, then tell the session.',
        say: 'I have done that myself. Go on.',
        command: target?.startsWith('vitrine ') ? target : null,
      };
    default:
      return { ...none, needs: 'owner', step: 'Tell the session what to do in its place.' };
  }
}
