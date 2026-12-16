// A prompt as Claude Code 2.1.346 takes one with Vitrine's prompt hook installed, for the fake
// `claude` of sessions-env.ts in a folder holding .prompt-hook: runs `vitrine hook prompt` with the
// prompt, then writes the prompt, what the hook added (an attachment line of type
// hook_additional_context right after the prompt's, as Claude Code writes it) and a one-line reply
// into the session's transcript. Run as `bun tests/fake-claude-prompt.ts <session id> <prompt>`
// from the session's folder, with $FAKE_BUN, $FAKE_MAIN and $CLAUDE_CONFIG_DIR set.
import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const [sid = '', prompt = ''] = process.argv.slice(2);
const cwd = process.cwd();
const folder = join(
  process.env.CLAUDE_CONFIG_DIR ?? '',
  'projects',
  cwd.replace(/[^A-Za-z0-9-]/g, '-'),
);
mkdirSync(folder, { recursive: true });
const transcript = join(folder, `${sid}.jsonl`);

/** What the hook printed on standard output. */
const hookOutput = await new Promise<string>((done) => {
  const child = spawn(
    process.env.FAKE_BUN ?? 'bun',
    [process.env.FAKE_MAIN ?? '', 'hook', 'prompt'],
    {
      stdio: ['pipe', 'pipe', 'ignore'],
      env: { ...process.env, VITRINE_CLASSIFIER_MODEL: 'off' },
    },
  );
  let out = '';
  child.stdout.on('data', (chunk: Buffer) => {
    out += chunk.toString('utf8');
  });
  child.on('close', () => done(out));
  child.on('error', () => done(''));
  child.stdin.end(
    JSON.stringify({ session_id: sid, prompt, cwd, hook_event_name: 'UserPromptSubmit' }),
  );
});
let context = '';
try {
  const parsed = JSON.parse(hookOutput) as { hookSpecificOutput?: { additionalContext?: string } };
  context = parsed.hookSpecificOutput?.additionalContext ?? '';
} catch {
  // no output: the hook had nothing to add
}

const at = new Date().toISOString();
const base = { sessionId: sid, cwd, isSidechain: false, timestamp: at };
const lines: unknown[] = [
  {
    ...base,
    type: 'user',
    uuid: `u-${Date.now()}`,
    promptSource: 'typed',
    message: { role: 'user', content: prompt },
  },
];
if (context) {
  lines.push({
    ...base,
    type: 'attachment',
    uuid: `c-${Date.now()}`,
    attachment: {
      type: 'hook_additional_context',
      content: [context],
      hookName: 'UserPromptSubmit',
      toolUseID: `hook-${Date.now()}`,
      hookEvent: 'UserPromptSubmit',
    },
  });
}
lines.push({
  ...base,
  type: 'assistant',
  uuid: `a-${Date.now()}`,
  message: {
    id: `msg_fake_${Date.now()}`,
    role: 'assistant',
    model: 'fake',
    content: [{ type: 'text', text: `reply: ${prompt}` }],
  },
});
appendFileSync(transcript, lines.map((line) => `${JSON.stringify(line)}\n`).join(''));
