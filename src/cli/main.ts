#!/usr/bin/env bun
// vitrine: put evidence of a session's work where the user can see it.
import { ADMIN } from './admin.ts';
import { CliError, commandHelp, mainHelp, parse } from './args.ts';
import { BATCH } from './batch.ts';
import { CAPTURE } from './capture.ts';
import { HOOK } from './hook.ts';
import { PUBLISH } from './publish.ts';
import { RECORDS } from './records.ts';

// biome-ignore format: a list
const ORDER = [
  'add', 'shot', 'record', 'batch', 'diagram', 'link', 'note', 'summary', 'set',
  'goal', 'criterion', 'decision', 'verify', 'untracked', 'question', 'human', 'mark', 'type',
  'card',
  'ls', 'edit', 'rm', 'url', 'open', 'sql', 'issue-keys',
  'serve', 'sync', 'import-history', 'reindex', 'backup', 'restore', 'setup-browser', 'doctor',
  'hooks', 'hook',
  'classify',
];
const COMMANDS = [...PUBLISH, ...CAPTURE, ...BATCH, ...RECORDS, ...ADMIN, ...HOOK].sort(
  (a, b) => ORDER.indexOf(a.name) - ORDER.indexOf(b.name),
);

async function main(argv: string[]): Promise<void> {
  const [name, ...rest] = argv;
  if (!name || name === '-h' || name === '--help') {
    console.log(mainHelp(COMMANDS));
    return;
  }
  if (name === 'help') {
    const spec = COMMANDS.find((c) => c.name === rest[0]);
    console.log(spec ? commandHelp(spec) : mainHelp(COMMANDS));
    return;
  }
  const spec = COMMANDS.find((c) => c.name === name);
  if (!spec) {
    throw new CliError(`unknown command '${name}' (vitrine --help lists them)`, 2, null);
  }
  const input = parse(spec, rest);
  if (input === 'help') {
    console.log(commandHelp(spec));
    return;
  }
  await spec.run(input);
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  if (error instanceof CliError) {
    if (error.usage) process.stderr.write(`${error.usage}\n`);
    process.stderr.write(`vitrine: ${error.message}\n`);
    process.exitCode = error.code;
  } else {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`vitrine: ${message}\n`);
    if (process.env.VITRINE_DEBUG && error instanceof Error) {
      process.stderr.write(`${error.stack}\n`);
    }
    process.exitCode = 1;
  }
}
