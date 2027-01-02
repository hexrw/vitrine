// What a refused call was about (docs/blocked.md, "The same action"): enough of a command to know it
// again when it is written a little differently, and to say it in words. Plain text in and out.
import { dropLeading, SHELL_TOOLS, simpleCommands } from './shell-line.ts';

type Obj = Record<string, unknown>;

/** Commands that prepare or print: never what was refused, so never what tells two calls apart. */
const ASIDE = new Set(
  'cd pushd popd echo printf export set unset true false sleep wait pwd test [ [[ head tail cat tee grep sed awk jq wc sort uniq'.split(
    ' ',
  ),
);
/**
 * What a call's target is, for the tools whose target is all there is to allow. None that edits or
 * writes a file, whose change the line would not show, and none not known here.
 */
export const WHOLE_INPUT: Readonly<Record<string, string>> = {
  Bash: 'command',
  WebFetch: 'url',
  Read: 'file_path',
};
const WORDS_MAX = 5;
const PARTS_MAX = 6;

const program = (word: string): string => word.replace(/^.*\//, '');

/** One simple command without its options: `gh pr merge 99 --squash` is `gh pr merge 99`. */
function bare(words: readonly string[]): string | null {
  const [first, ...rest] = dropLeading(words);
  if (!first) return null;
  const name = program(first);
  if (!name) return null;
  const said = rest.filter((w) => w && !w.startsWith('-') && !/\s/.test(w)).slice(0, WORDS_MAX);
  return [name, ...said].join(' ').slice(0, 200);
}

/**
 * The parts of a call, sorted: each simple command of a line without its options, or the tool and
 * what it works on. Empty for a line that holds nothing to know it by.
 */
export function actionParts(tool: string, input: Obj, target: string | null): string[] {
  if (typeof input.command !== 'string') return [`${tool} ${target ?? ''}`.trim().slice(0, 200)];
  const all = simpleCommands(input.command).flatMap((c) => bare(c.words) ?? []);
  const own = all.filter((part) => !ASIDE.has(part.split(' ')[0] ?? ''));
  return [...new Set(own.length > 0 ? own : all)].slice(0, PARTS_MAX).sort();
}

const holds = (all: readonly string[], some: readonly string[]): boolean =>
  some.length > 0 && some.every((part) => all.includes(part));

/** Two refused calls are of the same action: one does all that the other does. */
export const sameAction = (a: readonly string[], b: readonly string[]): boolean =>
  holds(a, b) || holds(b, a);

/** A call that ran did all of what was refused. */
export const covers = (ran: readonly string[], refused: readonly string[]): boolean =>
  holds(ran, refused);

/** Where a line goes first and the variables it sets, before what it runs. */
const BEFORE =
  /^(?:cd\s+(?:"[^"]*"|'[^']*'|[^\s;&|]+)\s*(?:&&|;)\s*|[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|[^\s;&|"']*)\s+)+/;

/**
 * What was being done, as a row says it after "Blocked:". `target` is redacted already. A merge or a
 * push speaks for its line, which may do more than that.
 */
export function actionWords(tool: string, parts: readonly string[], target: string | null): string {
  const more = parts.length > 1 ? ', and more' : '';
  for (const part of parts) {
    const merge = /^(?:gh pr|glab mr) merge(?: (\S+))?/.exec(part);
    if (merge) {
      const number = /(\d+)\/?$/.exec(merge[1] ?? '')?.[1];
      return `${number ? `merging pull request ${number}` : 'merging a pull request'}${more}`;
    }
    const push = /^git push(?: (.+))?$/.exec(part);
    if (push) return `${push[1] ? `pushing to ${push[1]}` : 'pushing'}${more}`;
  }
  const what = target ?? '';
  const file = what.replace(/^.*\//, '');
  if (SHELL_TOOLS.has(tool)) return `running ${what.replace(BEFORE, '') || what}`;
  if (/^(?:Edit|Write|MultiEdit|NotebookEdit)$/.test(tool)) return `changing ${file}`;
  if (tool === 'Read') return `reading ${file}`;
  if (tool === 'WebFetch') return `reading ${what}`;
  const mcp = /^mcp__(.+?)__(.+)$/.exec(tool);
  if (mcp)
    return `${(mcp[2] ?? '').replaceAll('_', ' ')} with ${(mcp[1] ?? '').replaceAll('_', ' ')}`;
  return what ? `${tool}: ${what}` : tool;
}
