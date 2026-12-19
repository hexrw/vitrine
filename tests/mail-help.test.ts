// vitrine mail's own help (src/cli/mail.ts mailHelp, src/cli/commands.ts): --help, -h, help and
// `vitrine help mail` print its commands, one line each, and examples, never the general help,
// with the `mailboxes` setting off and no server to ask.
import { afterAll, describe, expect, test } from 'bun:test';
import { rmSync } from 'node:fs';
import { MAIL, mailHelp } from '../src/cli/mail.ts';
import { makeCli } from './run-cli.ts';

const cli = makeCli('vitrine-mail-help-', 'sess-mail-help');

afterAll(() => rmSync(cli.home, { recursive: true, force: true }));

describe('vitrine mail --help', () => {
  test('lists every command once with its summary, and three examples', () => {
    const help = mailHelp();
    expect(help.startsWith('usage: vitrine mail <command> [options]')).toBe(true);
    for (const spec of MAIL) {
      const verb = spec.name.slice('mail '.length);
      expect(help).toMatch(new RegExp(`^  ${verb} +\\S`, 'm'));
    }
    const examples = help.split('examples:\n')[1]?.split('\n\n')[0]?.split('\n') ?? [];
    expect(examples).toHaveLength(3);
    for (const e of examples) expect(e.startsWith('  vitrine mail ')).toBe(true);
    expect(help).not.toContain('usage: vitrine <command>');
  });

  for (const args of [
    ['mail', '--help'],
    ['mail', '-h'],
    ['mail', 'help'],
    ['help', 'mail'],
  ]) {
    test(`vitrine ${args.join(' ')}: the mail help, with the setting off`, async () => {
      const run = await cli.run(args);
      expect(run.code).toBe(0);
      expect(run.out.trimEnd()).toBe(mailHelp());
    });
  }

  test('a command’s own help is unchanged', async () => {
    const run = await cli.run(['mail', 'code', '--help']);
    expect(run.code).toBe(0);
    expect(run.out).toContain('usage: vitrine mail code');
  });
});
