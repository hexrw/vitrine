// How a check says it was confirmed, through the command and the hooks, as child processes:
// the new options of verify, criterion and mark, a check not verified, `vitrine verified`,
// the hints under "worth a look" in card and ls, and the reminders, each said once (after
// the summary, after a pull request is opened, at session start), and the owner's "Looks
// right" or "Not right" told to the session at its next prompt. The improvements' line rides the
// first end-of-work moment (src/hooks/improve.ts).
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { ICON_NOTE } from '../src/cli/hook.ts';
import { refOf } from '../src/core/card.ts';
import { type Db, open } from '../src/core/db.ts';
import { createRecord, listRecords, updateRecord } from '../src/core/records.ts';
import * as store from '../src/core/store.ts';
import { END_NOTE } from '../src/hooks/improve.ts';
import { BASE, makeCli } from './run-cli.ts';

/** The improvements' end-of-work line as `vitrine summary` writes it on stderr. */
const END_LINE = `vitrine: ${END_NOTE.replace(/^Vitrine: /, '')}\n`;

// Several child processes per test: more than the default 5 s on a slow machine.
setDefaultTimeout(30_000);

const SID = 'checks-cli';
const cli = makeCli('vitrine-checks-cli-', SID);
process.env.VITRINE_HOME = cli.home;
process.env.CLAUDE_CONFIG_DIR = cli.claude;
const REPO = resolve(import.meta.dir, '..');

let db: Db | null = null;
const store$ = () => {
  db ??= open();
  return db;
};
afterAll(() => {
  db?.sqlite.close();
  rmSync(cli.home, { recursive: true, force: true });
});

const run = (args: string[], sid = SID) => cli.run(args, { env: { CLAUDE_CODE_SESSION_ID: sid } });
const checks = (sid = SID) => listRecords(store$(), sid).filter((r) => r.kind === 'verification');

/** Runs a hook with the input Claude Code would send; its additionalContext or null. */
async function hook(event: string, sid: string, input: Record<string, unknown>) {
  const r = await cli.run(['hook', event], {
    stdin: JSON.stringify({ session_id: sid, cwd: REPO, ...input }),
    env: { CLAUDE_CODE_SESSION_ID: '' },
  });
  expect(r.code).toBe(0);
  return r.out
    ? (JSON.parse(r.out) as { hookSpecificOutput: { additionalContext: string } })
        .hookSpecificOutput.additionalContext
    : null;
}
const bash = (command: string) => ({
  hook_event_name: 'PostToolUse',
  tool_name: 'Bash',
  tool_input: { command },
  tool_response: { stdout: '', stderr: '' },
});

describe('verify says how', () => {
  test('a bugfix: the failing check, the fix checked the same way, and what was not checked', async () => {
    expect((await run(['type', 'bugfix'])).code).toBe(0);
    const c = await run([
      'criterion',
      'Removing a coupon updates the total',
      'The receipt shows it',
      '--done-when',
      'bun test tests/cart.test.ts passes',
    ]);
    expect(c.code).toBe(0);
    const failed = await run([
      'verify',
      'Cart test',
      '--how',
      'test',
      '--result',
      'failed',
      '--cmd',
      'bun test tests/cart.test.ts',
      '--notes',
      'expected 35.70, got 42.00',
    ]);
    expect(failed.out).toBe('recorded v1 verification "Cart test" failed\n');
    const passed = await run([
      'verify',
      'Cart test',
      '--how',
      'test',
      '--result',
      'passed',
      '--cmd',
      'bun test tests/cart.test.ts',
      '--meets',
      'c1',
      '--na',
      'no screen changed: the total is computed on the server',
    ]);
    expect(passed.code).toBe(0);
    const none = await run([
      'verify',
      'Receipt email shows the new total',
      '--not-verified',
      '--why',
      'no mail provider here',
      '--check-yourself',
      'After the deploy, buy with a test card: the receipt says 35.70',
    ]);
    expect(none.out).toBe(
      'recorded v3 verification "Receipt email shows the new total" not checked\n',
    );
    const [v1, v2, v3] = checks();
    const criteria = listRecords(store$(), SID).filter((r) => r.kind === 'criterion');
    expect(criteria[0]).toMatchObject({
      state: 'met',
      doneWhen: 'bun test tests/cart.test.ts passes',
    });
    expect(criteria[1]).toMatchObject({ doneWhen: null });
    expect(v1).toMatchObject({ label: 'ran', command: 'bun test tests/cart.test.ts' });
    expect(v2).toMatchObject({ meets: [criteria[0]?.id], na: expect.stringContaining('server') });
    expect(v3).toMatchObject({ state: 'blocked', label: 'not-checked', notVerified: true });

    const verified = await run(['verified']);
    expect(verified.out).toBe(
      [
        'Verified:',
        '- Ran `bun test tests/cart.test.ts`: Cart test (watched failing first)',
        'Not checked:',
        '- Receipt email shows the new total: no mail provider here',
        '- no screen changed: the total is computed on the server',
        'Check it yourself:',
        '- After the deploy, buy with a test card: the receipt says 35.70',
        `view: ${BASE}/s/${SID}`,
        '',
      ].join('\n'),
    );
  });

  test('one check can meet several criteria: --meets c1,c2', async () => {
    const sid = 'checks-cli-meets';
    await run(['criterion', 'The total drops', 'The receipt shows it', 'The badge updates'], sid);
    const args = ['verify', 'Cart test', '--how', 'test', '--result', 'passed'];
    const r = await run([...args, '--meets', 'c1, c2', '--meets', 'c2'], sid);
    expect(r.out).toBe(
      'recorded v1 verification "Cart test" passed\n' +
        'marked c1 criterion "The total drops" met\n' +
        'marked c2 criterion "The receipt shows it" met\n',
    );
    const criteria = listRecords(store$(), sid).filter((x) => x.kind === 'criterion');
    expect(criteria.map((c) => c.state)).toEqual(['met', 'met', 'open']);
    expect(checks(sid)[0]).toMatchObject({ meets: criteria.slice(0, 2).map((c) => c.id) });
    expect((await run([...args, '--meets', 'c3,v1'], sid)).err).toContain(
      'v1 is a verification, not a criterion',
    );
  });

  test('--red says how it was seen failing: stored, on the card, in verified', async () => {
    const sid = 'checks-cli-red';
    const args = ['verify', 'Coupon test', '--how', 'test', '--result', 'passed'];
    expect((await run([...args, '--red', 'expected 35.70, got 42.00'], sid)).code).toBe(0);
    expect(checks(sid)[0]).toMatchObject({ red: 'expected 35.70, got 42.00' });
    expect((await run(['card'], sid)).out).toContain(
      'Coupon test  (test; watched failing first: expected 35.70, got 42.00)',
    );
    await run(['mark', 'v1', '--red', 'got 42.00'], sid);
    expect((await run(['verified'], sid)).out).toBe(
      'Verified:\n- Ran: Coupon test (watched failing first: got 42.00)\n' +
        `view: ${BASE}/s/${sid}\n`,
    );
    const none = ['verify', 'x', '--not-verified', '--why', 'no', '--red', 'got 42.00'];
    expect((await run(none, sid)).err).toContain('--red goes with a check that ran');
  });

  test('wrong combinations say what to fix', async () => {
    const err = async (args: string[]) => (await run(args)).err;
    expect(await err(['verify', 'x', '--not-verified'])).toContain(
      '--not-verified needs --why "why it was not checked"',
    );
    expect(
      await err(['verify', 'x', '--not-verified', '--why', 'no', '--result', 'passed']),
    ).toContain('--not-verified has no --result');
    expect(
      await err(['verify', 'x', '--how', 'test', '--result', 'passed', '--why', 'no']),
    ).toContain('--why goes with --not-verified');
    expect(await err(['verify', 'x', '--result', 'passed'])).toContain(
      'say how it was checked with --how',
    );
    expect(await err(['verify', 'x', '--how', 'test'])).toContain('give its --result');
    expect(await err(['criterion', 'one', '--done-when', 'a', '--done-when', 'b'])).toContain(
      'one --done-when per criterion at most',
    );
    expect(await err(['mark', 'c1', '--step', 'x'])).toContain(
      '--step does not apply to a criterion',
    );
  });

  test('mark fills the fields in later, as a new version', async () => {
    const r = await run([
      'mark',
      'v2',
      '--step',
      'Open the cart with SAVE15',
      '--step',
      'Remove SAVE15',
      '--expect',
      'The total drops to 35.70',
      '--at',
      'http://localhost:3000/cart/42',
      '--check-yourself',
      'Open /cart/42 and remove SAVE15',
    ]);
    expect(r.code).toBe(0);
    expect(checks()[1]).toMatchObject({
      steps: ['Open the cart with SAVE15', 'Remove SAVE15'],
      expect: 'The total drops to 35.70',
      at: 'http://localhost:3000/cart/42',
      checkYourself: 'Open /cart/42 and remove SAVE15',
    });
    expect((await run(['mark', 'c2', '--na', 'the receipt reuses the cart total'])).code).toBe(0);
  });
});

describe('hints and reminders', () => {
  const SID2 = 'checks-cli-ui';

  test('card and ls list what is worth a look before the view line, three at most', async () => {
    await run(['type', 'feature'], SID2);
    await run(['criterion', 'Shown on the cart', 'Shown on checkout'], SID2);
    await run(['mark', 'c1', 'met'], SID2);
    await run(['verify', 'Cart in Chrome', '--how', 'browser', '--result', 'passed'], SID2);
    const card = (await run(['card'], SID2)).out.trimEnd().split('\n');
    const at = card.indexOf('worth a look (suggestions; skip what does not apply, --na says why):');
    expect(at).toBeGreaterThan(0);
    expect(card.slice(at + 1, -2)).toEqual([
      '  a visible change, with no capture, steps to reproduce or check-it-yourself line yet ' +
        '(vitrine mark v1 --step ... --check-yourself ... -e ID, or --na "why not")',
      '  c1 met with no check behind it (vitrine verify ... --meets c1, or vitrine mark c1 --na "why")',
    ]);
    expect(card.at(-2)).toBe(`view: ${BASE}/s/${SID2}`);
    const ls = (await run(['ls'], SID2)).out.trimEnd().split('\n');
    expect(ls.slice(-5, -2)).toEqual(card.slice(at, -2));
    expect(ls.at(-1)).toStartWith('missing: ');
  });

  test('the summary reminds once, on stderr', async () => {
    const first = await run(['summary', 'The cart shows the new total.'], SID2);
    expect(first.out).toBe(`summary saved\nview: ${BASE}/s/${SID2}\n`);
    expect(first.err).toBe(
      'vitrine: worth a look before reporting: a visible change, with no capture, steps to ' +
        'reproduce or check-it-yourself line yet; c1 met with no check behind it (vitrine card). ' +
        'End the reply with what vitrine verified prints.\n' +
        END_LINE,
    );
    expect((await run(['summary', 'The cart shows the new total, again.'], SID2)).err).toBe('');
  });

  test('a pull request opened: one word on how the work was confirmed', async () => {
    const sid = 'checks-cli-pr';
    store.ensureSession(store$(), sid);
    expect(await hook('post-tool', sid, bash('git push -u origin fix'))).toBeNull();
    const said = await hook('post-tool', sid, bash('gh pr create --fill --base main'));
    expect(said).toBe(
      'Vitrine: a pull request is open. Record how you confirmed the work (vitrine verify, with ' +
        '--cmd, or --step and --check-yourself for what a person sees; --not-verified --why for ' +
        'what you did not check), then end the reply with what vitrine verified prints.\n' +
        END_NOTE,
    );
    expect(await hook('post-tool', sid, bash('gh pr create --fill'))).toBeNull();
    // A session with hints hears them instead, within the budget.
    const ui = await hook('post-tool', SID2, bash('gh pr ready 12'));
    expect(ui).toStartWith(
      'Vitrine, a pull request is open; worth a look: a visible change, with no capture',
    );
    expect(ui?.length).toBeLessThanOrEqual(300);
    // A session with checks and nothing to suggest hears only the improvements' line, once.
    expect(await hook('post-tool', SID, bash('gh pr create'))).toBe(END_NOTE);
  });

  test('session start says the hints once, after the card', async () => {
    const said = await hook('session-start', SID2, {
      hook_event_name: 'SessionStart',
      source: 'resume',
    });
    const lines = said?.split('\n') ?? [];
    expect(lines[0]).toStartWith('Vitrine card: feature, set by this session.');
    expect(lines[1]).toStartWith('Vitrine, worth a look: a visible change');
    expect(lines[1]?.length).toBeLessThanOrEqual(300);
    const again = await hook('session-start', SID2, {
      hook_event_name: 'SessionStart',
      source: 'compact',
    });
    expect(again?.split('\n')).toHaveLength(1);
  });

  test("the owner's word on the checks reaches the session once, at its next prompt", async () => {
    const v1 = checks(SID2)[0];
    createRecord(
      store$(),
      SID2,
      {
        kind: 'human',
        text: 'Not right: the badge overlaps the total on a phone',
        category: 'rejected',
        asked: false,
        relatesTo: v1?.id,
      },
      'owner',
    );
    // What the session recorded the owner said is not told back to it.
    createRecord(
      store$(),
      SID2,
      { kind: 'human', text: 'Approved the plan', category: 'approved', asked: true },
      'agent',
    );
    const prompt = () =>
      hook('prompt', SID2, { hook_event_name: 'UserPromptSubmit', prompt: 'go on with it please' });
    expect(await prompt()).toBe(
      'Vitrine, from the owner, on your checks: "Not right: the badge overlaps the total on a ' +
        'phone". Act on it; do not ask them to check again unless something changed.',
    );
    expect(await prompt()).toBeNull();
    createRecord(
      store$(),
      SID2,
      { kind: 'human', text: 'Looks right', category: 'checked', asked: true },
      'owner',
    );
    // The third real prompt of a session with no icon also carries the icon's word.
    expect(await prompt()).toBe(
      'Vitrine, from the owner, on your checks: "Looks right". Act on it; do not ask them to ' +
        `check again unless something changed.\n${ICON_NOTE}`,
    );
    expect(await prompt()).toBeNull();
  });

  test('the owner’s answer to a report of their check: heard once, and not changed from inside', async () => {
    const report = (text: string) =>
      createRecord(
        store$(),
        SID2,
        { kind: 'human', text, category: 'checked', asked: true },
        'agent',
      )!;
    const prompt = () =>
      hook('prompt', SID2, {
        hook_event_name: 'UserPromptSubmit',
        prompt: 'and the next one please',
      });
    const yes = report('Saw 35.70 on their phone');
    const no = report('Saw every total');
    expect(await prompt()).toBeNull();
    updateRecord(store$(), yes.id, { ownerWord: 'confirmed' }, 'owner');
    updateRecord(store$(), no.id, { ownerWord: 'disputed' }, 'owner');
    expect(await prompt()).toBe(
      `Vitrine, from the owner: this is not what they said, so it is taken back: ${refOf(no)} ` +
        '"Saw every total". Do not count it as their check; record only their own words.\n' +
        `Vitrine, from the owner: they confirmed your report of their check: ${refOf(yes)} ` +
        '"Saw 35.70 on their phone". Do not ask them to check it again.',
    );
    expect(await prompt()).toBeNull();
    const back = await run(['mark', refOf(no), 'done'], SID2);
    expect(back.err).toContain('the owner answered this report');
    expect((await run(['card'], SID2)).out).toContain('confirmed by the owner');
  });

  test('nothing for a session that started before checks said how', async () => {
    const sid = 'checks-cli-old';
    store.ensureSession(store$(), sid);
    store$().sqlite.query('UPDATE sessions SET started_at = 1 WHERE id = ?').run(sid);
    await run(['type', 'feature'], sid);
    await run(['criterion', 'Shown'], sid);
    await run(['mark', 'c1', 'met'], sid);
    expect((await run(['card'], sid)).out).not.toContain('worth a look');
    expect((await run(['summary', 'Done.'], sid)).err).toBe(END_LINE);
    expect(await hook('post-tool', sid, bash('gh pr create'))).toBeNull();
  });
});

describe('help', () => {
  test('verify and verified explain themselves, with examples', async () => {
    const verify = (await run(['verify', '--help'])).out.replace(/\s+/g, ' ');
    expect(verify).toContain('one of: test, command, browser, screen, code, other');
    expect(verify).toContain('--check-yourself HOW');
    expect(verify).toContain('--not-verified');
    expect((await run(['verified', '--help'])).out).toStartWith('usage: vitrine verified');
    expect((await run(['--help'])).out).toContain('verified');
  });
});
