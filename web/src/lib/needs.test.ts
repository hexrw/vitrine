import { describe, expect, test } from 'bun:test';
import type { HumanActionRecord, HumanDecision, WorkRecord } from '@shared/types';
import { decisionVerb, toolName, youDid } from './decisions';
import { needsLine, needsTitle, waitedFor } from './needs';

describe('needsLine', () => {
  test('says what a waiting session asks in one line, plainly when it gave no detail', () => {
    expect(needsLine({ kind: 'question', text: 'Which database?', since: 1 }, null)).toBe(
      'Which database?',
    );
    expect(
      needsLine({ kind: 'input', text: 'Claude Code is waiting for your input', since: 1 }, null),
    ).toBe('Waiting for your input');
  });

  test("falls back on Claude Code's own words, then on a plain wait", () => {
    expect(needsLine(null, 'permission prompt')).toBe('Permission prompt');
    expect(needsLine(undefined, null)).toBe('Needs you');
  });
});

describe('needsTitle', () => {
  test('names the kind of wait, and a model that refused by its card’s words', () => {
    expect(needsTitle('permission', 'permission prompt')).toBe('It asks for permission');
    expect(needsTitle('dialog', 'dialog open')).toBe('A dialog is open in Claude Code');
    expect(needsTitle('dialog', 'Opus 5.6 refused to answer')).toBe('Opus 5.6 refused to answer');
    expect(needsTitle(null, 'input needed')).toBe('Input needed');
  });
});

describe('waitedFor', () => {
  test('says how long in the largest unit that reads naturally', () => {
    const now = 10 * 3_600_000;
    expect(waitedFor(now - 20_000, now)).toBe('under a minute');
    expect(waitedFor(now - 12 * 60_000, now)).toBe('12 min');
    expect(waitedFor(now - 3 * 3_600_000, now)).toBe('3 h');
    expect(waitedFor(null, now)).toBe(null);
  });
});

describe('toolName', () => {
  test('reads an MCP tool as its server and its action', () => {
    expect(toolName('mcp__github__merge_pull_request')).toBe('github: merge pull request');
    expect(toolName('Bash')).toBe('Bash');
    expect(toolName(null)).toBe(null);
  });
});

describe('decisionVerb', () => {
  test('names the outcome in the words of its kind', () => {
    const verb = (kind: HumanDecision['kind'], outcome: HumanDecision['outcome']) =>
      decisionVerb({ kind, outcome });
    expect(verb('permission', 'approved')).toBe('Allowed');
    expect(verb('permission', 'rejected')).toBe('Refused');
    expect(verb('plan', 'approved')).toBe('Approved the plan');
    expect(verb('plan', 'rejected')).toBe('Sent the plan back');
    expect(verb('question', 'answered')).toBe('Answered');
    expect(verb('question', 'rejected')).toBe('Dismissed the question');
    expect(verb('interrupt', 'interrupted')).toBe('Stopped it');
  });
});

let n = 0;
function decision(fields: Partial<HumanDecision>): HumanDecision {
  n++;
  return {
    id: n,
    kind: 'question',
    outcome: 'answered',
    askedAt: n * 10,
    at: n * 10 + 5,
    text: `q${n}`,
    questions: [],
    plan: null,
    tool: null,
    action: null,
    feedback: null,
    bySubagent: false,
    ...fields,
  };
}

function human(fields: Partial<HumanActionRecord>): HumanActionRecord {
  n++;
  return {
    id: `h${n}`,
    sessionId: 's',
    kind: 'human',
    state: 'done',
    text: `did ${n}`,
    evidence: [],
    position: 0,
    createdBy: 'agent',
    updatedBy: 'agent',
    createdAt: n * 10,
    updatedAt: n * 10,
    closedAt: null,
    category: 'manual',
    asked: false,
    relatesTo: null,
    ...fields,
  };
}

describe('youDid', () => {
  test("merges the owner's decisions and what the session recorded they did, newest first", () => {
    const early = decision({ at: 100 });
    const late = decision({ at: 300 });
    const did = human({ createdAt: 200 });
    const entries = youDid([late, early], [did]);
    expect(entries.map((e) => (e.type === 'decision' ? e.decision.id : e.record.id))).toEqual([
      late.id,
      did.id,
      early.id,
    ]);
  });

  test('leaves out what is still open or was never answered', () => {
    const entries = youDid(
      [decision({ outcome: 'pending', at: null }), decision({ outcome: 'unanswered', at: null })],
      [],
    );
    expect(entries).toEqual([]);
  });

  test('says what a recorded action relates to, and leaves out the retracted ones', () => {
    const question: WorkRecord = {
      id: 'q1',
      sessionId: 's',
      kind: 'question',
      state: 'answered',
      text: 'Which port?',
      evidence: [],
      position: 0,
      createdBy: 'agent',
      updatedBy: 'agent',
      createdAt: 1,
      updatedAt: 1,
      closedAt: 1,
      defaultAction: null,
      answer: '4748',
    };
    const answer = human({ relatesTo: 'q1', category: 'supplied' });
    const gone = human({ state: 'retracted' });
    const entries = youDid([], [answer, gone], [question, answer, gone]);
    expect(entries).toHaveLength(1);
    const first = entries[0];
    expect(first?.type === 'record' ? first.about?.text : null).toBe('Which port?');
  });
});
