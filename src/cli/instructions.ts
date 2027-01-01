// `vitrine instructions`: what Vitrine tells a session, as the hooks give it, and where it stands:
// with the hooks, or in a block of Claude Code's global instructions (src/hooks/instructions-move.ts).

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { open } from '../core/db.ts';
import { hostedIdsOf, TERMINAL_ENV } from '../core/hosted.ts';
import { composeInstructions, type SessionKind } from '../core/instructions/compose.ts';
import { claudeDir } from '../core/paths.ts';
import { readConfig } from '../core/slot-config.ts';
import { blockIn } from '../hooks/instructions.ts';
import {
  blockBody,
  CHANGED_BY_HAND,
  keepAsBlock,
  moveBlock,
  notCarried,
  writeBlock,
} from '../hooks/instructions-move.ts';
import { currentSettings, hookAnswers } from '../hooks/instructions-note.ts';
import { type CommandSpec, die, type Input } from './args.ts';
import { insideSession, namedSession } from './common.ts';

/** Which session is asked about: the one named, the one this runs in, else one Vitrine runs. */
function kindOf(input: Input): SessionKind {
  if (input.flag('subagent')) return 'subagent';
  if (input.flag('outside')) return 'outside';
  const sid = namedSession(input);
  if (input.str('session') && sid)
    return hostedIdsOf(open(), sid).length > 0 ? 'hosted' : 'outside';
  return insideSession() && !process.env[TERMINAL_ENV] ? 'outside' : 'hosted';
}

const WHO: Record<SessionKind, string> = {
  hosted: 'a session Vitrine runs',
  outside: 'a session started outside Vitrine',
  subagent: 'a subagent',
};

function show(input: Input): void {
  const kind = kindOf(input);
  const hosted = kind === 'hosted' || (kind === 'subagent' && !input.flag('outside'));
  const { name, text } = composeInstructions(kind, currentSettings(), {
    slot: readConfig().enabled,
    hosted,
  });
  // The size goes to standard error: what a session reads can be piped on as it is.
  if (name === null) {
    console.error(`${WHO[kind]} is told nothing (Settings, Sessions, Instructions)`);
    return;
  }
  console.log(text);
  const tokens = Math.round(text.length / 4);
  console.error(`\n${WHO[kind]}: ${name}, ${text.length} characters, about ${tokens} tokens`);
}

/** Moves the text into the block, or back to the hooks. The owner's alone: it is their own file. */
async function move(toBlock: boolean, bin: string): Promise<void> {
  if (insideSession()) {
    die(
      'instructions: where the instructions stand is something only the owner changes, since it writes ' +
        'into their CLAUDE.md: in a terminal of their own, outside a Claude Code session',
    );
  }
  const memory = join(claudeDir(), 'CLAUDE.md');
  if (blockIn(memory) === 'changed') die(`instructions: ${CHANGED_BY_HAND(memory)}`, 1);
  if (toBlock) {
    const body = blockBody();
    if (body === '')
      die('instructions: Instructions for Claude is off, so there is no text to write');
    keepAsBlock(true);
    console.log(writeBlock(memory, body) ?? `the Vitrine block is in ${memory} already`);
    console.log('The hooks stay quiet while it is there. Back: vitrine instructions --as-hook');
    return;
  }
  const file = join(claudeDir(), 'settings.json');
  const settings = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const why = notCarried(settings);
  if (why) die(`instructions: ${why}: vitrine hooks install`, 1);
  const { did, kept } = await moveBlock(memory, {
    settings,
    answers: () => hookAnswers(bin),
    asBlock: false,
  });
  if (kept) die(`instructions: ${kept}`, 1);
  keepAsBlock(false);
  console.log(did ?? `no Vitrine block in ${memory}: the hooks tell sessions already`);
}

export const INSTRUCTIONS: CommandSpec[] = [
  {
    name: 'instructions',
    group: 'run',
    summary: 'Show what Vitrine tells a session when it starts, and how long that is',
    details: [
      'Claude Code’s hooks give it to every session at its start, after /clear and after a ' +
        'compaction: the rules to one Vitrine runs (Settings, Instructions for Claude), a pointer ' +
        'to one started elsewhere, two sentences to a subagent. Without an option: what the ' +
        'session this runs in is told; outside a session, what one Vitrine runs is told.',
      '--as-block writes the text into Claude Code’s global instructions (CLAUDE.md) instead, ' +
        'between two markers, where every session and subagent reads it; updates keep it there. ' +
        '--as-hook takes it out again. Both are the owner’s, refused inside a session.',
    ],
    options: [
      { name: 'outside', type: 'boolean', help: 'what a session started outside Vitrine is told' },
      { name: 'subagent', type: 'boolean', help: 'what a subagent is told' },
      {
        name: 'session',
        type: 'string',
        metavar: 'ID',
        help: 'what this session is told, by where it was started',
      },
      { name: 'as-block', type: 'boolean', help: 'keep the text in a block in CLAUDE.md' },
      { name: 'as-hook', type: 'boolean', help: 'take that block out: the hooks carry the text' },
    ],
    examples: [
      'vitrine instructions',
      'vitrine instructions --outside',
      'vitrine instructions --as-block',
    ],
    run: async (input) => {
      const [toBlock, toHook] = [input.flag('as-block'), input.flag('as-hook')];
      if (toBlock && toHook) die('instructions: --as-block or --as-hook, not both');
      if (toBlock || toHook) return move(toBlock, Bun.which('vitrine') ?? process.execPath);
      show(input);
    },
  },
];
