// The rule on what is missing (src/core/access.ts, docs/access.md): every prompt Vitrine builds
// for an agent carries it word for word, and the installed instructions and the vitrine-ask skill
// send to `vitrine access` before a session says something is missing.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ACCESS_RULE } from '../src/core/access.ts';
import { ALL_ON, textOf } from '../src/core/instructions/compose.ts';
import { routineSessionPrompt } from '../src/core/routines.ts';
import { ALLOW_RULES } from '../src/hooks/settings.ts';
import { systemPrompt as helperPrompt } from '../src/server/helper/prompt.ts';
import { systemPrompt as masterPrompt } from '../src/server/master/prompt.ts';

const ROOT = join(import.meta.dir, '..');
const NOW = new Date(2026, 11, 16, 9, 0).getTime();

describe('the rule in every prompt Vitrine builds', () => {
  test('it names the command and asks to say the search was made', () => {
    expect(ACCESS_RULE).toContain('`vitrine access "<what you need>"`');
    expect(ACCESS_RULE).toContain('a login');
    expect(ACCESS_RULE).toContain('a 2FA or e-mail code');
    expect(ACCESS_RULE).toContain('a token');
    expect(ACCESS_RULE).toContain('a tool');
    expect(ACCESS_RULE).toContain('say in your question that you looked');
  });

  test('the master agent’s system prompt', () => {
    expect(masterPrompt([])).toContain(ACCESS_RULE);
  });

  test('the helper’s system prompt', () => {
    expect(helperPrompt([], NOW)).toContain(ACCESS_RULE);
  });

  test('the prompt a routine’s session starts with: the routine’s own, then the rule', () => {
    const prompt = routineSessionPrompt('Review what changed today.');
    expect(prompt.startsWith('Review what changed today.\n\n')).toBe(true);
    expect(prompt).toContain(ACCESS_RULE);
  });
});

describe('the installed instructions and skill', () => {
  test('the rule comes first among the rules, emphasised, and every subagent is told it', () => {
    const text = textOf('full', ALL_ON);
    const first = text.split('\n').find((line) => line.startsWith('- ')) ?? '';
    expect(first).toMatch(/^- \*\*Before you say a login, .* is missing, run `vitrine access /);
    expect(first).toContain('say you looked');
    // The vault's line is folded into it: said once.
    expect(text.match(/vitrine vault run/g)?.length).toBe(1);
    expect(textOf('subagent', ALL_ON)).toContain('run `vitrine access "<what you need>"`');
  });

  test('the vitrine-ask skill sends to vitrine access before asking for a login or a tool', () => {
    const text = readFileSync(join(ROOT, 'skills', 'vitrine-ask', 'SKILL.md'), 'utf8');
    expect(text).toContain('run `vitrine access "<what you need>"`');
  });

  test('the command runs without a permission prompt', () => {
    expect(ALLOW_RULES).toContain('Bash(vitrine access *)');
  });
});
