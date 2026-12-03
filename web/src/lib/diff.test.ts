import { describe, expect, test } from 'bun:test';
import type { DiffRepository, DiffResponse } from '@shared/types';
import {
  chunkDiff,
  diffSummary,
  repositoriesOf,
  splitCommits,
  splitPath,
  unavailableText,
} from './diff';

const FILE = [
  'diff --git a/app/page.tsx b/app/page.tsx',
  'index 3411e8b..2823fc8 100644',
  '--- a/app/page.tsx',
  '+++ b/app/page.tsx',
  '@@ -1,3 +1,3 @@',
  ' a',
  '-b',
  '+B',
  '@@ -10,2 +10,3 @@ function x() {',
  ' c',
  '+d',
  ' e',
].join('\n');

describe('splitCommits', () => {
  test('keeps a plain diff as one part', () => {
    expect(splitCommits(FILE)).toEqual([{ sha: null, subject: null, diff: FILE }]);
  });

  test("cuts the session's commits apart, each with its hash and subject", () => {
    const text = `commit 966bb7255705\nfeat: rebuild the table\n\n\n${FILE}\ncommit 54d318cc\nfix: the sort\n\n${FILE}\n`;
    const parts = splitCommits(text);
    expect(parts.map((p) => [p.sha, p.subject])).toEqual([
      ['966bb7255705', 'feat: rebuild the table'],
      ['54d318cc', 'fix: the sort'],
    ]);
    expect(parts[0]?.diff).toBe(FILE);
    expect(parts[1]?.diff).toBe(FILE);
  });

  test('is empty for no text', () => {
    expect(splitCommits('')).toEqual([]);
  });
});

describe('chunkDiff', () => {
  test('keeps a short diff whole', () => {
    expect(chunkDiff(FILE, 100)).toEqual([FILE]);
  });

  test('splits a long diff between hunks, each piece with the file header', () => {
    const pieces = chunkDiff(FILE, 4);
    expect(pieces).toHaveLength(2);
    for (const piece of pieces) expect(piece.startsWith('diff --git a/app/page.tsx')).toBe(true);
    expect(pieces[0]).toContain('@@ -1,3 +1,3 @@');
    expect(pieces[0]).not.toContain('@@ -10,2');
    expect(pieces[1]).toContain('@@ -10,2 +10,3 @@');
  });

  test('keeps a diff without hunks whole', () => {
    const binary = 'diff --git a/x.png b/x.png\nBinary files differ';
    expect(chunkDiff(binary, 1)).toEqual([binary]);
  });
});

describe('splitPath', () => {
  test('separates the folder from the file name', () => {
    expect(splitPath('app/[slug]/page.tsx')).toEqual({ dir: 'app/[slug]/', name: 'page.tsx' });
    expect(splitPath('README.md')).toEqual({ dir: '', name: 'README.md' });
  });
});

function response(fields: Partial<DiffResponse>): DiffResponse {
  return {
    sessionId: 's',
    state: 'ready',
    reason: null,
    source: 'branch',
    repository: '~/Work/x',
    branch: 'feat/x',
    base: 'origin/main',
    baseSha: 'a',
    headSha: 'b',
    commits: 3,
    files: [],
    filesTotal: 39,
    added: 3263,
    removed: 694,
    uncommitted: [],
    now: 0,
    ...fields,
  };
}

describe('diffSummary', () => {
  test('counts files and lines', () => {
    expect(diffSummary(response({}))).toBe('39 files, +3,263 −694');
    expect(diffSummary(response({ filesTotal: 1, added: 2, removed: 0 }))).toBe('1 file, +2 −0');
  });

  test('says when only uncommitted changes exist, or nothing changed', () => {
    expect(
      diffSummary(
        response({
          filesTotal: 0,
          added: 0,
          removed: 0,
          uncommitted: [
            {
              path: 'a',
              oldPath: null,
              status: 'modified',
              added: 1,
              removed: 1,
              binary: false,
            },
          ],
        }),
      ),
    ).toBe('1 file not committed');
    expect(diffSummary(response({ filesTotal: 0, added: 0, removed: 0 }))).toBe('No changes');
  });

  test('says why it is unavailable', () => {
    expect(diffSummary(response({ state: 'unavailable', reason: 'no-repository' }))).toBe(
      'Not in a git repository',
    );
  });
});

function repository(fields: Partial<DiffRepository>): DiffRepository {
  return {
    state: 'ready',
    reason: null,
    source: 'branch',
    repository: '~/Work/x',
    branch: 'feat/x',
    base: 'origin/main',
    baseSha: 'a',
    headSha: 'b',
    commits: 3,
    files: [],
    filesTotal: 39,
    added: 3263,
    removed: 694,
    uncommitted: [],
    ...fields,
  };
}

describe('several repositories', () => {
  const file = {
    path: 'a',
    oldPath: null,
    status: 'modified' as const,
    added: 1,
    removed: 1,
    binary: false,
  };

  test('the summary adds up every repository with changes', () => {
    const first = repository({});
    const second = repository({
      repository: '~/Work/y',
      filesTotal: 2,
      added: 10,
      removed: 1,
      uncommitted: [file],
    });
    expect(diffSummary(response({ repositories: [first, second] }))).toBe(
      '41 files in 2 repositories, +3,273 −695, 1 not committed',
    );
  });

  test('a repository that cannot be read is left out of the sum', () => {
    const gone = repository({ state: 'unavailable', reason: 'no-branch', filesTotal: 0 });
    expect(diffSummary(response({ repositories: [repository({}), gone] }))).toBe(
      '39 files, +3,263 −694',
    );
  });

  test('every repository, or the response itself for an older server', () => {
    const one = repository({ repository: '~/Work/one' });
    expect(repositoriesOf(response({ repositories: [one] }))).toEqual([one]);
    expect(repositoriesOf(response({})).map((r) => r.repository)).toEqual(['~/Work/x']);
    expect(repositoriesOf(response({ repositories: [] })).map((r) => r.repository)).toEqual([
      '~/Work/x',
    ]);
  });
});

describe('unavailableText', () => {
  test('explains every reason in a sentence', () => {
    for (const reason of [
      'other-host',
      'no-folder',
      'no-repository',
      'no-branch',
      'git-failed',
      'not-in-diff',
    ] as const) {
      expect(unavailableText(reason).length).toBeGreaterThan(20);
    }
  });
});
