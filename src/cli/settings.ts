// `vitrine settings ...`: the owner's app settings, read and changed from the command line.
// Writes go to the store; open pages hear of them within a second (the server notices writes
// from outside while a page is open).
import { type Db, open } from '../core/db.ts';
import {
  definitionOf,
  getSettings,
  parseSettingText,
  resetSettings,
  SettingsError,
  setSettings,
  settingText,
  takes,
} from '../core/settings.ts';
import { followSettings } from '../hooks/follow-settings.ts';
import { SETTING_GROUPS, SETTINGS } from '../shared/settings-registry.ts';
import { START_OPTION_SETTINGS } from '../shared/start-options.ts';
import type { AppSettings, SettingDefinition, SettingsPatch } from '../shared/types.ts';
import { CliError, type CommandSpec, type Input } from './args.ts';

const JSON_OPTION = {
  name: 'json',
  type: 'boolean',
  help: 'as JSON: each setting with its type, default, allowed values and description',
} as const;

const valueAt = (settings: AppSettings, key: string): unknown =>
  (settings as unknown as Record<string, unknown>)[key];

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** A definition with the value it has now, as the JSON output gives it. */
const described = (def: SettingDefinition, settings: AppSettings) => ({
  ...def,
  takes: takes(def),
  value: valueAt(settings, def.key),
});

/** Runs against the store; bad input is a usage error naming what the setting takes. */
function checked<T>(run: (db: Db) => T): T {
  try {
    return run(open());
  } catch (error) {
    if (error instanceof SettingsError) throw new CliError(error.message, 2);
    throw error;
  }
}

function list(input: Input): void {
  const settings = getSettings(open());
  if (input.flag('json')) {
    const all = SETTINGS.map((def) => described(def, settings));
    console.log(JSON.stringify({ groups: SETTING_GROUPS, settings: all }, null, 2));
    return;
  }
  const width = Math.max(...SETTINGS.map((s) => s.key.length)) + 2;
  const lines: string[] = [];
  for (const group of SETTING_GROUPS) {
    if (lines.length > 0) lines.push('');
    lines.push(`${group.label}:`);
    for (const def of SETTINGS.filter((s) => s.group === group.id)) {
      const value = valueAt(settings, def.key);
      const changed = same(value, def.default) ? '' : `  (default ${settingText(def.default)})`;
      lines.push(`  ${def.key.padEnd(width)}${settingText(value) || '""'}${changed}`);
    }
  }
  lines.push(
    '',
    'vitrine settings get KEY --json says what a setting takes; set KEY VALUE changes it.',
  );
  console.log(lines.join('\n'));
}

function get(input: Input): void {
  const def = checked(() => definitionOf(input.str('key') ?? ''));
  const settings = getSettings(open());
  if (input.flag('json')) console.log(JSON.stringify(described(def, settings), null, 2));
  else console.log(settingText(valueAt(settings, def.key)));
}

/**
 * Inside a Claude Code session the Scheduling, Improvements, Vault and Composio groups' settings
 * are refused: the caps and the switches that bound what sessions may schedule, suggest or open
 * are the owner's (docs/scheduling.md, docs/improvements.md, docs/vault.md, docs/composio.md).
 */
const insideSession = () => !!(process.env.CLAUDE_CODE_SESSION_ID || process.env.VITRINE_TERMINAL);
const OWNERS_GROUPS: Partial<Record<SettingDefinition['group'], string>> = {
  scheduling: 'Scheduling',
  improvements: 'Improvements',
  vault: 'Vault',
  composio: 'Composio',
};
/** Whether sessions may end themselves (src/core/self-control.ts): no session gives itself that. */
const SELF_CONTROL = 'sessionSelfControl';
/** Single settings only the owner changes, wherever their group: that, and how new sessions start. */
const OWNERS_KEYS: ReadonlySet<string> = new Set([SELF_CONTROL, ...START_OPTION_SETTINGS]);
function ownersOnly(def: SettingDefinition): void {
  if (def.key === SELF_CONTROL && insideSession()) {
    throw new CliError(
      `${def.key} is a setting only the owner changes: in Settings, or with vitrine settings outside a Claude Code session`,
      2,
    );
  }
  if (OWNERS_KEYS.has(def.key) && insideSession()) {
    throw new CliError(
      `${def.key} is one of the start options of new sessions, which only the owner changes: in Settings, or with vitrine settings outside a Claude Code session`,
      2,
    );
  }
  const group = OWNERS_GROUPS[def.group];
  if (group && insideSession()) {
    throw new CliError(
      `${def.key} is one of the ${group} settings, which only the owner changes: in Settings, or with vitrine settings outside a Claude Code session`,
      2,
    );
  }
}

function set(input: Input): void {
  const settings = checked((db) => {
    const def = definitionOf(input.str('key') ?? '');
    ownersOnly(def);
    const value = parseSettingText(def, input.str('value') ?? '');
    const before = getSettings(db);
    const all = setSettings(db, { [def.key]: value } as SettingsPatch);
    return { def, all, follow: followSettings(before, all) };
  });
  for (const line of settings.follow) console.error(line);
  const value = valueAt(settings.all, settings.def.key);
  if (input.flag('json')) console.log(JSON.stringify({ key: settings.def.key, value }));
  else console.log(`${settings.def.key} = ${settingText(value)}`);
}

function reset(input: Input): void {
  const key = input.str('key');
  const done = checked((db) => {
    if (key !== undefined) ownersOnly(definitionOf(key));
    // Every setting, from inside a session: every one but the owner's groups.
    const keys =
      key !== undefined
        ? [definitionOf(key).key]
        : insideSession()
          ? SETTINGS.filter((d) => !OWNERS_GROUPS[d.group] && !OWNERS_KEYS.has(d.key)).map(
              (d) => d.key,
            )
          : null;
    const before = getSettings(db);
    const all = resetSettings(db, keys);
    return { keys, all, follow: followSettings(before, all) };
  });
  for (const line of done.follow) console.error(line);
  if (input.flag('json')) {
    console.log(JSON.stringify({ settings: done.all }, null, 2));
    return;
  }
  if (key === undefined) {
    console.log(
      done.keys === null
        ? 'every setting is back to its default'
        : 'every setting but the Scheduling and Improvements groups’ is back to its default',
    );
    return;
  }
  for (const k of done.keys ?? []) console.log(`${k} = ${settingText(valueAt(done.all, k))}`);
}

export const SETTINGS_COMMANDS: CommandSpec[] = [
  {
    name: 'settings',
    group: 'run',
    summary: 'List the app settings: each key, its value and its default when changed',
    details: [
      'The settings the Settings page shows, kept in the store for every browser. A change from ' +
        'here reaches open pages within a second.',
    ],
    options: [JSON_OPTION],
    examples: ['vitrine settings', 'vitrine settings --json'],
    run: list,
  },
  {
    name: 'settings get',
    group: 'run',
    summary: 'Print one setting’s value',
    args: [{ name: 'key', help: 'the setting, such as theme or terminalFontSize' }],
    options: [JSON_OPTION],
    examples: ['vitrine settings get accent', 'vitrine settings get textSize --json'],
    run: get,
  },
  {
    name: 'settings set',
    group: 'run',
    summary: 'Change one setting',
    details: [
      'The value as the setting takes it: a word from its list, a number, true or false (on, ' +
        'off), null where a number may be null, or a list as comma-separated items. A value it ' +
        'does not take is refused, naming what it does.',
    ],
    args: [
      { name: 'key', help: 'the setting' },
      { name: 'value', help: 'its new value' },
    ],
    options: [{ name: 'json', type: 'boolean', help: 'the stored value as JSON' }],
    examples: [
      'vitrine settings set accent teal',
      'vitrine settings set terminalFontSize 14',
      'vitrine settings set sidebarHidden days,usage',
    ],
    run: set,
  },
  {
    name: 'settings reset',
    group: 'run',
    summary: 'Put one setting, or every setting, back to its default',
    args: [{ name: 'key', help: 'the setting; every setting when left out', count: '?' }],
    options: [{ name: 'json', type: 'boolean', help: 'every setting afterwards, as JSON' }],
    examples: ['vitrine settings reset accent', 'vitrine settings reset'],
    run: reset,
  },
];
