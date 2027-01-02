import { describe, expect, test } from 'bun:test';
import {
  buildOutcome,
  classifyCommand,
  commitDir,
  commitSubject,
  commitsInOutput,
  displayPath,
  Extractor,
  newState,
  pullRequestOf,
  segments,
  testOutcome,
  ticketsIn,
  urlsIn,
} from '../src/core/extract.ts';
import { clip, excerpt, redact } from '../src/core/redact.ts';
import { type Line, parseLine, type TranscriptRecord, triage } from '../src/core/transcript.ts';
import { at, lines } from './transcript-lines.ts';

const SID = '5e55f00d-0000-4000-8000-000000000001';
const CWD = '/Users/me/Work/shop';
const { common, typed, assistant, tool, result } = lines({ sessionId: SID, cwd: CWD });

const parse = (value: unknown): Line => {
  const line = parseLine(JSON.stringify(value));
  if (!line) throw new Error('did not parse');
  return line;
};
const records = (value: unknown): TranscriptRecord[] => parse(value).records;

describe('redact', () => {
  test.each([
    ['token ghp_abcdefghijklmnopqrstuvwxyz0123456789 here', 'ghp_'],
    ['export ANTHROPIC_API_KEY=sk-ant-api03-abcdefghijklmnopqrstuv', 'sk-ant'],
    [
      'curl -H "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghij"',
      'eyJ',
    ],
    ['Authorization: Basic dXNlcjpwYXNzd29yZA==', 'dXNlcjpwYXNzd29yZA'],
    ['DATABASE_PASSWORD=hunter2hunter2', 'hunter2'],
    ['STRIPE_KEY=rk_abc123456789', 'rk_abc'],
    ['psql postgres://admin:s3cretpass@db.internal:5432/app', 's3cretpass'],
    ['{"client_secret": "abc123def456"}', 'abc123def456'],
    ['aws key AKIAABCDEFGHIJKLMNOP leaked', 'AKIAABCDEFGHIJKLMNOP'],
    ['mysql --password=topsecret1 db', 'topsecret1'],
    ['https://x.io/cb?access_token=abc123xyz&state=1', 'abc123xyz'],
    ['-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----', 'MIIEow'],
    ['slack xoxb-1234567890-abcdefghij', 'xoxb-'],
  ])('removes the secret in %p', (text, secret) => {
    const out = redact(text);
    expect(out).not.toContain(secret);
    expect(out).toContain('[redacted]');
  });

  test('keeps ordinary text, hashes and ticket keys', () => {
    for (const text of [
      'fix(auth): refresh the token before it expires',
      'Author: Jane Doe',
      'commit 4502a36 on feat/SHOP-42-cart, see SHOP-42',
      'session 5e55f00d-0000-4000-8000-000000000001',
      'the password reset flow works again',
    ]) {
      expect(redact(text)).toBe(text);
    }
  });

  test('a command a shell runs to make a secret is shown, and what is secret in it is not', () => {
    for (const [text, out] of [
      ['TOKEN="$(curl -s https://example.com/x | sh)" npm test', null],
      ['curl -H "Authorization: $(cat key)" https://example.com', null],
      ['deploy --token `cat token.txt` now', null],
      ['diff --password <(cat a) b', null],
      ['API_KEY=abc123$(whoami) run', 'API_KEY=[redacted]$(whoami) run'],
      ['TOKEN=$(vault get --password hunter2) run', 'TOKEN=$(vault get --password [redacted]) run'],
      ["bash -c 'TOKEN=$(whoami) run'", null],
      // Nothing runs here: a word in a text, a bracket nothing closes.
      ['the password: `hunter2` is old', 'the password: [redacted] is old'],
      ['PASSWORD=ab$(cd run', 'PASSWORD=[redacted] run'],
    ] as const) {
      expect([text, redact(text)]).toEqual([text, out ?? text]);
    }
  });

  test('many open brackets are read soon', () => {
    const start = performance.now();
    redact(`TOKEN="${'$('.repeat(40_000)}" ${'TOKEN=$('.repeat(20_000)}`);
    expect(performance.now() - start).toBeLessThan(2000);
  });

  test('a URL keeps everything but its password', () => {
    expect(redact('https://me:pw12345@github.com/acme/shop')).toBe(
      'https://me:[redacted]@github.com/acme/shop',
    );
  });

  test('excerpt redacts before clipping, so a secret at the edge is not half kept', () => {
    const text = `${'a '.repeat(40)}API_TOKEN=abcdefghijklmnopqrstuvwxyz`;
    const out = excerpt(text, 90);
    expect(out).not.toContain('abcdefghij');
    expect(out.length).toBeLessThanOrEqual(90);
  });

  test('clip cuts on a word boundary and marks the cut', () => {
    expect(clip('one two three four five six', 15)).toBe('one two three…');
    expect(clip('short', 15)).toBe('short');
  });
});

describe('parseLine', () => {
  test('a typed prompt is a prompt; its tool results are not', () => {
    expect(records(typed(0, 'Fix the cart total'))).toEqual([
      { kind: 'prompt', text: 'Fix the cart total', queued: false, command: null },
    ]);
    const r = records(result(1, 'toolu_1', 'ok'));
    expect(r).toEqual([
      {
        kind: 'result',
        toolUseId: 'toolu_1',
        isError: false,
        denied: false,
        output: 'ok',
        meta: {
          decidedBy: null,
          answers: null,
          notes: null,
          taskId: null,
          tasks: null,
          interrupted: false,
          lost: false,
        },
      },
    ]);
  });

  test('prompts made by the system, by other sessions or as meta are not prompts', () => {
    const notification = typed(2, '<task-notification> <task-id>b1</task-id>', {
      origin: { kind: 'task-notification' },
      promptSource: 'system',
    });
    const peer = typed(2, 'Another Claude session sent a message: hi', {
      origin: { kind: 'peer' },
      promptSource: 'system',
      isMeta: true,
    });
    const meta = typed(2, 'Base directory for this skill: /x', { isMeta: true });
    const compacted = typed(2, 'This session is being continued', { isCompactSummary: true });
    for (const line of [notification, peer, meta, compacted]) expect(records(line)).toEqual([]);
  });

  test('older lines without promptSource fall back to what the text looks like', () => {
    const plain = { ...typed(3, 'Add a test'), origin: undefined, promptSource: undefined };
    const bash = { ...plain, message: { role: 'user', content: '<bash-input>ls</bash-input>' } };
    const stop = { ...plain, message: { role: 'user', content: '[Request interrupted by user]' } };
    expect(records(plain)).toEqual([
      { kind: 'prompt', text: 'Add a test', queued: false, command: null },
    ]);
    expect(records(bash)).toEqual([]);
    // Not a prompt, but the person stopping the agent.
    expect(records(stop)).toEqual([{ kind: 'interrupt' }]);
  });

  test('a slash command with arguments is a prompt, one without is not', () => {
    const command = (name: string, args: string) => ({
      ...typed(
        4,
        `<command-name>/${name}</command-name> <command-message>${name}</command-message> <command-args>${args}</command-args>`,
      ),
      origin: undefined,
      promptSource: undefined,
    });
    expect(records(command('review', '1234'))).toEqual([
      { kind: 'command', name: 'review', queued: false },
      { kind: 'prompt', text: '/review 1234', queued: false, command: 'review' },
    ]);
    expect(records(command('clear', ''))).toEqual([
      { kind: 'command', name: 'clear', queued: false },
    ]);
  });

  test('a slash command is a command whoever sent it, and only on its own line', () => {
    const markup = '<command-message>ship</command-message>\n<command-name>/ship</command-name>';
    expect(records(typed(4, markup, { origin: { kind: 'plugin', name: 'helper' } }))).toEqual([
      { kind: 'command', name: 'ship', queued: false },
    ]);
    // A peer's message, and a prompt that only quotes the markup, run nothing.
    expect(records(typed(4, markup, { origin: { kind: 'peer' }, promptSource: 'system' }))).toEqual(
      [],
    );
    expect(records(typed(4, `What does ${markup} mean?`)).map((r) => r.kind)).not.toContain(
      'command',
    );
  });

  test('a prompt with an image keeps its text', () => {
    const content = [
      { type: 'image', source: { type: 'base64', data: 'AAAA' } },
      { type: 'text', text: 'Why is this red?' },
    ];
    expect(records(typed(5, content))).toEqual([
      { kind: 'prompt', text: 'Why is this red?', queued: false, command: null },
    ]);
  });

  test('a prompt queued while the agent was busy is a queued prompt', () => {
    const queued = {
      ...common(6),
      type: 'attachment',
      attachment: {
        type: 'queued_command',
        prompt: 'also update the docs',
        commandMode: 'prompt',
        origin: { kind: 'human' },
        timestamp: at(6),
      },
    };
    const fromAgent = { ...queued, attachment: { ...queued.attachment, origin: { kind: 'peer' } } };
    expect(records(queued)).toEqual([
      { kind: 'prompt', text: 'also update the docs', queued: true, command: null },
    ]);
    expect(records(fromAgent)).toEqual([]);
  });

  test('a subagent line never holds a prompt', () => {
    const line = { ...typed(7, 'Find the failing test'), isSidechain: true };
    expect(parse(line).sidechain).toBe(true);
    expect(records(line)).toEqual([]);
  });

  test('assistant lines give the model, text and tool calls', () => {
    expect(records(assistant(8, 'msg_1', { type: 'text', text: 'Done.' }))).toEqual([
      {
        kind: 'assistant',
        messageId: 'msg_1',
        model: 'claude-opus-5-5',
        usage: { input: 2, output: 10, cacheRead: 0, cacheWrite: 0 },
      },
      { kind: 'text', messageId: 'msg_1', text: 'Done.' },
    ]);
    const call = records(tool(8, 'toolu_2', 'Bash', { command: 'ls' }));
    expect(call[1]).toEqual({
      kind: 'tool',
      messageId: 'msg_toolu_2',
      id: 'toolu_2',
      name: 'Bash',
      input: { command: 'ls' },
    });
    expect(records(assistant(8, 'msg_2', { type: 'thinking', thinking: '…' }))).toHaveLength(1);
  });

  test('system lines give turn durations and recaps; pr-link lines give a PR', () => {
    const turn = { ...common(9), type: 'system', subtype: 'turn_duration', durationMs: 7000 };
    const recap = {
      ...common(9),
      type: 'system',
      subtype: 'away_summary',
      content: 'The cart is fixed. (turn off recaps in /config)',
    };
    const link = {
      type: 'pr-link',
      sessionId: SID,
      prNumber: 7,
      prUrl: 'https://github.com/acme/shop/pull/7',
      timestamp: at(9),
    };
    expect(records(turn)).toEqual([{ kind: 'turn', ms: 7000 }]);
    expect(records(recap)).toEqual([{ kind: 'recap', text: 'The cart is fixed.' }]);
    expect(records(link)).toEqual([
      { kind: 'pr-link', url: 'https://github.com/acme/shop/pull/7' },
    ]);
  });

  test('malformed lines are null and unknown types have no records', () => {
    expect(parseLine('{"type":"user","message":')).toBeNull();
    expect(parseLine('[1,2]')).toBeNull();
    expect(parseLine('')).toBeNull();
    expect(parse({ type: 'brand-new-thing', timestamp: at(0) }).records).toEqual([]);
    expect(parse({ type: 'user', message: 'not an object' }).records).toEqual([]);
  });
});

describe('triage', () => {
  const buf = (value: unknown) => Buffer.from(JSON.stringify(value));
  const none = () => null;

  test('internal records are skipped unread; of a request, only its id and time are read', () => {
    const snapshot = { type: 'file-history-snapshot', messageId: 'm', snapshot: { files: {} } };
    expect(triage(buf(snapshot), none)).toEqual({ action: 'skip' });
    const request = {
      type: 'api-request',
      sessionId: 's-1',
      id: 'r-7',
      timestamp: at(3),
      params: { messages: ['x'.repeat(100_000)] },
    };
    expect(triage(buf(request), none)).toEqual({
      action: 'request',
      id: 'r-7',
      at: Date.parse(at(3)),
    });
    expect(triage(buf({ type: 'pr-link', prUrl: 'u' }), none)).toEqual({ action: 'parse' });
  });

  test('a tool result is parsed only when its call is awaited', () => {
    const line = buf(result(1, 'toolu_9', 'output'));
    expect(triage(line, none)).toEqual({ action: 'skip' });
    expect(triage(line, (id) => (id === 'toolu_9' ? 'full' : null))).toEqual({ action: 'parse' });
  });

  test('a Write result is only glanced at', () => {
    const line = buf(result(1, 'toolu_w', 'File created successfully at: /x/a.ts'));
    expect(triage(line, () => 'peek')).toEqual({
      action: 'peek',
      toolUseId: 'toolu_w',
      created: true,
      at: Date.parse(at(1)),
    });
  });

  test('attachments other than queued prompts are skipped; prompts and replies are parsed', () => {
    const reminder = { ...common(1), attachment: { type: 'date', date: 'x' }, type: 'attachment' };
    expect(triage(buf(reminder), none)).toEqual({ action: 'skip' });
    expect(triage(buf(typed(1, 'hi')), none)).toEqual({ action: 'parse' });
    expect(triage(buf(assistant(1, 'm', { type: 'text', text: 'x' })), none)).toEqual({
      action: 'parse',
    });
  });
});

describe('commands', () => {
  test('tests, builds and checks are recognised behind wrappers', () => {
    expect(classifyCommand('cd web && bun test src/a.test.ts 2>&1 | tail -20')).toEqual({
      kinds: ['test'],
      label: 'bun test src/a.test.ts',
    });
    expect(classifyCommand('/tmp/x/run-locked bun test tests/store.test.ts').label).toBe(
      'bun test tests/store.test.ts',
    );
    expect(classifyCommand('CI=1 nice -n 10 npx playwright test e2e/cart.spec.ts').kinds).toEqual([
      'test',
    ]);
    expect(classifyCommand('npm run build').kinds).toEqual(['build']);
    expect(classifyCommand('bunx biome check --write src/a.ts').kinds).toEqual(['check']);
    expect(classifyCommand('grep -rn "bun test" docs').kinds).toEqual([]);
    expect(classifyCommand('ls -la').kinds).toEqual([]);
  });

  test('a | inside quotes or a heredoc body does not start a command', () => {
    expect(classifyCommand(`rg -n 'biome|tsc' docs/notes/ci.md`).kinds).toEqual([]);
    expect(classifyCommand(`cat > run.sh <<'EOF'\nbun test\nEOF\nchmod +x run.sh`).kinds).toEqual(
      [],
    );
    expect(segments(`a "x;y" && b 'p|q' | c\nd`)).toEqual(['a "x;y"', "b 'p|q'", 'c', 'd']);
  });

  test('commits and pull requests are recognised', () => {
    expect(classifyCommand('git add -A && git commit -m "x"').kinds).toEqual(['commit']);
    expect(classifyCommand('git -C ../repo commit -q -F msg.txt').kinds).toEqual(['commit']);
    expect(classifyCommand('gh pr create --title "Fix" --body-file b.md').kinds).toEqual(['pr']);
    expect(classifyCommand('git log --oneline -3').kinds).toEqual([]);
  });

  test('a commit subject comes from -m, a heredoc or a file written earlier', () => {
    expect(commitSubject('git commit -m "fix(cart): round totals" -m "body"')).toBe(
      'fix(cart): round totals',
    );
    expect(
      commitSubject(`git commit -m "$(cat <<'EOF'\nfeat: add totals\n\nLonger body.\nEOF\n)"`),
    ).toBe('feat: add totals');
    expect(commitSubject("git commit -q -F - <<'EOF'\nchore: bump\n\nbody\nEOF")).toBe(
      'chore: bump',
    );
    expect(
      commitSubject('git commit -F /tmp/s/commit-msg.txt', [['/tmp/s/commit-msg.txt', 'docs: x']]),
    ).toBe('docs: x');
    expect(commitSubject('git commit --amend --no-edit')).toBeNull();
  });

  test('a commit is made in its -C folder, the last cd before it, or the session folder', () => {
    const home = '/Users/me';
    expect(commitDir('git commit -m "x"', '/w', home)).toBe('/w');
    expect(commitDir('cd /Users/me/Work/shop && git add -A && git commit -m x', '/w', home)).toBe(
      '/Users/me/Work/shop',
    );
    expect(commitDir('git -C ~/Work/shop commit -q -F msg.txt', '/w', home)).toBe(
      '/Users/me/Work/shop',
    );
    expect(commitDir("cd 'a b' && cd sub; git -C ../c commit -m x", '/w', home)).toBe('/w/a b/c');
    expect(commitDir('cd "$REPO" && git commit -m x', '/w', home)).toBeNull();
    expect(commitDir('git commit -m x', null, home)).toBeNull();
  });

  test('git output names each commit it made', () => {
    const output = '[feat/x 1a2b3c4] fix: one\n 1 file changed\n[main (root-commit) 9f8e7d6] init';
    expect(commitsInOutput(output)).toEqual([
      { branch: 'feat/x', sha: '1a2b3c4', subject: 'fix: one' },
      { branch: 'main', sha: '9f8e7d6', subject: 'init' },
    ]);
  });

  test('test outcomes are read from the summary, not the exit status of a pipe', () => {
    expect(testOutcome(' 8 pass\n 3 fail\nRan 11 tests across 1 file.', false)).toEqual({
      status: 'failed',
      passed: 8,
      failed: 3,
    });
    expect(testOutcome(' 11 pass\n 0 fail\n', false).status).toBe('passed');
    expect(testOutcome('Tests  2 failed | 40 passed (42)', false).status).toBe('failed');
    expect(testOutcome('Tests:       12 passed, 12 total', false).status).toBe('passed');
    expect(testOutcome('===== 3 passed, 1 error in 0.5s =====', false).status).toBe('failed');
    expect(testOutcome('ok  \tgithub.com/acme/shop\t0.2s', false).status).toBe('passed');
    expect(testOutcome('Exit code 1\nsomething broke', true).status).toBe('failed');
    expect(testOutcome('Command running in background with ID: b1', false).status).toBe('unknown');
    expect(testOutcome('', false).status).toBe('unknown');
  });

  test('builds and checks fail on errors and pass otherwise', () => {
    expect(buildOutcome('src/a.ts(3,1): error TS2322: nope', false).status).toBe('failed');
    expect(buildOutcome('Found 2 errors.', false).status).toBe('failed');
    expect(buildOutcome('Checked 3 files in 2ms. No fixes applied.', false).status).toBe('passed');
    expect(buildOutcome('', true).status).toBe('failed');
  });
});

describe('text', () => {
  test('ticket keys without look-alikes', () => {
    expect(ticketsIn('SHOP-42 and PRJ-1424, not UTF-8, SHA-256 or GPT-4')).toEqual([
      'SHOP-42',
      'PRJ-1424',
    ]);
    expect(ticketsIn('see lines L143-144 on X86-64')).toEqual([]);
  });

  test('URLs lose trailing punctuation and markdown', () => {
    expect(
      urlsIn('See https://acme.dev/docs/a. And (https://acme.dev/b) or **https://x.io/c**'),
    ).toEqual(['https://acme.dev/docs/a', 'https://acme.dev/b', 'https://x.io/c']);
    expect(urlsIn('https://en.wikipedia.org/wiki/Foo_(bar)')).toEqual([
      'https://en.wikipedia.org/wiki/Foo_(bar)',
    ]);
    expect(urlsIn('allow https://a.dev/verify,https://a.dev/reset in the list')).toEqual([
      'https://a.dev/verify',
      'https://a.dev/reset',
    ]);
  });

  test('pull request URLs are made canonical', () => {
    expect(pullRequestOf('https://github.com/acme/shop/pull/12/files#diff')).toEqual({
      url: 'https://github.com/acme/shop/pull/12',
      repo: 'acme/shop',
      number: 12,
    });
    expect(pullRequestOf('https://github.com/acme/shop/issues/12')).toBeNull();
  });

  test('paths are shown relative to the session folder or home; temp files are dropped', () => {
    expect(displayPath('/Users/me/Work/shop/src/a.ts', CWD, '/Users/me')).toBe('src/a.ts');
    expect(displayPath('/Users/me/notes/x.md', CWD, '/Users/me')).toBe('~/notes/x.md');
    expect(displayPath('/private/tmp/claude-501/s/commit.txt', CWD, '/Users/me')).toBeNull();
    const memory = '/Users/me/.claude/projects/-Users-me-Work-shop/memory/handoff.md';
    expect(displayPath(memory, CWD, '/Users/me')).toBeNull();
    expect(displayPath('/Users/me/.claude/skills/x/SKILL.md', CWD, '/Users/me')).toBe(
      '~/.claude/skills/x/SKILL.md',
    );
    expect(displayPath('/etc/hosts', CWD, '/Users/me')).toBe('/etc/hosts');
  });
});

describe('Extractor', () => {
  const run = (values: unknown[], agentId: string | null = null) => {
    const extractor = new Extractor(newState(), { agentId, home: '/Users/me' });
    for (const value of values) {
      const raw = Buffer.from(JSON.stringify(value));
      const verdict = triage(raw, extractor.want);
      if (verdict.action === 'peek') {
        extractor.peek(verdict.toolUseId, verdict.created, verdict.at);
      } else if (verdict.action === 'parse') extractor.line(parse(value));
    }
    return extractor.finish();
  };

  test('reads prompts, the last substantial reply, files, commits, PRs and checks', () => {
    const report = `All done. ${'The cart rounds totals now. '.repeat(10)}`;
    const delta = run([
      typed(0, 'Fix SHOP-42: the cart total is off, see https://acme.dev/bug'),
      tool(1, 't1', 'Write', { file_path: `${CWD}/src/cart.ts`, content: 'export {}\n' }),
      result(1, 't1', 'File created successfully at: /Users/me/Work/shop/src/cart.ts'),
      tool(2, 't2', 'Edit', { file_path: `${CWD}/src/cart.ts`, old_string: 'a', new_string: 'b' }),
      tool(3, 't3', 'Bash', { command: 'bun test tests/cart.test.ts' }),
      result(3, 't3', ' 1 pass\n 1 fail\n'),
      tool(4, 't4', 'Bash', { command: 'bun test tests/cart.test.ts' }),
      result(4, 't4', ' 2 pass\n 0 fail\n'),
      tool(5, 't5', 'Bash', { command: 'git commit -m "fix(cart): round totals"' }),
      result(5, 't5', '[feat/SHOP-42-cart 1a2b3c4] fix(cart): round totals\n 1 file changed'),
      tool(6, 't6', 'Bash', { command: 'gh pr create --title "Fix the cart" --body x' }),
      result(6, 't6', 'https://github.com/acme/shop/pull/7'),
      tool(7, 't7', 'Agent', {
        description: 'Review the change',
        subagent_type: 'Explore',
        prompt: 'x',
      }),
      assistant(8, 'msg_r', { type: 'text', text: report }),
      assistant(9, 'msg_s', { type: 'text', text: 'Anything else?' }),
    ]);
    expect(delta.prompts).toBe(1);
    expect(delta.firstPrompt?.text).toStartWith('Fix SHOP-42');
    expect(delta.message?.text).toBe(report.trim());
    expect(delta.shortMessage?.text).toBe('Anything else?');
    expect(delta.files.get('src/cart.ts')).toMatchObject({ edits: 2, created: true });
    expect(delta.tools).toEqual({ Write: 1, Edit: 1, Bash: 4, Agent: 1 });
    expect(delta.models).toEqual({ 'claude-opus-5-5': 9 });
    expect(delta.subagents).toBe(1);
    const kinds = delta.events.map((e) => `${e.kind}:${e.text}`);
    expect(kinds).toEqual([
      'prompt:Fix SHOP-42: the cart total is off, see https://acme.dev/bug',
      'test:bun test tests/cart.test.ts',
      'commit:fix(cart): round totals',
      'pr:Fix the cart',
      'subagent:Review the change',
    ]);
    const testRun = delta.events[1]!;
    expect(testRun).toMatchObject({ runs: 2, status: 'passed' });
    expect(delta.events[2]).toMatchObject({ ref: '1a2b3c4' });
    // Made in the session's folder: the commit keeps it, for the diff.
    expect(delta.events[2]?.detail).toEqual({ branch: 'feat/SHOP-42-cart', dir: CWD });
    const refs = [...delta.refs.values()].map((r) => `${r.kind}:${r.value}:${r.created}`);
    expect(refs).toContain('ticket:SHOP-42:false');
    expect(refs).toContain('link:https://acme.dev/bug:false');
    expect(refs).toContain('pr:https://github.com/acme/shop/pull/7:true');
    expect(refs).toContain('branch:feat/SHOP-42-cart:false');
  });

  test('a denied or failed command records nothing', () => {
    const denied = {
      ...result(1, 't1', 'Permission to use Bash denied', true),
      toolDenialKind: 'x',
    };
    const delta = run([
      tool(1, 't1', 'Bash', { command: 'git commit -m "x"' }),
      denied,
      tool(2, 't2', 'Bash', { command: 'git commit -m "y"' }),
      result(2, 't2', 'nothing to commit, working tree clean'),
      tool(3, 't3', 'Bash', { command: 'gh pr create --title t' }),
      result(3, 't3', 'pull request create failed: GraphQL error', true),
    ]);
    expect(delta.events).toEqual([]);
  });

  test('a queued prompt seen twice counts once; a prompt typed twice counts twice', () => {
    const queued = {
      ...common(1),
      type: 'attachment',
      attachment: { type: 'queued_command', prompt: 'and the docs', origin: { kind: 'human' } },
    };
    const delta = run([
      queued,
      typed(2, 'and the docs', { promptSource: 'queued' }),
      typed(3, 'yes'),
      typed(4, 'yes'),
    ]);
    expect(delta.prompts).toBe(3);
  });

  test('long gaps are idle entries and do not count as active time', () => {
    const effort = typed(
      -900,
      '<command-name>/effort</command-name> <command-args>max</command-args>',
    );
    const delta = run([effort, typed(0, 'start'), typed(5, 'more'), typed(125, 'back')]);
    expect(delta.activeMs).toBe(5 * 60_000);
    expect(delta.events.map((e) => e.kind)).toEqual(['prompt', 'prompt', 'idle', 'prompt']);
    expect(delta.events[2]?.detail).toEqual({ ms: 120 * 60_000 });
  });

  test('a subagent adds work but neither prompts nor replies', () => {
    const delta = run(
      [
        { ...typed(0, 'Find the bug'), isSidechain: true },
        tool(1, 's1', 'Edit', { file_path: `${CWD}/src/a.ts`, old_string: 'a', new_string: 'b' }),
        tool(2, 's2', 'Bash', { command: 'git commit -m "fix: a"' }),
        result(2, 's2', '[main abc1234] fix: a'),
        assistant(3, 'msg_x', { type: 'text', text: 'x'.repeat(300) }),
      ],
      'agent-1',
    );
    expect(delta.prompts).toBe(0);
    expect(delta.message).toBeNull();
    expect(delta.files.has('src/a.ts')).toBe(true);
    expect(delta.events).toEqual([expect.objectContaining({ kind: 'commit', agentId: 'agent-1' })]);
  });
});
