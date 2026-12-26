// Managing skills (src/core/skill-settings.ts, src/core/skills-manage.ts, the changes in
// src/server/skill-routes.ts), in a temporary Claude folder and temporary projects: a skill's
// switch written to the right settings file (keeping every other key, its formatting and a copy,
// refusing a file that is not JSON) and left out of the listing; a plugin turned off whole; copy
// and move between Personal and a project, with every refusal; a link moved as a link and copied
// as what it holds; a move that fails half way leaving its source; delete into the trash, restore,
// the trash emptied and swept; and the token, the peer and the site every change must carry.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { open } from '../src/core/db.ts';
import { readSkillSettings, setSkillSwitch, skillSwitch } from '../src/core/skill-settings.ts';
import { type SkillPlaces, skillIndex, skillsResponse } from '../src/core/skills.ts';
import {
  deleteSkill,
  emptySkillsTrashEntry,
  listSkillsTrash,
  moveSkill,
  moveTree,
  planMove,
  restoreSkill,
  SkillActionError,
  skillsTrashDir,
  sweepSkillsTrash,
} from '../src/core/skills-manage.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import type {
  SkillDeleteResponse,
  SkillMoveResponse,
  SkillResponse,
  SkillSwitchResponse,
  SkillsResponse,
  SkillTrashResponse,
} from '../src/shared/types.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-skills-manage-')));
process.env.VITRINE_HOME = join(root, 'data');
process.env.HOME = join(root, 'home');
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
process.env.XDG_CONFIG_HOME = join(root, 'home', '.config');

const claude = join(root, 'claude');
const shop = join(root, 'work', 'shop');
const shopTree = join(root, 'work', 'shop-hotfix');
const garden = join(root, 'work', 'garden');
const kept = join(root, 'dotfiles', 'skills', 'deploy');
const outsideFile = join(root, 'secret.txt');
const managedSettings = join(root, 'managed-settings.json');
const userSettings = join(claude, 'settings.json');
const db = open();

const USER_SETTINGS = `{
  "theme": "dark",
  "enabledPlugins": {
    "helper@market": true
  },
  "hooks": {}
}
`;

const places: SkillPlaces = {
  claude,
  managed: null,
  vitrine: [join(root, 'vitrine-checkout', 'skills')],
  projects: [
    { id: 'p-shop', name: 'shop', roots: [shop, shopTree] },
    { id: 'p-garden', name: 'garden', roots: [garden] },
  ],
  managedSettings,
};

function put(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

const skillFile = (name: string, description: string) =>
  `---\nname: ${name}\ndescription: ${description}\n---\nDo it.\n`;

/** A fresh machine for every test: the actions change it. */
beforeEach(() => {
  for (const dir of ['claude', 'work', 'dotfiles', 'vitrine-checkout', 'home']) {
    rmSync(join(root, dir), { recursive: true, force: true });
  }
  // The store stays open in data/; only what the actions keep there goes.
  for (const dir of ['skills-trash', 'skills-settings-backups']) {
    rmSync(join(root, 'data', dir), { recursive: true, force: true });
  }
  rmSync(managedSettings, { force: true });
  const personal = join(claude, 'skills');
  put(join(personal, 'notes', 'SKILL.md'), skillFile('notes', 'Takes notes while working.'));
  put(join(personal, 'notes', 'template.md'), '# Notes\n');
  symlinkSync(outsideFile, join(personal, 'notes', 'escape.md'));
  put(outsideFile, 'not for the page\n');
  // Kept in a dotfiles folder, reached through a link.
  put(join(kept, 'SKILL.md'), skillFile('deploy', 'Deploys the shop.'));
  symlinkSync(kept, join(personal, 'deploy'));
  // Vitrine's own.
  put(join(root, 'vitrine-checkout', 'skills', 'show', 'SKILL.md'), skillFile('show', 'Shows.'));
  symlinkSync(join(root, 'vitrine-checkout', 'skills', 'show'), join(personal, 'show'));
  put(join(claude, 'commands', 'tools', 'lint.md'), '---\ndescription: Lints.\n---\nLint.\n');
  // The shop: a checkout and its worktree (a .git file naming the main checkout's .git).
  mkdirSync(join(shop, '.git', 'worktrees', 'shop-hotfix'), { recursive: true });
  put(join(shopTree, '.git'), `gitdir: ${join(shop, '.git', 'worktrees', 'shop-hotfix')}\n`);
  put(join(shop, '.claude', 'skills', 'review', 'SKILL.md'), skillFile('review', 'Shop review.'));
  put(join(shopTree, '.claude', 'skills', 'hotfix', 'SKILL.md'), skillFile('hotfix', 'Hotfix.'));
  put(join(shop, '.claude', 'settings.json'), '{\n  "permissions": {}\n}\n');
  mkdirSync(garden, { recursive: true });
  // A plugin, turned on.
  const plugin = join(claude, 'plugins', 'cache', 'market', 'helper', '1.0.0');
  put(join(plugin, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'helper' }));
  put(join(plugin, 'skills', 'explain', 'SKILL.md'), skillFile('explain', 'Explains code.'));
  put(join(plugin, 'skills', 'tour', 'SKILL.md'), skillFile('tour', 'Tours the code.'));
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
  put(userSettings, USER_SETTINGS);
});

afterAll(() => {
  db.sqlite.close();
  rmSync(root, { recursive: true, force: true });
});

const index = () => skillIndex(db, places);
const byName = (name: string, source?: string) => {
  const s = index().found.find((f) => f.name === name && (!source || f.source.key === source));
  if (!s) throw new Error(`no skill ${name}`);
  return s;
};
const summary = (name: string) => {
  const s = byName(name);
  const sum = index().summaries.get(s.id);
  if (!sum) throw new Error(`no summary for ${name}`);
  return sum;
};
const backups = () => {
  try {
    return readdirSync(join(root, 'data', 'skills-settings-backups'));
  } catch {
    return [];
  }
};
const refusalOf = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    if (error instanceof SkillActionError) return error.refusal;
    throw error;
  }
  return null;
};

describe('a skill’s switch', () => {
  test('a personal skill: skillOverrides in the user settings, every other key and the formatting kept', () => {
    const before = skillsResponse(index()).listing;
    const notes = byName('notes');
    expect(summary('notes').listingChars).toBeGreaterThan(0);
    const { previous } = setSkillSwitch(notes, index().found, places, { on: false });
    expect(previous).toBeNull();
    const text = readFileSync(userSettings, 'utf8');
    expect(text).toBe(
      `{
  "theme": "dark",
  "enabledPlugins": {
    "helper@market": true
  },
  "hooks": {},
  "skillOverrides": {
    "notes": "off"
  }
}
`,
    );
    // A copy of the file as it was, in Vitrine's data folder.
    expect(backups()).toHaveLength(1);
    const copy = join(root, 'data', 'skills-settings-backups', backups()[0] ?? '');
    expect(readFileSync(copy, 'utf8')).toBe(USER_SETTINGS);
    // Off: marked, and out of the listing every session carries.
    expect(summary('notes').off).toBe(true);
    expect(summary('notes').listingChars).toBe(0);
    const after = skillsResponse(index()).listing;
    expect(after.skills).toBe(before.skills - 1);
    expect(after.chars).toBeLessThan(before.chars);
    // On again: the key goes, and the file is as it was.
    setSkillSwitch(byName('notes'), index().found, places, { on: true });
    expect(readFileSync(userSettings, 'utf8')).toBe(USER_SETTINGS);
    expect(summary('notes').off).toBe(false);
  });

  test('a project skill, even one only in a worktree: the main checkout’s settings.local.json', () => {
    const hotfix = byName('hotfix');
    const sw = skillSwitch(hotfix, index().found, places, readSkillSettings(places));
    expect(sw?.file).toBe(join(shop, '.claude', 'settings.local.json'));
    expect(sw?.ignored).toBe(false);
    setSkillSwitch(hotfix, index().found, places, { on: false });
    expect(JSON.parse(readFileSync(join(shop, '.claude', 'settings.local.json'), 'utf8'))).toEqual({
      skillOverrides: { hotfix: 'off' },
    });
    // The shared file and the user's are as they were.
    expect(readFileSync(join(shop, '.claude', 'settings.json'), 'utf8')).toBe(
      '{\n  "permissions": {}\n}\n',
    );
    expect(readFileSync(userSettings, 'utf8')).toBe(USER_SETTINGS);
    expect(summary('hotfix').off).toBe(true);
    // An ignore file that names it: the page says git keeps it out.
    put(join(root, 'home', '.config', 'git', 'ignore'), '**/.claude/settings.local.json\n');
    expect(
      skillSwitch(byName('hotfix'), index().found, places, readSkillSettings(places))?.ignored,
    ).toBe(true);
  });

  test('turned on over a shared "off", "on" is written; undo puts back what the file held', () => {
    put(join(shop, '.claude', 'settings.json'), '{"skillOverrides": {"review": "off"}}\n');
    expect(summary('review').off).toBe(true);
    setSkillSwitch(byName('review'), index().found, places, { on: true });
    const local = join(shop, '.claude', 'settings.local.json');
    expect(JSON.parse(readFileSync(local, 'utf8')).skillOverrides).toEqual({ review: 'on' });
    expect(summary('review').off).toBe(false);
    // A value the owner chose elsewhere comes back with an undo.
    put(local, '{"skillOverrides": {"review": "name-only"}}\n');
    const { previous } = setSkillSwitch(byName('review'), index().found, places, { on: false });
    expect(previous).toBe('name-only');
    setSkillSwitch(byName('review'), index().found, places, { value: previous });
    expect(JSON.parse(readFileSync(local, 'utf8')).skillOverrides).toEqual({ review: 'name-only' });
    expect(summary('review').listingChars).toBe(0);
  });

  test('a plugin skill turns its whole plugin off, in enabledPlugins', () => {
    const explain = byName('explain');
    const sw = skillSwitch(explain, index().found, places, readSkillSettings(places));
    expect(sw).toMatchObject({ kind: 'plugin', key: 'helper@market', skills: 2, value: true });
    setSkillSwitch(explain, index().found, places, { on: false });
    expect(JSON.parse(readFileSync(userSettings, 'utf8')).enabledPlugins).toEqual({
      'helper@market': false,
    });
    expect(summary('explain').off).toBe(true);
    expect(summary('tour').off).toBe(true);
    expect(summary('tour').listingChars).toBe(0);
  });

  test('managed settings decide: locked, and nothing is written', () => {
    put(managedSettings, '{"skillOverrides": {"notes": "off"}}\n');
    expect(summary('notes').switchable).toBeNull();
    expect(summary('notes').off).toBe(true);
    expect(() => setSkillSwitch(byName('notes'), index().found, places, { on: true })).toThrow(
      /managed/,
    );
    expect(readFileSync(userSettings, 'utf8')).toBe(USER_SETTINGS);
  });

  test('a settings file that is not valid JSON is left as it is', () => {
    const broken = '{\n  "theme": "dark",\n}\n';
    put(userSettings, broken);
    expect(() => setSkillSwitch(byName('notes'), index().found, places, { on: false })).toThrow(
      /not valid JSON/,
    );
    expect(readFileSync(userSettings, 'utf8')).toBe(broken);
    expect(backups()).toHaveLength(0);
  });
});

describe('copy and move', () => {
  test('a personal skill moves into a project, and back', () => {
    const notes = byName('notes');
    const plan = planMove(index(), places, notes.id, 'move', 'project:p-garden');
    expect(plan).toMatchObject({
      from: join(claude, 'skills', 'notes'),
      to: join(garden, '.claude', 'skills', 'notes'),
      refusal: null,
      link: null,
    });
    const moved = moveSkill(index(), places, notes.id, 'move', 'project:p-garden');
    expect(existsSync(join(claude, 'skills', 'notes'))).toBe(false);
    expect(readFileSync(join(garden, '.claude', 'skills', 'notes', 'template.md'), 'utf8')).toBe(
      '# Notes\n',
    );
    // Its link out of the folder moved as a link, never followed.
    expect(
      lstatSync(join(garden, '.claude', 'skills', 'notes', 'escape.md')).isSymbolicLink(),
    ).toBe(true);
    const there = byName('notes');
    expect(there.id).toBe(moved.id);
    expect(there.source.key).toBe('project:p-garden');
    moveSkill(index(), places, moved.id, 'move', 'personal');
    expect(byName('notes').id).toBe(notes.id);
  });

  test('a project skill copies into a chosen checkout of another project', () => {
    const review = byName('review');
    const copy = moveSkill(index(), places, review.id, 'copy', 'personal');
    expect(existsSync(join(shop, '.claude', 'skills', 'review', 'SKILL.md'))).toBe(true);
    expect(existsSync(join(claude, 'skills', 'review', 'SKILL.md'))).toBe(true);
    expect(copy.to).toBe(join(claude, 'skills', 'review'));
    const plan = planMove(index(), places, byName('hotfix').id, 'copy', 'project:p-garden', 0);
    expect(plan.to).toBe(join(garden, '.claude', 'skills', 'hotfix'));
  });

  test('a linked skill: a move moves the link only, a copy copies what it holds', () => {
    const deploy = byName('deploy');
    expect(planMove(index(), places, deploy.id, 'move', 'project:p-shop').link).toBe(kept);
    moveSkill(index(), places, deploy.id, 'copy', 'project:p-garden');
    const copied = join(garden, '.claude', 'skills', 'deploy');
    expect(lstatSync(copied).isSymbolicLink()).toBe(false);
    expect(readFileSync(join(copied, 'SKILL.md'), 'utf8')).toContain('Deploys the shop.');
    moveSkill(index(), places, deploy.id, 'move', 'project:p-shop');
    const moved = join(shop, '.claude', 'skills', 'deploy');
    expect(readlinkSync(moved)).toBe(kept);
    expect(existsSync(join(claude, 'skills', 'deploy'))).toBe(false);
    expect(existsSync(join(kept, 'SKILL.md'))).toBe(true);
  });

  test('refused: Vitrine’s own, a plugin’s for a move, a command, a name already there', () => {
    const id = (name: string) => byName(name).id;
    expect(refusalOf(() => moveSkill(index(), places, id('show'), 'copy', 'project:p-shop'))).toBe(
      'vitrine',
    );
    expect(refusalOf(() => moveSkill(index(), places, id('explain'), 'move', 'personal'))).toBe(
      'plugin',
    );
    expect(refusalOf(() => deleteSkill(index(), places, id('explain'), 30))).toBe('plugin');
    // A copy out of a plugin is allowed.
    moveSkill(index(), places, id('explain'), 'copy', 'personal');
    expect(existsSync(join(claude, 'skills', 'explain', 'SKILL.md'))).toBe(true);
    const lint = index().found.find((f) => f.name === 'tools:lint');
    expect(
      refusalOf(() => moveSkill(index(), places, lint?.id ?? '', 'move', 'project:p-shop')),
    ).toBe('command');
    // A folder of that name at the destination; a skill of that name under another folder.
    put(join(garden, '.claude', 'skills', 'notes', 'README.md'), 'Not a skill.\n');
    expect(
      refusalOf(() => moveSkill(index(), places, id('notes'), 'move', 'project:p-garden')),
    ).toBe('exists');
    put(join(claude, 'skills', 'shop-review', 'SKILL.md'), skillFile('review', 'Mine.'));
    expect(
      refusalOf(() => moveSkill(index(), places, id('hotfix'), 'copy', 'project:p-shop')),
    ).toBe('sameSource');
    expect(
      refusalOf(() =>
        moveSkill(index(), places, byName('review', 'project:p-shop').id, 'copy', 'personal'),
      ),
    ).toBe('sameName');
    expect(refusalOf(() => moveSkill(index(), places, id('notes'), 'move', '/etc'))).toBe(
      'unknownDestination',
    );
    expect(
      refusalOf(() => moveSkill(index(), places, id('notes'), 'move', 'project:p-shop', 7)),
    ).toBe('unknownDestination');
  });

  test('a move across volumes that fails half way leaves the source as it was', () => {
    const from = join(claude, 'skills', 'notes');
    const to = join(garden, '.claude', 'skills', 'notes');
    mkdirSync(dirname(to), { recursive: true });
    const exdev = () => {
      throw Object.assign(new Error('cross-device link'), { code: 'EXDEV' });
    };
    const halfCopy = (_from: string, partial: string) => {
      put(join(partial, 'SKILL.md'), 'half');
      throw new Error('disk full');
    };
    expect(() =>
      moveTree(from, to, [realpathSync(join(claude, 'skills'))], { rename: exdev, copy: halfCopy }),
    ).toThrow('disk full');
    expect(readFileSync(join(from, 'SKILL.md'), 'utf8')).toContain('Takes notes');
    expect(existsSync(to)).toBe(false);
    expect(readdirSync(dirname(to))).toEqual([]);
    // A copy that comes out short is not put in place either.
    const short = (_from: string, partial: string) => put(join(partial, 'SKILL.md'), 'short');
    expect(() =>
      moveTree(from, to, [realpathSync(join(claude, 'skills'))], { rename: exdev, copy: short }),
    ).toThrow('not whole');
    expect(existsSync(join(from, 'template.md'))).toBe(true);
    expect(readdirSync(dirname(to))).toEqual([]);
  });
});

describe('the trash', () => {
  test('delete, restore, refused when something of that name is back, emptied for good', () => {
    const notes = byName('notes');
    const entry = deleteSkill(index(), places, notes.id, 30, 1_000_000_000_000);
    expect(existsSync(join(claude, 'skills', 'notes'))).toBe(false);
    expect(entry).toMatchObject({
      name: 'notes',
      from: join(claude, 'skills', 'notes'),
      link: null,
    });
    expect(entry.expiresAt).toBe(1_000_000_000_000 + 30 * 86_400_000);
    expect(existsSync(join(skillsTrashDir(), entry.id, 'item', 'SKILL.md'))).toBe(true);
    expect(listSkillsTrash(30).map((e) => e.id)).toEqual([entry.id]);
    // Something of that name is there again: refused, and the entry stays.
    put(join(claude, 'skills', 'notes', 'SKILL.md'), skillFile('notes', 'A new one.'));
    expect(refusalOf(() => restoreSkill(places, entry.id))).toBe('exists');
    rmSync(join(claude, 'skills', 'notes'), { recursive: true });
    const back = restoreSkill(places, entry.id);
    expect(back.id).toBe(notes.id);
    expect(readFileSync(join(claude, 'skills', 'notes', 'template.md'), 'utf8')).toBe('# Notes\n');
    expect(listSkillsTrash(30)).toEqual([]);
    // Emptied for good.
    const again = deleteSkill(index(), places, notes.id, 30);
    emptySkillsTrashEntry(again.id);
    expect(existsSync(join(skillsTrashDir(), again.id))).toBe(false);
    expect(existsSync(join(claude, 'skills', 'notes'))).toBe(false);
  });

  test('deleting a link removes only the link, and a restore makes it again', () => {
    const entry = deleteSkill(index(), places, byName('deploy').id, 30);
    expect(entry.link).toBe(kept);
    expect(existsSync(join(claude, 'skills', 'deploy'))).toBe(false);
    expect(existsSync(join(kept, 'SKILL.md'))).toBe(true);
    restoreSkill(places, entry.id);
    expect(readlinkSync(join(claude, 'skills', 'deploy'))).toBe(kept);
  });

  test('the sweep removes entries older than the days kept; a gone project refuses a restore', () => {
    const day = 86_400_000;
    const old = deleteSkill(index(), places, byName('notes').id, 30, Date.now() - 31 * day);
    const recent = deleteSkill(index(), places, byName('review').id, 30, Date.now() - day);
    expect(sweepSkillsTrash(30)).toBe(1);
    expect(listSkillsTrash(30).map((e) => e.id)).toEqual([recent.id]);
    expect(existsSync(join(skillsTrashDir(), old.id))).toBe(false);
    const gone: SkillPlaces = { ...places, projects: [] };
    expect(refusalOf(() => restoreSkill(gone, recent.id))).toBe('gone');
  });
});

describe('the API', () => {
  const TOKEN = 'a'.repeat(64);
  const app = createApp({
    db,
    hub: new ChangeHub(1),
    webRoot: join(root, 'web'),
    findSession: async () => null,
    skillPlaces: () => places,
    skillToken: () => TOKEN,
  });
  const local = { requestIP: () => ({ address: '127.0.0.1', family: 'IPv4', port: 1 }) };
  const remote = { requestIP: () => ({ address: '192.0.2.7', family: 'IPv4', port: 1 }) };
  const call = (
    method: string,
    path: string,
    {
      body,
      headers = {},
      env = local,
    }: { body?: unknown; headers?: Record<string, string>; env?: unknown } = {},
  ) =>
    app.request(
      path,
      {
        method,
        headers: { 'Content-Type': 'application/json', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      env as Record<string, unknown>,
    );
  const signed = { 'X-Vitrine-Token': TOKEN };
  const list = async () => (await (await call('GET', '/api/skills')).json()) as SkillsResponse;

  test('a change without the token, from another machine or another site changes nothing', async () => {
    const notes = byName('notes');
    const attempts = [
      call('POST', `/api/skills/${notes.id}/switch`, { body: { on: false } }),
      call('POST', `/api/skills/${notes.id}/switch`, {
        body: { on: false },
        headers: { 'X-Vitrine-Token': 'b'.repeat(64) },
      }),
      call('POST', `/api/skills/${notes.id}/switch`, {
        body: { on: false },
        headers: signed,
        env: remote,
      }),
      call('POST', `/api/skills/${notes.id}/switch`, {
        body: { on: false },
        headers: signed,
        env: {},
      }),
      call('POST', `/api/skills/${notes.id}/switch`, {
        body: { on: false },
        headers: { ...signed, 'X-Forwarded-For': '192.0.2.7' },
      }),
      call('POST', `/api/skills/${notes.id}/switch`, {
        body: { on: false },
        headers: { ...signed, 'Sec-Fetch-Site': 'same-site' },
      }),
      call('DELETE', `/api/skills/${notes.id}`),
      call('POST', `/api/skills/${notes.id}/move`, { body: { to: 'project:p-shop' } }),
    ];
    for (const response of await Promise.all(attempts)) expect(response.status).toBe(403);
    expect(readFileSync(userSettings, 'utf8')).toBe(USER_SETTINGS);
    expect(existsSync(join(claude, 'skills', 'notes', 'SKILL.md'))).toBe(true);
    expect(listSkillsTrash(30)).toEqual([]);
  });

  test('switch, plan, move, delete and restore, each with the token', async () => {
    const first = await list();
    expect(first.destinations?.map((d) => d.key)).toEqual([
      'personal',
      'project:p-shop',
      'project:p-garden',
    ]);
    expect(first.destinations?.[1]?.checkouts).toEqual([shop, shopTree]);
    const notes = first.skills.find((s) => s.name === 'notes');
    expect(notes?.switchable).toBe('skill');

    const off = (await (
      await call('POST', `/api/skills/${notes?.id}/switch`, {
        body: { on: false },
        headers: signed,
      })
    ).json()) as SkillSwitchResponse;
    expect(off.switch).toMatchObject({ on: false, file: userSettings, value: 'off' });
    expect(off.previous).toBeNull();
    expect((await list()).skills.find((s) => s.name === 'notes')?.off).toBe(true);
    const undo = await call('POST', `/api/skills/${notes?.id}/switch`, {
      body: { value: off.previous },
      headers: signed,
    });
    expect(undo.status).toBe(200);
    expect(readFileSync(userSettings, 'utf8')).toBe(USER_SETTINGS);
    expect(
      (
        await call('POST', `/api/skills/${notes?.id}/switch`, {
          body: { value: 'loud' },
          headers: signed,
        })
      ).status,
    ).toBe(400);

    const detail = (await (await call('GET', `/api/skills/${notes?.id}`)).json()) as SkillResponse;
    expect(detail.actions).toEqual({
      copy: null,
      move: null,
      delete: null,
      link: null,
      repository: null,
    });
    expect(detail.switch?.kind).toBe('skill');

    const plan = await (
      await call('GET', `/api/skills/${notes?.id}/plan?action=move&to=project:p-shop&checkout=1`)
    ).json();
    expect(plan).toMatchObject({ to: join(shopTree, '.claude', 'skills', 'notes'), refusal: null });
    const moved = (await (
      await call('POST', `/api/skills/${notes?.id}/move`, {
        body: { to: 'project:p-shop', checkout: 1 },
        headers: signed,
      })
    ).json()) as SkillMoveResponse;
    expect(existsSync(join(shopTree, '.claude', 'skills', 'notes', 'SKILL.md'))).toBe(true);
    const refused = await call('POST', `/api/skills/${byName('show').id}/move`, {
      body: { to: 'project:p-shop' },
      headers: signed,
    });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ refusal: 'vitrine' });

    const deleted = (await (
      await call('DELETE', `/api/skills/${moved.id}`, { headers: signed })
    ).json()) as SkillDeleteResponse;
    expect(existsSync(join(shopTree, '.claude', 'skills', 'notes'))).toBe(false);
    const trash = (await (await call('GET', '/api/skills/trash')).json()) as SkillTrashResponse;
    expect(trash.entries.map((e) => e.id)).toEqual([deleted.entry.id]);
    expect(trash.days).toBe(30);
    expect((await list()).trash).toBe(1);
    const restored = await call('POST', `/api/skills/trash/${deleted.entry.id}/restore`, {
      headers: signed,
    });
    expect(restored.status).toBe(200);
    expect(existsSync(join(shopTree, '.claude', 'skills', 'notes', 'SKILL.md'))).toBe(true);
    expect(
      (await call('DELETE', `/api/skills/trash/${deleted.entry.id}`, { headers: signed })).status,
    ).toBe(404);
    expect((await call('DELETE', '/api/skills/trash/..', { headers: signed })).status).toBe(404);
  });
});
