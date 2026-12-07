// The Skills page's server side (src/core/skills.ts, src/server/skill-routes.ts): skills found in
// a temporary Claude folder, managed folder, two projects (a checkout and a worktree) and an
// installed plugin; what each says and what may be worth a look (a link, a link that leads
// nowhere, frontmatter that does not parse, a name that is not its folder's, two skills of one
// name, a description past the limit, a file the body points to that is not there); the confined
// file read (a `..` path and a link out of the folder are refused); and uses counted from a
// session's transcript (the Skill tool and slash commands).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { open } from '../src/core/db.ts';
import { encodeCwd, indexSession } from '../src/core/indexer.ts';
import {
  DESCRIPTION_LIMIT,
  findSkills,
  MAX_FILE_BYTES,
  readSkillFile,
  SkillFileError,
  type SkillPlaces,
  searchSkills,
  skillDetail,
  skillIndex,
  skillsResponse,
} from '../src/core/skills.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import type {
  SkillFileResponse,
  SkillResponse,
  SkillSearchResponse,
  SkillSummary,
  SkillsResponse,
} from '../src/shared/types.ts';
import { lines, T0 } from './transcript-lines.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-skills-')));
process.env.VITRINE_HOME = join(root, 'data');
process.env.HOME = join(root, 'home');
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
mkdirSync(process.env.HOME, { recursive: true });

const claude = join(root, 'claude');
const work = join(root, 'work');
const shop = join(work, 'shop');
const shopTree = join(work, 'shop-hotfix');
const other = join(work, 'garden');
const SESSION = 'b0b0b0b0-0000-4000-8000-00000000a001';
const db = open();

function put(path: string, content: string | Buffer): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

const skill = (fields: Record<string, string>, body: string) =>
  `---\n${Object.entries(fields)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n')}\n---\n${body}`;

const places: SkillPlaces = {
  claude,
  managed: join(root, 'managed', 'skills'),
  vitrine: [join(root, 'vitrine-checkout', 'skills')],
  projects: [
    { id: 'p-shop', name: 'shop', roots: [shop, shopTree, join(work, 'removed-worktree')] },
    { id: 'p-garden', name: 'garden', roots: [other] },
  ],
};

beforeAll(() => {
  const personal = join(claude, 'skills');
  // A personal skill with supporting files: one the body points to, one it points to that is
  // missing, a picture, a large file and a link that leads out of the folder.
  put(
    join(personal, 'review', 'SKILL.md'),
    skill(
      { name: 'review', description: 'Reviews a change before it is merged.' },
      [
        '# Review',
        '',
        'Follow [the checklist](checklist.md) and [the notes](notes/gone.md#top).',
        'See also [the docs](https://example.org/docs) and [a heading](#review).',
        '',
        '```md',
        'An example: [not a reference](example-only.md)',
        '```',
        '',
        // Claude Code's own variable for the skill's folder, written as Claude Code reads it.
        ['Run `$', '{CLAUDE_SKILL_DIR}/scripts/check.sh` first.'].join(''),
        '',
      ].join('\n'),
    ),
  );
  put(join(personal, 'review', 'checklist.md'), '- [ ] Tests pass\n');
  put(join(personal, 'review', 'scripts', 'check.sh'), '#!/bin/sh\necho ok\n');
  put(join(personal, 'review', 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]));
  put(join(personal, 'review', 'big.txt'), 'x'.repeat(MAX_FILE_BYTES + 10));
  put(join(root, 'secret.txt'), 'not for the page\n');
  symlinkSync(join(root, 'secret.txt'), join(personal, 'review', 'escape.md'));

  // A skill reached through a link, kept in a git repository elsewhere.
  const kept = join(root, 'dotfiles', 'skills', 'deploy');
  mkdirSync(join(root, 'dotfiles', '.git'), { recursive: true });
  // A description holding ": ", which strict YAML refuses and Claude Code reads as text.
  put(
    join(kept, 'SKILL.md'),
    skill({ description: 'Deploys the shop: build, then ship.' }, 'Deploy it.\n'),
  );
  symlinkSync(kept, join(personal, 'deploy'));

  // Vitrine's own skill: a link into a Vitrine checkout's skills folder.
  put(
    join(root, 'vitrine-checkout', 'skills', 'show', 'SKILL.md'),
    skill({ description: 'Shows the work.' }, 'Show it.\n'),
  );
  symlinkSync(join(root, 'vitrine-checkout', 'skills', 'show'), join(personal, 'show'));

  // A link that leads nowhere, frontmatter that does not parse, a name not its folder's (and no
  // description), a description past the limit.
  symlinkSync(join(root, 'nowhere'), join(personal, 'gone'));
  put(join(personal, 'broken', 'SKILL.md'), '---\nname: [broken\n---\nThe body still loads.\n');
  put(join(personal, 'folder-a', 'SKILL.md'), skill({ name: 'other-name' }, '\n\nFirst line.\n'));
  put(
    join(personal, 'wordy', 'SKILL.md'),
    skill(
      { description: 'w'.repeat(DESCRIPTION_LIMIT - 10), when_to_use: 'when the moon is full' },
      'Body.\n',
    ),
  );
  // A folder that is no skill, and a hidden one.
  mkdirSync(join(personal, 'notes'), { recursive: true });
  put(join(personal, '.trash', 'old', 'SKILL.md'), skill({ description: 'Old.' }, ''));

  // The older format: a command in a subfolder.
  put(join(claude, 'commands', 'tools', 'lint.md'), '---\ndescription: Lints.\n---\nLint it.\n');

  // Managed by an organisation: a skill of the same name as a personal one.
  put(
    join(root, 'managed', 'skills', 'deploy', 'SKILL.md'),
    skill({ description: 'The company way to deploy.' }, 'Deploy.\n'),
  );

  // Projects: a skill named like a personal one, one in the checkout and its worktree, one only
  // in the worktree, and another project's skill of a name the first project also has.
  put(
    join(shop, '.claude', 'skills', 'review', 'SKILL.md'),
    skill({ description: 'Shop review.' }, ''),
  );
  put(join(shop, '.claude', 'skills', 'ship', 'SKILL.md'), skill({ description: 'Ships.' }, ''));
  put(
    join(shopTree, '.claude', 'skills', 'ship', 'SKILL.md'),
    skill({ description: 'Ships.' }, ''),
  );
  put(
    join(shopTree, '.claude', 'skills', 'hotfix', 'SKILL.md'),
    skill({ description: 'Hotfix.' }, ''),
  );
  put(join(other, '.claude', 'skills', 'ship', 'SKILL.md'), skill({ description: 'Plants.' }, ''));

  // An installed plugin, turned on, with a skill and a command.
  const plugin = join(claude, 'plugins', 'cache', 'market', 'helper', '1.0.0');
  put(join(plugin, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'helper' }));
  put(join(plugin, 'skills', 'explain', 'SKILL.md'), skill({ description: 'Explains code.' }, ''));
  put(join(plugin, 'commands', 'hello.md'), 'Say hello.\n');
  put(
    join(claude, 'plugins', 'installed_plugins.json'),
    JSON.stringify({
      version: 2,
      plugins: {
        'helper@market': [
          { scope: 'user', installPath: plugin, version: '1.0.0', lastUpdated: '2026-11-01' },
        ],
      },
    }),
  );
  put(join(claude, 'settings.json'), JSON.stringify({ enabledPlugins: { 'helper@market': true } }));

  // A session in the shop that used skills: Claude called two through the Skill tool, the owner
  // typed one with and one without arguments, and a command of Claude Code's own.
  const now = T0;
  db.sqlite.exec(
    `INSERT INTO projects (id, name, created_at, updated_at) VALUES ('p-shop', 'shop', 1, 1);
     INSERT INTO sessions (id, name, cwd, project, project_id, started_at, updated_at)
       VALUES ('${SESSION}', 'Fix the cart', '${shop}', 'shop', 'p-shop', ${now}, ${now});`,
  );
  const l = lines({ sessionId: SESSION, cwd: shop });
  const slash = (minute: number, name: string, args = '') =>
    l.typed(
      minute,
      `<command-message>${name}</command-message>\n<command-name>/${name}</command-name>${
        args ? `\n<command-args>${args}</command-args>` : ''
      }`,
    );
  const transcript = [
    l.typed(0, 'Review the cart change.'),
    l.tool(1, 's1', 'Skill', { skill: 'review' }),
    l.result(1, 's1', 'Launching skill: review'),
    l.tool(2, 's2', 'Skill', { skill: 'helper:explain' }),
    l.result(2, 's2', 'Launching skill: helper:explain'),
    slash(3, 'ship'),
    slash(4, 'tools:lint', 'src'),
    slash(5, 'compact'),
    l.tool(6, 's3', 'Skill', { skill: 'review' }),
    l.result(6, 's3', 'Launching skill: review'),
  ];
  put(
    join(claude, 'projects', encodeCwd(shop), `${SESSION}.jsonl`),
    transcript.map((x) => `${JSON.stringify(x)}\n`).join(''),
  );
  indexSession(db, SESSION, shop);
});

afterAll(() => {
  db.sqlite.close();
  rmSync(root, { recursive: true, force: true });
});

// A day after the transcript's session: what is used and unused holds whenever the test runs.
const index = () => skillIndex(db, places, T0 + 86_400_000);
const all = () => [...index().summaries.values()];
const find = (invocation: string, source?: string): SkillSummary => {
  const found = all().filter(
    (s) => s.invocation === invocation && (!source || s.source === source),
  );
  if (found.length !== 1) throw new Error(`${found.length} skills go by ${invocation}`);
  return found[0] as SkillSummary;
};
const kinds = (s: SkillSummary) => s.problems.map((p) => p.kind).sort();

describe('finding skills', () => {
  test('every place Claude Code reads, each skill once', () => {
    const { skills, sources } = findSkills(places);
    expect(sources.map((s) => s.key)).toEqual([
      'managed',
      'personal',
      'project:p-shop',
      'project:p-garden',
      'plugin:helper@market',
    ]);
    expect(skills.map((s) => `${s.source.key} ${s.invocation}`).sort()).toEqual(
      [
        'managed deploy',
        'personal broken',
        'personal deploy',
        'personal gone',
        'personal other-name',
        'personal review',
        'personal show',
        'personal tools:lint',
        'personal wordy',
        'plugin:helper@market helper:explain',
        'plugin:helper@market helper:hello',
        'project:p-garden ship',
        'project:p-shop hotfix',
        'project:p-shop review',
        'project:p-shop ship',
      ].sort(),
    );
  });

  test('ids stay the same from one read to the next, and differ between skills', () => {
    const first = all().map((s) => s.id);
    expect(all().map((s) => s.id)).toEqual(first);
    expect(new Set(first).size).toBe(first.length);
    for (const id of first) expect(id).toMatch(/^[0-9a-f]{16}$/);
  });

  test('a linked skill says where it lives; a link into Vitrine’s skills is Vitrine’s', () => {
    const deploy = find('deploy', 'personal');
    expect(deploy.path).toBe(join(claude, 'skills', 'deploy'));
    expect(deploy.target).toBe(join(root, 'dotfiles', 'skills', 'deploy'));
    expect(deploy.vitrine).toBe(false);
    expect(find('show').vitrine).toBe(true);
    expect(find('review', 'personal').target).toBeNull();
  });

  test('a description holding ": " is read as text, as Claude Code reads it', () => {
    const deploy = find('deploy', 'personal');
    expect(deploy.description).toBe('Deploys the shop: build, then ship.');
    expect(kinds(deploy)).not.toContain('badFrontmatter');
  });

  test('a project’s skill in several checkouts is listed once, with its copies', () => {
    const detail = skillDetail(index(), find('ship', 'project:p-shop').id);
    expect(detail?.copies).toEqual([join(shopTree, '.claude', 'skills', 'ship')]);
    expect(find('hotfix').path).toBe(join(shopTree, '.claude', 'skills', 'hotfix'));
    expect(findSkills(places).sources.find((s) => s.key === 'project:p-shop')?.checkouts).toEqual([
      shopTree,
    ]);
  });

  test('a plugin’s skills go by its name, with its version and whether it is on', () => {
    const source = findSkills(places).sources.find((s) => s.kind === 'plugin');
    expect(source?.plugin).toMatchObject({ id: 'helper@market', version: '1.0.0', enabled: true });
    expect(find('helper:explain').format).toBe('skill');
    expect(find('helper:hello').format).toBe('command');
  });
});

describe('what may be worth a look', () => {
  test('a link that leads nowhere, frontmatter that does not parse, a name not its folder’s', () => {
    expect(kinds(find('gone'))).toEqual(['brokenLink']);
    expect(find('gone').problems[0]?.path).toBe(join(root, 'nowhere'));
    const broken = find('broken');
    expect(kinds(broken)).toContain('badFrontmatter');
    expect(kinds(broken)).toContain('noDescription');
    const renamed = find('other-name');
    expect(renamed.problems.find((p) => p.kind === 'nameMismatch')?.path).toBe('folder-a');
    // Claude reads the body's first line when there is no description.
    expect(renamed.description).toBeNull();
    expect(renamed.fallback).toBe('First line.');
  });

  test('a description and when_to_use past the documented limit', () => {
    const wordy = find('wordy').problems.find((p) => p.kind === 'longDescription');
    expect(wordy?.chars).toBeGreaterThan(DESCRIPTION_LIMIT);
    expect(find('wordy').listingChars).toBe(DESCRIPTION_LIMIT);
  });

  test('a file the body points to that is not there; links in code and to the web are not files', () => {
    const missing = find('review', 'personal')
      .problems.filter((p) => p.kind === 'missingFile')
      .map((p) => p.path);
    expect(missing).toEqual(['notes/gone.md']);
  });

  test('two skills of one name in the same sessions: the documented order says which runs', () => {
    const personal = find('review', 'personal');
    const project = find('review', 'project:p-shop');
    expect(personal.problems.find((p) => p.kind === 'duplicate')).toMatchObject({
      others: [project.id],
      wins: true,
    });
    expect(project.problems.find((p) => p.kind === 'duplicate')).toMatchObject({ wins: false });
    // Managed over personal.
    expect(find('deploy', 'managed').problems.find((p) => p.kind === 'duplicate')?.wins).toBe(true);
    expect(find('deploy', 'personal').problems.find((p) => p.kind === 'duplicate')?.wins).toBe(
      false,
    );
    // Two projects' skills never load in one session.
    expect(kinds(find('ship', 'project:p-garden'))).not.toContain('duplicate');
  });

  test('the listing every session carries leaves out what does not load', () => {
    const response = skillsResponse(index());
    const loaded = response.skills.filter(
      (s) => s.listingChars > 0 && !s.source.startsWith('project:'),
    );
    expect(response.listing.skills).toBe(loaded.length);
    expect(response.listing.chars).toBe(loaded.reduce((n, s) => n + s.listingChars, 0));
    // Shadowed by the managed one, and a broken link: neither adds to it.
    expect(find('deploy', 'personal').listingChars).toBe(0);
    expect(find('gone').listingChars).toBe(0);
  });
});

describe('usage', () => {
  test('the Skill tool and slash commands are counted for the skill that runs there', () => {
    const review = find('review', 'personal');
    expect(review.uses).toBe(2);
    expect(review.sessions).toBe(1);
    expect(find('review', 'project:p-shop').uses).toBe(0);
    expect(find('helper:explain').uses).toBe(1);
    expect(find('ship', 'project:p-shop').uses).toBe(1);
    expect(find('ship', 'project:p-garden').uses).toBe(0);
    expect(find('tools:lint').uses).toBe(1);
    const detail = skillDetail(index(), review.id);
    expect(detail?.usedBy).toEqual([
      expect.objectContaining({ sessionId: SESSION, name: 'Fix the cart', uses: 2, via: ['tool'] }),
    ]);
    expect(skillDetail(index(), find('ship', 'project:p-shop').id)?.usedBy[0]?.via).toEqual([
      'command',
    ]);
  });

  test('a skill unused for 30 days is a hint once those days’ sessions have been read', () => {
    expect(kinds(find('hotfix'))).toContain('unused');
    expect(kinds(find('review', 'personal'))).not.toContain('unused');
    expect(skillsResponse(index()).usage).toEqual({
      read: 1,
      total: 1,
      recent: { read: 1, total: 1 },
      unusedChecked: true,
    });
    // A session of those days not read yet: nothing is called unused until it is.
    const now = T0 + 86_400_000;
    db.sqlite.exec(
      `INSERT INTO sessions (id, name, updated_at) VALUES ('unread', 'Not read yet', ${now})`,
    );
    try {
      expect(kinds(find('hotfix'))).not.toContain('unused');
      expect(skillsResponse(index()).usage.recent).toEqual({ read: 1, total: 2 });
    } finally {
      db.sqlite.exec("DELETE FROM sessions WHERE id = 'unread'");
    }
  });
});

describe('one skill', () => {
  test('its fields as written, its body, its files and its repository', () => {
    const detail = skillDetail(index(), find('review', 'personal').id) as SkillResponse;
    expect(detail.fields.map((f) => [f.key, f.value, f.known])).toEqual([
      ['name', 'review', true],
      ['description', 'Reviews a change before it is merged.', true],
    ]);
    expect(detail.body.startsWith('# Review')).toBe(true);
    expect(detail.files.map((f) => f.path)).toEqual([
      'scripts',
      'scripts/check.sh',
      'big.txt',
      'checklist.md',
      'escape.md',
      'logo.png',
      'SKILL.md',
    ]);
    expect(detail.files.find((f) => f.path === 'escape.md')).toMatchObject({
      link: true,
      outside: true,
      size: null,
    });
    expect(detail.repository).toBeNull();
    expect(skillDetail(index(), find('deploy', 'personal').id)?.repository).toBe(
      join(root, 'dotfiles'),
    );
  });

  test('searching finds words in the body as well as the name and description', () => {
    expect(searchSkills(index(), 'CHECKLIST tests')).toEqual([]);
    expect(searchSkills(index(), 'checklist')).toEqual([find('review', 'personal').id]);
    expect(searchSkills(index(), 'company deploy')).toEqual([find('deploy', 'managed').id]);
  });
});

describe('reading a file is confined to the skill’s folder', () => {
  const read = (path: string) => readSkillFile(index(), find('review', 'personal').id, path);
  const refusal = (path: string) => {
    try {
      read(path);
      return null;
    } catch (error) {
      return error instanceof SkillFileError ? error.status : 'other';
    }
  };

  test('text is shown; a picture and a file past the cap are described', () => {
    expect(read('checklist.md')).toEqual({
      path: 'checklist.md',
      size: 17,
      text: '- [ ] Tests pass\n',
      reason: null,
    });
    expect(read('scripts/check.sh').text).toContain('echo ok');
    expect(read('logo.png')).toMatchObject({ text: null, reason: 'binary' });
    expect(read('big.txt')).toMatchObject({ text: null, reason: 'tooLarge' });
  });

  test('a path that climbs, an absolute one and a link out of the folder are refused', () => {
    expect(refusal('../deploy/SKILL.md')).toBe(400);
    expect(refusal('scripts/../../wordy/SKILL.md')).toBe(400);
    expect(refusal(join(root, 'secret.txt'))).toBe(400);
    expect(refusal('escape.md')).toBe(404);
    expect(refusal('nothing-here.md')).toBe(404);
    expect(refusal('scripts')).toBe(404);
  });
});

describe('the API', () => {
  const app = createApp({
    db,
    hub: new ChangeHub(1),
    webRoot: join(root, 'web'),
    skillPlaces: () => places,
  });
  const get = (path: string, headers: Record<string, string> = {}) =>
    app.request(path, { headers });

  test('the list, one skill, one file and a search', async () => {
    const list = (await (await get('/api/skills')).json()) as SkillsResponse;
    expect(list.skills.length).toBe(15);
    expect(list.descriptionLimit).toBe(DESCRIPTION_LIMIT);
    const review = list.skills.find((s) => s.invocation === 'review' && s.source === 'personal');
    const one = (await (await get(`/api/skills/${review?.id}`)).json()) as SkillResponse;
    expect(one.skill.name).toBe('review');
    const file = (await (
      await get(`/api/skills/${review?.id}/file?path=checklist.md`)
    ).json()) as SkillFileResponse;
    expect(file.text).toBe('- [ ] Tests pass\n');
    const found = (await (
      await get('/api/skills/search?q=checklist')
    ).json()) as SkillSearchResponse;
    expect(found.ids).toEqual([review?.id ?? '']);
    expect((await get(`/api/skills/${review?.id}/file?path=..%2Fdeploy%2FSKILL.md`)).status).toBe(
      400,
    );
    expect((await get(`/api/skills/${review?.id}/file?path=escape.md`)).status).toBe(404);
    expect((await get('/api/skills/not-an-id')).status).toBe(404);
    expect((await get('/api/skills/0123456789abcdef')).status).toBe(404);
  });

  test('another site, or a page that renamed itself to this server, is refused', async () => {
    expect((await get('/api/skills', { 'Sec-Fetch-Site': 'cross-site' })).status).toBe(403);
    expect((await get('/api/skills', { Origin: 'https://evil.example' })).status).toBe(403);
    expect((await get('/api/skills', { Host: 'evil.example:4747' })).status).toBe(403);
    expect((await get('/api/skills', { Host: 'localhost:4747' })).status).toBe(200);
    expect(
      (await get('/api/skills', { Host: '127.0.0.1:4747', Origin: 'http://127.0.0.1:4747' }))
        .status,
    ).toBe(200);
  });
});
