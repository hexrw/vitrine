// `vitrine section`, `--section` into a project section, and what the hooks tell a session of a
// project with sections, as child processes against a temporary store (docs/project-sections.md):
// reading and filling, the range refused with the count, --na, items put in a section, another
// project's section and another session's refused, the card, the end-of-work note, and nothing
// for a subagent or the helper.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Db, open } from '../src/core/db.ts';
import { addSection } from '../src/core/project-sections.ts';
import { projectForFolder } from '../src/core/projects.ts';
import * as store from '../src/core/store.ts';
import { makeCli } from './run-cli.ts';

setDefaultTimeout(30_000);

const ME = 'sect-me-1';
const cli = makeCli('vitrine-sections-cli-', ME);
process.env.VITRINE_HOME = cli.home;
process.env.CLAUDE_CONFIG_DIR = cli.claude;
const SHOP = join(cli.home, 'work', 'shop');
const BLOG = join(cli.home, 'work', 'blog');
const PLAN = 'Prepare how the change was checked: a video and the steps, and a summary.';

let db: Db;

beforeAll(() => {
  db = open();
  for (const dir of [SHOP, BLOG]) mkdirSync(join(dir, '.git'), { recursive: true });
  writeFileSync(
    join(SHOP, '.git', 'config'),
    '[remote "origin"]\n\turl = git@github.com:acme/shop.git\n',
  );
  writeFileSync(
    join(BLOG, '.git', 'config'),
    '[remote "origin"]\n\turl = git@github.com:acme/blog.git\n',
  );
  const shop = projectForFolder(db, SHOP).id;
  const blog = projectForFolder(db, BLOG).id;
  addSection(db, shop, {
    title: 'QA report',
    instructions: PLAN,
    expected: 'done',
    summaryRequired: true,
    summaryMin: 200,
    summaryMax: 500,
    itemRequired: true,
  });
  addSection(db, shop, {
    title: 'Release notes',
    instructions: 'Two lines for the release notes.',
    summaryRequired: true,
  });
  addSection(db, blog, { title: 'Proofread', instructions: 'Read it aloud once.' });
});

afterAll(() => {
  db.sqlite.close();
  rmSync(cli.home, { recursive: true, force: true });
});

const inShop = (args: string[], env: Record<string, string> = {}) =>
  cli.run(args, { cwd: SHOP, env });

/** Runs a hook with the input Claude Code would send. */
async function hook(
  event: string,
  input: Record<string, unknown>,
  env: Record<string, string> = {},
) {
  const r = await cli.run(['hook', event], {
    stdin: JSON.stringify(input),
    cwd: SHOP,
    env: { CLAUDE_CODE_SESSION_ID: '', ...env },
  });
  const context = r.out
    ? (JSON.parse(r.out) as { hookSpecificOutput: { additionalContext: string } })
        .hookSpecificOutput.additionalContext
    : null;
  return { ...r, context };
}

const start = (sid: string, cwd = SHOP, extra: Record<string, unknown> = {}) => ({
  session_id: sid,
  transcript_path: join(cli.claude, 'projects', '-x', `${sid}.jsonl`),
  cwd,
  hook_event_name: 'SessionStart',
  source: 'startup',
  ...extra,
});

describe('vitrine section', () => {
  test('lists the project’s sections and where the session stands; with a title, its instructions', async () => {
    const list = await inShop(['section']);
    expect(list.code).toBe(0);
    expect(list.out).toContain('QA report');
    expect(list.out).toContain(
      'expected once the work is reported done; needs a summary of 200 to 500 characters and at least one item (not yet)',
    );
    expect(list.out).toContain('Release notes');
    expect(list.out).not.toContain('Proofread');
    const one = await inShop(['section', 'qa REPORT']);
    expect(one.out).toContain(PLAN);
    expect(one.out).toContain('vitrine section "QA report" --summary "..."');
  });

  test('a summary outside the range is refused with the count; one inside is kept and the command names what is missing', async () => {
    const short = await inShop(['section', 'QA report', '--summary', 'x'.repeat(150)]);
    expect(short.code).toBe(1);
    expect(short.err).toContain(
      'section QA report: the summary has 150 characters; it takes 200 to 500 characters. Nothing saved.',
    );
    const kept = await inShop([
      'section',
      'QA report',
      '--summary',
      'y'.repeat(250),
      '--step',
      'Open the cart',
      '--step',
      'Remove the coupon',
    ]);
    expect(kept.code).toBe(0);
    expect(kept.out).toContain(
      'QA report: missing, summary of 250 characters, 2 steps; still missing an item',
    );
    expect(kept.out).toContain('vitrine record|shot|add ... --section "QA report"');
  });

  test('an item published with --section "<title>" goes in the section, in any case; then it is filled', async () => {
    const file = join(cli.home, 'query.txt');
    writeFileSync(file, 'SELECT total FROM carts WHERE id = 42;\n 35.70\n');
    const added = await inShop([
      'add',
      file,
      '-t',
      'Cart total after the fix',
      '-c',
      'The query and its result.',
      '--section',
      'qa report',
    ]);
    expect(added.code).toBe(0);
    const now = await inShop(['section', 'QA report']);
    expect(now.out).toContain('QA report: filled, summary of 250 characters, 1 item, 2 steps');
  });

  test('--na says it does not apply, with why', async () => {
    const r = await inShop(['section', 'Release notes', '--na', 'Only the build scripts changed']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('Release notes: n/a, does not apply: Only the build scripts changed');
    expect((await inShop(['section', 'Release notes', '--na', 'x', '--summary', 'y'])).code).toBe(
      2,
    );
  });

  test('the card lists them; one expected and still empty is named as still expected', async () => {
    const other = 'sect-card-1';
    const card = await cli.run(['card'], { cwd: SHOP, env: { CLAUDE_CODE_SESSION_ID: other } });
    expect(card.out).toContain('sections  QA report');
    expect(card.out).toContain('Release notes');
    // Told about them by vitrine card? No: by the session start or vitrine section.
    await cli.run(['section'], { cwd: SHOP, env: { CLAUDE_CODE_SESSION_ID: other } });
    const again = await cli.run(['card'], { cwd: SHOP, env: { CLAUDE_CODE_SESSION_ID: other } });
    expect(again.out).toMatch(/missing: .*section Release notes/);
    expect(again.out).not.toMatch(/missing: .*section QA report/);
  });

  test('another project’s section is not this session’s: a session of the blog cannot read or fill the shop’s', async () => {
    const env = { CLAUDE_CODE_SESSION_ID: 'sect-blog-1' };
    const r = await cli.run(['section', 'QA report', '--summary', 'z'.repeat(250)], {
      cwd: BLOG,
      env,
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain(
      'no section called QA report in this project (its sections: Proofread)',
    );
    const listed = await cli.run(['section'], { cwd: BLOG, env });
    expect(listed.out).not.toContain(PLAN);
    expect(listed.out).toContain('Proofread');
  });

  test('another session’s section cannot be filled or read from inside a session', async () => {
    store.ensureSession(db, 'sect-other-1', { cwd: SHOP });
    const fill = await inShop(['section', 'QA report', '--session', 'sect-other-1', '--na', 'x']);
    expect(fill.code).toBe(2);
    expect(fill.err).toContain(
      "a session reads and fills only its own project sections (not session sect-other-1's)",
    );
    const read = await inShop(['section', '--session', 'sect-other-1']);
    expect(read.code).toBe(2);
    const file = join(cli.home, 'note.txt');
    writeFileSync(file, 'x');
    const item = await inShop(['add', file, '--session', 'sect-other-1', '--section', 'QA report']);
    expect(item.code).toBe(2);
    expect(item.err).toContain(
      'that is a project section of session sect-other-1; a session fills only its own',
    );
    // A free heading in another session is still fine, as before.
    expect(
      (await inShop(['add', file, '--session', 'sect-other-1', '--section', 'Before'])).code,
    ).toBe(0);
    const id = store.sessionItems(db, 'sect-other-1')[0]?.id;
    const moved = await inShop([
      'edit',
      String(id),
      '--session',
      'sect-other-1',
      '--section',
      'QA report',
    ]);
    expect(moved.code).toBe(2);
    // The owner, outside any session, may.
    const owner = await cli.run(
      ['section', 'QA report', '--session', 'sect-other-1', '--na', 'Docs only'],
      {
        cwd: SHOP,
        env: { CLAUDE_CODE_SESSION_ID: '' },
      },
    );
    expect(owner.code).toBe(0);
  });

  test('vitrine --help and its own help say how', async () => {
    const help = await cli.run(['--help']);
    expect(help.out).toContain('section');
    expect(help.out).toContain("List, read or fill this session's project sections");
    const own = await cli.run(['section', '--help']);
    expect(own.out).toContain('--summary');
    expect(own.out).toContain('--na');
    expect(own.out).toContain('--section "<title>"');
  });
});

describe('what the hooks tell', () => {
  test('session start: the project’s sections with the owner’s instructions; after a compaction again', async () => {
    const r = await hook('session-start', start('sect-start-1'));
    expect(r.context).toContain("The instructions are the owner's, for this project.");
    expect(r.context).toContain(PLAN);
    expect(r.context).toContain('[Release notes] in every session; needs a summary.');
    expect(r.context).not.toContain('Proofread');
    const compacted = await hook(
      'session-start',
      start('sect-start-1', SHOP, { source: 'compact' }),
    );
    expect(compacted.context).toContain(PLAN);
    // Told, so the card expects what is expected always.
    const card = await cli.run(['card'], {
      cwd: SHOP,
      env: { CLAUDE_CODE_SESSION_ID: 'sect-start-1' },
    });
    expect(card.out).toMatch(/missing: .*section Release notes/);
  });

  test('a session of another project hears only its own; the helper and a subagent nothing', async () => {
    const blog = await hook('session-start', start('sect-start-2', BLOG));
    expect(blog.context).toContain('Read it aloud once.');
    expect(blog.context).not.toContain(PLAN);
    const helper = await hook('session-start', start('sect-start-3'), { VITRINE_HELPER: '1' });
    expect(helper.context).toBeNull();
    const agent = await hook('session-start', start('sect-start-4', SHOP, { agent_id: 'a1' }));
    expect(agent.context ?? '').not.toContain('QA report');
  });

  test('at the end of the work, once: the sections it still owes', async () => {
    const sid = 'sect-end-1';
    await hook('session-start', start(sid));
    const summary = await cli.run(['summary', 'Coupons can be removed.'], {
      cwd: SHOP,
      env: { CLAUDE_CODE_SESSION_ID: sid },
    });
    expect(summary.err).toContain(
      "this project's sections QA report, Release notes are still to fill on your page",
    );
    const again = await cli.run(['summary', 'Coupons can be removed again.'], {
      cwd: SHOP,
      env: { CLAUDE_CODE_SESSION_ID: sid },
    });
    expect(again.err).not.toContain('still to fill');
    // A pull request opened later says nothing more.
    const pr = await hook('post-tool', {
      session_id: sid,
      cwd: SHOP,
      hook_event_name: 'PostToolUse',
      tool_name: 'Bash',
      tool_input: { command: 'gh pr create --fill' },
      tool_response: { stdout: '' },
    });
    expect(pr.context ?? '').not.toContain('still to fill');
  });

  test('after a pull request is opened, a session that owes a section expected when done hears it once; a subagent does not', async () => {
    const sid = 'sect-end-2';
    await hook('session-start', start(sid));
    const pr = (agent?: string) =>
      hook('post-tool', {
        session_id: sid,
        cwd: SHOP,
        hook_event_name: 'PostToolUse',
        tool_name: 'Bash',
        tool_input: { command: 'gh pr create --fill' },
        tool_response: { stdout: '' },
        ...(agent ? { agent_id: agent } : {}),
      });
    expect((await pr('a1')).context ?? '').not.toContain('still to fill');
    expect((await pr()).context).toContain('QA report, Release notes are still to fill');
    expect((await pr()).context ?? '').not.toContain('still to fill');
  });
});
