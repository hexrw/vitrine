// The settings registry and its checks, the settings API (read, change, reset, the registry, who
// may write) and `vitrine settings ...` as a child process, each on a temporary store.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Db, open } from '../src/core/db.ts';
import {
  checkSetting,
  DEFAULT_SETTINGS,
  getSettings,
  parseResetKeys,
  parseSettingsPatch,
  parseSettingText,
  resetSettings,
  SettingsError,
  setSettings,
} from '../src/core/settings.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import { changeableSettings } from '../src/server/helper/tools.ts';
import { MAC_ONLY_SETTINGS } from '../src/server/mac-only.ts';
import { SETTING_GROUPS, SETTINGS, settingOf } from '../src/shared/settings-registry.ts';
import type {
  AppSettings,
  SettingDefinition,
  SettingsRegistryResponse,
  SettingsResponse,
} from '../src/shared/types.ts';
import { type Cli, makeCli } from './run-cli.ts';

setDefaultTimeout(60_000);

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-settings-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');

let db: Db;
let hub: ChangeHub;
let app: ReturnType<typeof createApp>;
const changes: number[] = [];
const made: Cli[] = [];

beforeAll(() => {
  db = open();
  hub = new ChangeHub(1);
  hub.subscribe((at) => changes.push(at));
  app = createApp({ db, hub, webRoot: join(HOME, 'web'), findSession: async () => null });
});

afterAll(() => {
  hub.close();
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
  for (const cli of made) rmSync(cli.home, { recursive: true, force: true });
});

const def = (key: string): SettingDefinition => {
  const found = settingOf(key);
  if (!found) throw new Error(`no setting ${key}`);
  return found;
};

const refusal = (key: string, value: unknown): string => {
  try {
    checkSetting(def(key), value);
  } catch (error) {
    if (error instanceof SettingsError) return error.message;
    throw error;
  }
  throw new Error(`${key} took ${JSON.stringify(value)}`);
};

describe('the registry', () => {
  test('no setting’s text names a folder of one program in the home folder', () => {
    // ~/.claude is Claude Code's own, which every install has; any other is one person's setup.
    for (const s of SETTINGS) {
      const texts = `${s.description} ${s.type === 'text' ? s.hint : ''}`;
      expect(texts.match(/~\/\.(?!claude\b(?!-))[\w-]+/g) ?? []).toEqual([]);
    }
    expect(def('planLimitsAccountsFile').description).toContain('/Users/me/');
  });

  test('every setting has a group, a label, a description and a default it takes itself', () => {
    const groups = new Set(SETTING_GROUPS.map((g) => g.id));
    expect(new Set(SETTINGS.map((s) => s.key)).size).toBe(SETTINGS.length);
    for (const s of SETTINGS) {
      expect(groups.has(s.group)).toBe(true);
      expect(s.label.length).toBeGreaterThan(0);
      expect(s.description.length).toBeGreaterThan(0);
      expect(checkSetting(s, s.default)).toEqual(s.default);
    }
  });

  test('every setting is the computer’s or the person’s; none of the person’s says what they are told', () => {
    expect(SETTINGS.filter((s) => s.of !== 'computer' && s.of !== 'person')).toEqual([]);
    const persons = SETTINGS.filter((s) => s.of === 'person');
    expect(persons.map((s) => s.key)).toEqual(
      expect.arrayContaining(['theme', 'startPage', 'sidebarOrder', 'terminalFontSize']),
    );
    // A linked computer changes these here (src/core/shared-rows.ts): nothing Mac-only, and of what
    // the helper may never change only the day a week begins with.
    expect(persons.filter((s) => MAC_ONLY_SETTINGS.has(s.key)).map((s) => s.key)).toEqual([]);
    expect(persons.filter((s) => s.helper || s.session).map((s) => s.key)).toEqual(['weekStart']);
    expect(persons.filter((s) => s.group === 'inbox').map((s) => s.key)).toEqual([]);
    // Ids and paths name things on one computer.
    for (const key of ['hiddenProjects', 'inboxMutedSessions', 'compactHandoffDir']) {
      expect(`${key} ${SETTINGS.find((s) => s.key === key)?.of}`).toBe(`${key} computer`);
    }
  });

  test('improvements: on by default, in its own group, out of the helper’s reach', () => {
    expect(def('improvements')).toMatchObject({
      group: 'improvements',
      type: 'boolean',
      default: true,
      helper: 'never',
    });
    expect(SETTING_GROUPS.at(-1)?.id).toBe('improvements');
    expect(DEFAULT_SETTINGS.improvements).toBe(true);
  });

  test('the clock and the date format sit with the look, where the simple mode shows them', () => {
    expect(def('timeFormat')).toMatchObject({ group: 'appearance', default: 'auto' });
    expect(def('dateFormat')).toMatchObject({ group: 'appearance', default: 'auto' });
    expect(def('weekStart')).toMatchObject({ group: 'scheduling' });
  });

  test('afterSleep: three choices in Scheduling, only while the cache is valid by default, the owner’s only', () => {
    expect(def('afterSleep')).toMatchObject({
      group: 'scheduling',
      type: 'choice',
      default: 'cache',
      helper: 'never',
      options: [
        { value: 'off', label: 'Never' },
        { value: 'cache', label: 'Only while the cache is still valid' },
        { value: 'always', label: 'Always' },
      ],
    });
    expect(DEFAULT_SETTINGS.afterSleep).toBe('cache');
    expect(getSettings(db).afterSleep).toBe('cache');
    expect(checkSetting(def('afterSleep'), 'always')).toBe('always');
    expect(refusal('afterSleep', 'sometimes').length).toBeGreaterThan(0);
    expect(refusal('afterSleep', true).length).toBeGreaterThan(0);
    // The helper may not change it, nor the master: its settings tools are the helper's, reused,
    // and it writes no setting by any path of its own.
    expect(changeableSettings()).not.toContain('afterSleep');
    const master = readFileSync(new URL('../src/server/master/tools.ts', import.meta.url), 'utf8');
    expect(master).not.toMatch(/setSettings/);
  });

  test('a store with nothing in it answers every setting at its default', () => {
    const settings = getSettings(db) as unknown as Record<string, unknown>;
    // And beside them whether the session daemon may notify, which is no setting.
    const keys = [...SETTINGS.map((s): string => s.key), 'sessionNotifications'];
    expect(Object.keys(settings).sort()).toEqual(keys.sort());
    expect(getSettings(db)).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS).toMatchObject({
      theme: 'system',
      accent: 'blue',
      glass: 'full',
      uiDensity: 'comfortable',
      textSize: 'default',
      chatWidth: 'wide',
      chatHookNotes: 'folded',
      voiceInput: 'device',
      voiceLanguages: [],
      reduceMotion: 'system',
      terminalFontSize: 13,
      terminalLineHeight: 1.15,
      terminalScrollback: 10_000,
      startPage: 'sessions',
      sidebarHidden: [],
      sessionsDensity: 'compact',
      videoRetentionDays: null,
      // A new install starts in the simple mode (the last migration keeps a used store's full app).
      advancedMode: false,
    });
  });
});

describe('each type is checked, and a refusal names what it takes', () => {
  test('a choice', () => {
    expect(checkSetting(def('accent'), 'teal')).toBe('teal');
    expect(refusal('accent', 'purple')).toBe('accent: one of blue, teal, pink, graphite');
    expect(refusal('textSize', 3)).toContain('one of small, default, large, larger, largest');
    expect(refusal('chatWidth', 'huge')).toBe('chatWidth: one of narrow, wide, wider, full');
    // The notes Vitrine's hooks add, under a prompt in the chat: the helper may change it too.
    expect(checkSetting(def('chatHookNotes'), 'hidden')).toBe('hidden');
    expect(refusal('chatHookNotes', 'loud')).toBe('chatHookNotes: one of folded, open, hidden');
    expect(changeableSettings()).toContain('chatHookNotes');
    // Where the owner's voice may go is the owner's to say: never the helper's.
    expect(checkSetting(def('voiceInput'), 'browser')).toBe('browser');
    expect(refusal('voiceInput', 'cloud')).toBe('voiceInput: one of device, browser, off');
    expect(changeableSettings()).not.toContain('voiceInput');
    expect(checkSetting(def('sessionsDensity'), 'comfortable')).toBe('comfortable');
    expect(refusal('sessionsDensity', 'tiny')).toBe('sessionsDensity: one of compact, comfortable');
  });

  test('a number: whole or in steps, in its range, null only where it may be', () => {
    expect(checkSetting(def('terminalFontSize'), 16)).toBe(16);
    expect(refusal('terminalFontSize', 30)).toBe(
      'terminalFontSize: a whole number from 9 to 24 (px)',
    );
    expect(refusal('terminalFontSize', 12.5)).toContain('a whole number');
    expect(refusal('terminalFontSize', null)).toContain('a whole number');
    expect(checkSetting(def('terminalLineHeight'), 1.33)).toBe(1.35);
    expect(refusal('terminalLineHeight', 0.9)).toBe(
      'terminalLineHeight: a number from 1 to 2, in steps of 0.05',
    );
    expect(checkSetting(def('terminalScrollback'), 12_345)).toBe(12_000);
    expect(checkSetting(def('videoRetentionDays'), null)).toBe(null);
    expect(refusal('videoRetentionDays', 0)).toBe(
      'videoRetentionDays: null (keep videos for good) or a whole number from 1 to 3650 (days)',
    );
  });

  test('on or off', () => {
    expect(checkSetting(def('terminalCursorBlink'), false)).toBe(false);
    expect(refusal('terminalCursorBlink', 'no')).toBe('terminalCursorBlink: true or false');
  });

  test('a font name: letters, digits, spaces and hyphens, never anything that could close a style', () => {
    expect(checkSetting(def('terminalFontName'), 'Iosevka Term')).toBe('Iosevka Term');
    expect(checkSetting(def('terminalFontName'), '')).toBe('');
    for (const bad of [
      'Mono; } body { display: none',
      '"Quoted"',
      'url(x)',
      ' leading',
      'a'.repeat(65),
      'Font\nName',
    ]) {
      expect(refusal('terminalFontName', bad)).toContain('letters, digits, spaces and hyphens');
    }
  });

  test('a list: known items once each; a hidden list never holds Settings', () => {
    expect(checkSetting(def('sidebarOrder'), ['todo', 'board', 'todo'])).toEqual(['todo', 'board']);
    expect(refusal('sidebarOrder', ['board', 'atlas'])).toContain(
      'sidebarOrder: a list of board, inbox, todo',
    );
    expect(refusal('sidebarHidden', ['days', 'settings'])).toContain('never settings');
    expect(refusal('sidebarHidden', 'days')).toContain('sidebarHidden: a list of');
    expect(checkSetting(def('hiddenProjects'), ['a', 'b', 'a'])).toEqual(['a', 'b']);
    expect(refusal('hiddenProjects', [''])).toBe('hiddenProjects: a list of at most 1000 ids');
    expect(checkSetting(def('voiceLanguages'), ['cs', 'en-US', 'zh-Hant-TW'])).toEqual([
      'cs',
      'en-US',
      'zh-Hant-TW',
    ]);
    expect(refusal('voiceLanguages', ['English, please'])).toBe(
      'voiceLanguages: a list of at most 10 language tags such as en-US',
    );
  });

  test('a stored list from a newer build keeps the items this one knows', () => {
    setSettings(db, { sidebarOrder: ['todo', 'board'] });
    db.sqlite
      .query(
        'UPDATE settings SET value = \'["atlas","todo","board"]\' WHERE key = \'sidebarOrder\'',
      )
      .run();
    expect(getSettings(db).sidebarOrder).toEqual(['todo', 'board']);
    resetSettings(db, ['sidebarOrder']);
  });

  test('a patch with an unknown key is refused, naming it', () => {
    expect(() => parseSettingsPatch({ colour: 'red' })).toThrow(/unknown setting colour/);
    expect(() => parseResetKeys({ keys: ['accent', 'colour'] })).toThrow(/unknown setting colour/);
    expect(parseResetKeys(undefined)).toBe(null);
    expect(parseResetKeys({ keys: ['accent'] })).toEqual(['accent']);
  });

  test('values typed on the command line', () => {
    expect(parseSettingText(def('terminalFontSize'), ' 15 ')).toBe(15);
    expect(parseSettingText(def('terminalCursorBlink'), 'off')).toBe(false);
    expect(parseSettingText(def('videoRetentionDays'), 'null')).toBe(null);
    expect(parseSettingText(def('sidebarHidden'), 'days, usage')).toEqual(['days', 'usage']);
    expect(parseSettingText(def('sidebarHidden'), '["trash"]')).toEqual(['trash']);
    expect(parseSettingText(def('sidebarHidden'), '')).toEqual([]);
    expect(() => parseSettingText(def('terminalFontSize'), 'big')).toThrow(/a whole number/);
  });
});

describe('reset', () => {
  test('one setting, or every one, and nothing else in the table', () => {
    setSettings(db, { accent: 'pink', textSize: 'large' });
    // A row of the store's own (not a setting) stays.
    db.sqlite
      .query(
        "INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('checksSince', '1', 1)",
      )
      .run();
    expect(resetSettings(db, ['accent'])).toMatchObject({ accent: 'blue', textSize: 'large' });
    expect(resetSettings(db, null)).toEqual(DEFAULT_SETTINGS);
    const kept = db.sqlite.query("SELECT value FROM settings WHERE key = 'checksSince'").get();
    expect(kept).toEqual({ value: '1' });
  });
});

describe('the API', () => {
  const LOCAL = { requestIP: () => ({ address: '127.0.0.1' }) };
  const send = async <T>(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
    env: object = LOCAL,
  ): Promise<{ status: number; body: T }> => {
    const res = await app.request(
      path,
      {
        method,
        headers: { 'Content-Type': 'application/json', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      env,
    );
    return { status: res.status, body: (await res.json()) as T };
  };
  const notified = async (run: () => Promise<unknown>) => {
    const before = changes.length;
    await run();
    await Bun.sleep(15);
    return changes.length > before;
  };

  test('read all, change several, reset one and all; each change tells the pages', async () => {
    const all = await send<SettingsResponse>('GET', '/api/settings');
    expect(all.body.settings).toEqual(DEFAULT_SETTINGS);
    let changed: { status: number; body: SettingsResponse } | undefined;
    expect(
      await notified(async () => {
        changed = await send<SettingsResponse>('PATCH', '/api/settings', {
          accent: 'teal',
          terminalFontSize: 15,
        });
      }),
    ).toBe(true);
    expect(changed?.body.settings).toMatchObject({ accent: 'teal', terminalFontSize: 15 });
    const one = await send<SettingsResponse>('POST', '/api/settings/reset', { keys: ['accent'] });
    expect(one.body.settings).toMatchObject({ accent: 'blue', terminalFontSize: 15 });
    expect(await notified(() => send('POST', '/api/settings/reset'))).toBe(true);
    expect((await send<SettingsResponse>('GET', '/api/settings')).body.settings).toEqual(
      DEFAULT_SETTINGS,
    );
  });

  test('bad input answers 400 with what the setting takes', async () => {
    const bad = await send<{ error: string }>('PATCH', '/api/settings', { glass: 'frosted' });
    expect(bad).toEqual({ status: 400, body: { error: 'glass: one of full, reduced, solid' } });
    const unknown = await send<{ error: string }>('POST', '/api/settings/reset', {
      keys: ['nope'],
    });
    expect(unknown.status).toBe(400);
    expect(unknown.body.error).toContain('unknown setting nope');
    expect((await send('PATCH', '/api/settings', 'theme')).status).toBe(400);
  });

  test('the registry, as JSON', async () => {
    const { body } = await send<SettingsRegistryResponse>('GET', '/api/settings/registry');
    expect(body.groups.map((g) => g.id)).toEqual(SETTING_GROUPS.map((g) => g.id));
    expect(body.settings.find((s) => s.key === 'accent')).toMatchObject({
      type: 'choice',
      default: 'blue',
      group: 'appearance',
    });
  });

  // A name that is not this server's in Host: the gate refuses it first (tests/gate.test.ts).
  test('a write from another site or another machine is refused', async () => {
    const write = (headers: Record<string, string>, env: object = LOCAL) =>
      send<{ error: string }>('PATCH', '/api/settings', { accent: 'pink' }, headers, env);
    expect((await write({ Origin: 'http://evil.example', Host: 'localhost:4747' })).status).toBe(
      403,
    );
    expect((await write({ 'Sec-Fetch-Site': 'cross-site' })).status).toBe(403);
    const away = { requestIP: () => ({ address: '192.168.1.20' }) };
    expect((await write({}, away)).status).toBe(403);
    expect((await write({ 'X-Forwarded-For': '10.0.0.2' })).status).toBe(403);
    expect((await write({}, {})).status).toBe(403);
    expect(getSettings(db).accent).toBe('blue');
    // Reading stays open to this server's own pages.
    expect((await send('GET', '/api/settings', undefined, {}, {})).status).toBe(200);
    const ok = await write({ Host: '127.0.0.1:4747', Origin: 'http://127.0.0.1:4747' });
    expect(ok.status).toBe(200);
    await send('POST', '/api/settings/reset');
  });
});

describe('vitrine settings', () => {
  const cli = makeCli('vitrine-settings-cli-', 'unused');
  made.push(cli);
  // The owner's own terminal: inside a session those that are the person's are refused.
  const OWN = { VITRINE_PORT: '9', VITRINE_URL: 'http://127.0.0.1:9', CLAUDE_CODE_SESSION_ID: '' };
  const run = (...args: string[]) => cli.run(['settings', ...args], { env: OWN });

  test('set, get and reset, plain and as JSON', async () => {
    const set = await run('set', 'accent', 'pink');
    expect(set).toMatchObject({ code: 0, out: 'accent = pink\n' });
    expect((await run('get', 'accent')).out).toBe('pink\n');
    const hidden = await run('set', 'sidebarHidden', 'days,usage', '--json');
    expect(JSON.parse(hidden.out)).toEqual({ key: 'sidebarHidden', value: ['days', 'usage'] });
    const got = JSON.parse((await run('get', 'sidebarHidden', '--json')).out) as {
      value: string[];
      type: string;
      takes: string;
    };
    expect(got).toMatchObject({ value: ['days', 'usage'], type: 'list' });
    expect(got.takes).toContain('never settings');

    const listed = await run();
    expect(listed.out).toContain('Appearance:');
    expect(listed.out).toMatch(/accent\s+pink {2}\(default blue\)/);
    const json = JSON.parse((await run('--json')).out) as {
      groups: unknown[];
      settings: (SettingDefinition & { value: unknown })[];
    };
    expect(json.settings).toHaveLength(SETTINGS.length);
    expect(json.settings.find((s) => s.key === 'accent')?.value).toBe('pink');

    expect((await run('reset', 'accent')).out).toBe('accent = blue\n');
    const all = await run('reset', '--json');
    expect((JSON.parse(all.out) as { settings: AppSettings }).settings).toEqual(DEFAULT_SETTINGS);
  });

  test('a value it does not take, or a key it does not know, is refused', async () => {
    const bad = await run('set', 'terminalFontSize', '40');
    expect(bad.code).toBe(2);
    expect(bad.err).toContain('terminalFontSize: a whole number from 9 to 24 (px)');
    const unknown = await run('get', 'colour');
    expect(unknown.code).toBe(2);
    expect(unknown.err).toContain('unknown setting colour');
  });
});
