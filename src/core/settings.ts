// The owner's app settings: one row per key, the value as JSON. What each setting takes is in
// the registry (src/shared/settings-registry.ts); every write is checked against it. Reading
// fills in defaults and ignores stored values that no longer fit.
import { inArray } from 'drizzle-orm';
import { type ComputerWord, sayComputer } from '../shared/computer-word.ts';
import {
  DAEMON_NOTIFIES,
  SETTING_GROUPS,
  SETTINGS,
  settingOf,
} from '../shared/settings-registry.ts';
import { readShortcut, sameShortcut } from '../shared/shortcut.ts';
import type {
  AppSettings,
  SettingDefinition,
  SettingGroup,
  SettingsPatch,
} from '../shared/types.ts';
import { atomic, type Db } from './db.ts';
import { writeNeverRun } from './never-run-file.ts';
import { COMPUTER_WORD } from './say.ts';
import * as t from './schema.ts';

/** Bad input: the message names the setting and what it takes. */
export class SettingsError extends Error {}

/**
 * The registry's names and descriptions in the word for this computer, in place: as the pages' build
 * has them (docs/web.md, "The word for this computer"). A link to a setting searches the page for
 * its name, so the two are the same.
 */
export function sayRegistry(
  word: ComputerWord,
  groups: SettingGroup[] = SETTING_GROUPS,
  settings: SettingDefinition[] = SETTINGS,
): void {
  if (word === 'Mac') return;
  for (const said of [...groups, ...settings]) {
    said.label = sayComputer(said.label);
    said.description = sayComputer(said.description);
  }
  for (const def of settings) if (def.section) def.section = sayComputer(def.section);
}
sayRegistry(COMPUTER_WORD);

const KEYS = SETTINGS.map((s) => s.key);
/** What is read with the settings: they, and whether the session daemon may notify. */
const READ = [...SETTINGS, DAEMON_NOTIFIES];
const READ_KEYS = READ.map((s) => s.key);

const copy = (value: unknown): unknown => (Array.isArray(value) ? [...value] : value);

/** Every setting at its default. */
export const DEFAULT_SETTINGS = Object.fromEntries(
  READ.map((s) => [s.key, copy(s.default)]),
) as unknown as AppSettings;

const values = (def: { options?: { value: string }[] }) => (def.options ?? []).map((o) => o.value);

/** What a setting takes, in words, for a refusal. */
export function takes(def: SettingDefinition): string {
  switch (def.type) {
    case 'choice':
      return `one of ${values(def).join(', ')}`;
    case 'boolean':
      return 'true or false';
    case 'text':
      return def.hint;
    case 'number': {
      const whole = Number.isInteger(def.step);
      const kind = whole ? 'a whole number' : 'a number';
      const unit = def.unit ? ` (${def.unit})` : '';
      const step = def.step === 1 ? '' : `, in steps of ${def.step}`;
      const range = `${kind} from ${def.min} to ${def.max}${unit}${step}`;
      return def.nullable === undefined ? range : `null (${def.nullable}) or ${range}`;
    }
    case 'list': {
      const never = def.never?.length ? `, never ${def.never.join(', ')}` : '';
      if (def.options) {
        return `a list of ${values(def).join(', ')}, each at most once${never}`;
      }
      return `a list of at most ${def.maxItems} ${def.itemWords ?? 'ids'}`;
    }
  }
}

const fail = (def: SettingDefinition): never => {
  throw new SettingsError(`${def.key}: ${takes(def)}`);
};

/**
 * One setting's value checked, or SettingsError naming it. `lenient` (stored values): a list
 * drops items this build does not know, so one written by a newer build still reads.
 */
export function checkSetting(def: SettingDefinition, value: unknown, lenient = false): unknown {
  switch (def.type) {
    case 'choice':
      return values(def).find((v) => v === value) ?? fail(def);
    case 'boolean':
      return typeof value === 'boolean' ? value : fail(def);
    case 'text':
      if (typeof value !== 'string' || value.length > def.maxLength) return fail(def);
      if (def.format === 'shortcut' && value !== '') {
        const read = readShortcut(value);
        if ('refused' in read) throw new SettingsError(`${def.key}: ${read.refused}`);
        return read.shortcut;
      }
      return value === '' || new RegExp(def.pattern).test(value) ? value : fail(def);
    case 'number': {
      if (value === null) return def.nullable === undefined ? fail(def) : null;
      if (typeof value !== 'number' || !Number.isFinite(value)) return fail(def);
      if (Number.isInteger(def.step) && !Number.isInteger(value)) return fail(def);
      if (value < def.min || value > def.max) return fail(def);
      const rounded = Math.round(value / def.step) * def.step;
      return Number(rounded.toFixed(6));
    }
    case 'list': {
      if (!Array.isArray(value)) return fail(def);
      const allowed = def.options ? values(def) : null;
      const pattern = def.pattern ? new RegExp(def.pattern) : null;
      const kept: string[] = [];
      for (const item of value) {
        if (typeof item !== 'string') return fail(def);
        const known =
          (allowed === null || allowed.includes(item)) && (pattern === null || pattern.test(item));
        if (!known || def.never?.includes(item)) {
          if (lenient && allowed !== null) continue;
          return fail(def);
        }
        if (!kept.includes(item)) kept.push(item);
        if (kept.length > def.maxItems) return fail(def);
      }
      return kept;
    }
  }
}

/** The definition of a key, or SettingsError naming it. */
export function definitionOf(key: string): SettingDefinition {
  const def = settingOf(key);
  if (!def) throw new SettingsError(`unknown setting ${key} (vitrine settings lists them)`);
  return def;
}

/** Checks a SettingsPatch from a request; throws SettingsError naming the first bad field. */
export function parseSettingsPatch(body: unknown): SettingsPatch {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new SettingsError('expected a JSON object of settings');
  }
  const patch: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) {
    patch[key] = checkSetting(definitionOf(key), value);
  }
  return patch as SettingsPatch;
}

/** The keys a reset names, checked; null for every setting. */
export function parseResetKeys(body: unknown): string[] | null {
  if (body === null || body === undefined) return null;
  if (typeof body !== 'object' || Array.isArray(body)) {
    throw new SettingsError('expected a JSON object: { "keys": [...] }, or none for every setting');
  }
  const keys = (body as { keys?: unknown }).keys;
  if (keys === undefined) return null;
  if (!Array.isArray(keys) || keys.some((k) => typeof k !== 'string')) {
    throw new SettingsError('keys: a list of setting keys');
  }
  return keys.map((k: string) => definitionOf(k).key);
}

/**
 * A value typed on the command line, as the setting's type: a number, true or false (also
 * on, off, yes, no), null where a number may be null, a list as comma-separated items or a JSON
 * array. Throws SettingsError naming what it takes.
 */
export function parseSettingText(def: SettingDefinition, text: string): unknown {
  const raw = text.trim();
  switch (def.type) {
    case 'choice':
    case 'text':
      return checkSetting(def, def.type === 'text' ? text : raw);
    case 'boolean': {
      const word = raw.toLowerCase();
      if (['true', 'on', 'yes', '1'].includes(word)) return true;
      if (['false', 'off', 'no', '0'].includes(word)) return false;
      return fail(def);
    }
    case 'number':
      if (def.nullable !== undefined && ['null', 'none', 'off'].includes(raw.toLowerCase())) {
        return null;
      }
      return raw === '' || Number.isNaN(Number(raw)) ? fail(def) : checkSetting(def, Number(raw));
    case 'list': {
      if (raw.startsWith('[')) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(raw);
        } catch {
          return fail(def);
        }
        return checkSetting(def, parsed);
      }
      const items = raw
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s !== '');
      return checkSetting(def, items);
    }
  }
}

/** A value as the command line takes it back: a list comma-separated, null as null. */
export function settingText(value: unknown): string {
  if (Array.isArray(value)) return value.join(',');
  if (value === null || value === undefined) return 'null';
  return String(value);
}

export function getSettings(db: Db): AppSettings {
  const settings: Record<string, unknown> = Object.fromEntries(
    READ.map((s) => [s.key, copy(s.default)]),
  );
  const rows = db.select().from(t.settings).where(inArray(t.settings.key, READ_KEYS)).all();
  for (const row of rows) {
    const def = row.key === DAEMON_NOTIFIES.key ? DAEMON_NOTIFIES : settingOf(row.key);
    if (!def) continue;
    try {
      settings[def.key] = checkSetting(def, JSON.parse(row.value), true);
    } catch {
      // a stored value that no longer fits: the default stands
    }
  }
  return settings as unknown as AppSettings;
}

function put(db: Db, key: string, value: unknown): void {
  const row = { key, value: JSON.stringify(value), updatedAt: Date.now() };
  db.insert(t.settings)
    .values(row)
    .onConflictDoUpdate({
      target: t.settings.key,
      set: { value: row.value, updatedAt: row.updatedAt },
    })
    .run();
}

/**
 * Whether the session daemon may notify. A daemon of any build reads it from the store at each
 * notice, so this silences a running one, and lets it speak again, without a word to it.
 */
export function letDaemonNotify(db: Db, may: boolean): void {
  if (getSettings(db).sessionNotifications !== may) put(db, DAEMON_NOTIFIES.key, may);
}

/** The never-run list where the hook before every shell command reads it, as the setting has it. */
export const followNeverRun = (db: Db): void => writeNeverRun(getSettings(db).neverRun ?? []);

/** Stores the given settings (already checked) and returns all of them. */
export function setSettings(db: Db, patch: SettingsPatch): AppSettings {
  atomic(db, () => {
    if (patch.panelShortcut !== undefined || patch.captureShortcut !== undefined) {
      const { panelShortcut, captureShortcut } = { ...getSettings(db), ...patch };
      const same = sameShortcut(panelShortcut, captureShortcut);
      if (same) throw new SettingsError(same);
    }
    for (const key of KEYS) if (patch[key] !== undefined) put(db, key, patch[key]);
    // The daemon follows the owner's switch with no server running too; one that runs then says
    // whether the desktop app notifies in its place (src/server/desktop-lease.ts).
    if (patch.systemNotifications !== undefined) letDaemonNotify(db, patch.systemNotifications);
  });
  if (patch.neverRun !== undefined) followNeverRun(db);
  return getSettings(db);
}

/** Puts the named settings (null: every setting) back to their defaults; returns all of them. */
export function resetSettings(db: Db, keys: readonly string[] | null): AppSettings {
  const chosen = keys === null ? KEYS : KEYS.filter((k) => keys.includes(k));
  atomic(db, () => {
    if (chosen.length > 0) db.delete(t.settings).where(inArray(t.settings.key, chosen)).run();
    if (chosen.includes('systemNotifications')) {
      letDaemonNotify(db, DEFAULT_SETTINGS.systemNotifications !== false);
    }
  });
  if (chosen.includes('neverRun')) followNeverRun(db);
  return getSettings(db);
}
