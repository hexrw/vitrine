// What lifts each kind of refusal (docs/blocked.md, "The step"): who can, the exact step, the words
// the owner may send the session as they are, the command to copy and the setting to open. For a
// blocker Vitrine makes itself; a session says its own step. Words that let a session do something
// name all of it, so there are none for a call that one line does not show whole.
import type { BlockedBy, BlockerNeeds } from '../shared/types.ts';

export interface StepWords {
  needs: BlockerNeeds;
  step: string;
  say: string | null;
  command: string | null;
  setting: string | null;
}

const NO_VERDICT = /^(?:Auto mode could not evaluate|Classifier unavailable)/i;

const may = (all: string | null) => all && `You may do this now, then go on: ${all}`;
const again = (all: string | null) => all && `Try this again now: ${all}`;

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

/** Tells what the owner did, and lets the session do nothing it was refused. */
const signedIn = (name: string | undefined) =>
  `I have signed in${name ? ` to ${name}` : ''}. Go on.`;

/**
 * The step of a refusal, by who refused. `whole`: `target` is all that the call would do
 * (wholeCall in src/core/blocked.ts). Else it is offered neither as words to send nor to copy.
 */
export function blockerWords({
  by,
  guard,
  reason,
  target,
  whole,
}: {
  by: BlockedBy;
  guard: string | null;
  reason: string | null;
  target: string | null;
  whole: boolean;
}): StepWords {
  const none = { say: null, command: null, setting: null };
  const all = whole ? target : null;
  if (by === 'auto') {
    return NO_VERDICT.test(reason ?? '')
      ? {
          ...none,
          needs: 'other',
          step: 'The safety check gave no answer this time. Tell the session to try again in a minute.',
          say: again(all),
        }
      : {
          ...none,
          needs: 'owner',
          step: 'Tell the session that it may do this: the safety check reads your words.',
          say: may(all),
        };
  }
  if (by === 'rule') {
    return {
      ...none,
      needs: 'setting',
      step: 'A rule in Claude Code’s permissions refuses it. Type /permissions in the session to see and change its deny rules, or do this yourself.',
      command: all,
    };
  }
  if (by === 'hook') {
    return {
      ...none,
      needs: 'setting',
      step: 'A hook in Claude Code’s settings refused it. Type /hooks in the session to see it, or do this yourself.',
      command: all,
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
      say: signedIn(sign?.name),
      command: sign?.command ?? null,
    };
  }
  switch (guard) {
    case 'never-run':
      return {
        ...none,
        needs: 'setting',
        step: 'It is on your never-run list. Take the line off the list, or run the command yourself.',
        command: all,
        setting: 'neverRun',
      };
    case 'away':
      return {
        ...none,
        needs: 'owner',
        step: 'Nobody was there to allow it. Tell the session to try again, then answer its prompt.',
        say: again(all),
      };
    case 'long':
      return {
        ...none,
        needs: 'owner',
        step: 'Tell the session that it may: for 30 minutes after you write, it is let do this. To allow it always, tick it on the session’s page.',
        say: may(all),
      };
    case 'owner-only':
      return {
        ...none,
        needs: 'owner',
        step: 'Only you do this. Do it yourself, then tell the session.',
        say: all && `I have done this myself, so go on: ${all}`,
        command: all?.startsWith('vitrine ') ? all : null,
      };
    default:
      return { ...none, needs: 'owner', step: 'Tell the session what to do in its place.' };
  }
}
