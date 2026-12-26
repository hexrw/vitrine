// The version's number (package.json; docs/releasing.md, "A version"): the web app's package carries
// the same one, CHANGELOG.md has a section for it, and what the changelog links to is there.
import { expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import packageJson from '../package.json' with { type: 'json' };
import webPackageJson from '../web/package.json' with { type: 'json' };

const ROOT = resolve(import.meta.dir, '..');
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');
const changelog = read('CHANGELOG.md');

/** The anchors of a Markdown page's headings, as GitHub makes them. */
const anchors = (markdown: string) =>
  [...markdown.matchAll(/^#{1,6} (.+)$/gm)].map((m) =>
    (m[1] ?? '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s-]/gu, '')
      .trim()
      .replace(/\s/g, '-'),
  );

test('the web app has the version of the repository', () => {
  expect(webPackageJson.version).toBe(packageJson.version);
});

test('the changelog has a section for the version', () => {
  expect(packageJson.version).toMatch(/^\d+\.\d+\.\d+$/);
  expect(changelog.split('\n')).toContain(`## ${packageJson.version}`);
});

test('every link of the changelog leads to a file of the repository and a heading of it', () => {
  const targets = [...changelog.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1] ?? '');
  expect(targets.length).toBeGreaterThan(0);
  const broken = targets.filter((target) => {
    if (/^https?:/.test(target)) return false;
    const [path = '', anchor] = target.split('#');
    if (!existsSync(join(ROOT, path))) return true;
    return anchor !== undefined && !anchors(read(path)).includes(anchor);
  });
  expect(broken).toEqual([]);
});
