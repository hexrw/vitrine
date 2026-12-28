// The Agent SDK as the e2e server hands it to the prompt audit (tests/e2e/app-server.ts): no model,
// no claude. The audit of Claude Code's own folder finds one thing in its CLAUDE.md, a project's
// finds nothing (tests/e2e/improvements.e2e.ts).
import { basename, join } from 'node:path';
import type { AgentSdk } from '../../src/core/agent/driver.ts';
import { AUDIT_FINDING } from './fixture.ts';

export const fakeAuditSdk = {
  tool: () => ({}),
  createSdkMcpServer: () => ({}),
  query({
    prompt,
    options,
  }: {
    prompt: AsyncIterable<{ message: { content: string } }>;
    options: { additionalDirectories?: string[] };
  }) {
    async function* go() {
      const input = prompt[Symbol.asyncIterator]();
      const words = (await input.next()).value?.message.content ?? '';
      const folder = options.additionalDirectories?.[0] ?? '';
      yield { type: 'system', subtype: 'init', session_id: `e2e-audit-${basename(folder)}` };
      const audit = words.startsWith('/doctor prompt-audit');
      if (audit) {
        const read = { type: 'tool_use', name: 'Read', input: {} };
        yield { type: 'assistant', message: { content: [read] } };
      }
      const found =
        basename(folder) === 'claude'
          ? [{ file: join(folder, 'CLAUDE.md'), lines: '3-4', ...AUDIT_FINDING }]
          : [];
      yield {
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: audit ? 'A report.' : JSON.stringify(found),
        total_cost_usd: 0.2,
        num_turns: 1,
        usage: {},
        errors: [],
      };
      await input.next();
    }
    return Object.assign(go(), { interrupt: async () => {}, close: () => {} });
  },
} as unknown as AgentSdk;
