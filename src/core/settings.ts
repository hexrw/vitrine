// The owner's app settings: one row per key, the value as JSON. Reading fills
// in defaults and ignores stored values that no longer fit.
import { inArray } from 'drizzle-orm';
import type { AppSettings, Density, SettingsPatch, Theme } from '../shared/types.ts';
import { atomic, type Db } from './db.ts';
import * as t from './schema.ts';

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'system',
  density: 'comfortable',
  defaultView: 'board',
  hiddenProjects: [],
  trashRetentionDays: 30,
  videoRetentionDays: null,
  sessionNotifications: true,
  sessionEagerResume: 0,
  todoExpiryDays: 30,
  skillsTrashDays: 30,
};

/** Bad input: the message says what to fix. */
export class SettingsError extends Error {}

const THEMES: readonly Theme[] = ['system', 'light', 'dark'];
const DENSITIES: readonly Density[] = ['comfortable', 'compact'];

type Check<K extends keyof AppSettings> = (value: unknown) => AppSettings[K];

const fail = (message: string): never => {
  throw new SettingsError(message);
};

const CHECKS: { [K in keyof AppSettings]-?: Check<K> } = {
  theme: (v) => THEMES.find((x) => x === v) ?? fail(`theme: one of ${THEMES.join(', ')}`),
  density: (v) => DENSITIES.find((x) => x === v) ?? fail(`density: one of ${DENSITIES.join(', ')}`),
  defaultView: (v) =>
    typeof v === 'string' && /^[a-z][a-z0-9-]{0,31}$/.test(v)
      ? v
      : fail('defaultView: a lowercase word, such as board'),
  hiddenProjects: (v) => {
    if (!Array.isArray(v) || v.length > 1000) return fail('hiddenProjects: a list of project ids');
    const ids = v.map((id) =>
      typeof id === 'string' && id.length > 0 && id.length <= 64
        ? id
        : fail('hiddenProjects: a list of project ids'),
    );
    return [...new Set(ids)];
  },
  trashRetentionDays: (v) =>
    typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 3650
      ? v
      : fail('trashRetentionDays: a whole number of days from 1 to 3650'),
  videoRetentionDays: (v) =>
    v === null || (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 3650)
      ? v
      : fail('videoRetentionDays: null (keep videos) or a whole number of days from 1 to 3650'),
  sessionNotifications: (v) =>
    typeof v === 'boolean' ? v : fail('sessionNotifications: true or false'),
  sessionEagerResume: (v) =>
    typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 10
      ? v
      : fail('sessionEagerResume: a whole number of sessions from 0 to 10'),
  todoExpiryDays: (v) =>
    typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 3650
      ? v
      : fail('todoExpiryDays: a whole number of days from 1 to 3650'),
  skillsTrashDays: (v) =>
    typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 3650
      ? v
      : fail('skillsTrashDays: a whole number of days from 1 to 3650'),
};

const KEYS = Object.keys(DEFAULT_SETTINGS) as (keyof AppSettings)[];

/** One setting checked, as a patch of that key alone; throws SettingsError. */
function checked(key: keyof AppSettings, value: unknown): SettingsPatch {
  switch (key) {
    case 'theme':
      return { theme: CHECKS.theme(value) };
    case 'density':
      return { density: CHECKS.density(value) };
    case 'defaultView':
      return { defaultView: CHECKS.defaultView(value) };
    case 'hiddenProjects':
      return { hiddenProjects: CHECKS.hiddenProjects(value) };
    case 'trashRetentionDays':
      return { trashRetentionDays: CHECKS.trashRetentionDays(value) };
    case 'videoRetentionDays':
      return { videoRetentionDays: CHECKS.videoRetentionDays(value) };
    case 'sessionNotifications':
      return { sessionNotifications: CHECKS.sessionNotifications(value) };
    case 'sessionEagerResume':
      return { sessionEagerResume: CHECKS.sessionEagerResume(value) };
    case 'todoExpiryDays':
      return { todoExpiryDays: CHECKS.todoExpiryDays(value) };
    case 'skillsTrashDays':
      return { skillsTrashDays: CHECKS.skillsTrashDays(value) };
  }
}

function assign(into: SettingsPatch, key: keyof AppSettings, value: unknown): void {
  Object.assign(into, checked(key, value));
}

/** Checks a SettingsPatch from a request; throws SettingsError naming the first bad field. */
export function parseSettingsPatch(body: unknown): SettingsPatch {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new SettingsError('expected a JSON object of settings');
  }
  const patch: SettingsPatch = {};
  for (const [key, value] of Object.entries(body)) {
    const known = KEYS.find((k) => k === key);
    if (!known) throw new SettingsError(`unknown setting ${key}`);
    assign(patch, known, value);
  }
  return patch;
}

export function getSettings(db: Db): AppSettings {
  const settings: AppSettings = { ...DEFAULT_SETTINGS, hiddenProjects: [] };
  const rows = db.select().from(t.settings).where(inArray(t.settings.key, KEYS)).all();
  for (const row of rows) {
    const key = KEYS.find((k) => k === row.key);
    if (!key) continue;
    try {
      assign(settings, key, JSON.parse(row.value));
    } catch {
      // a stored value that no longer fits: the default stands
    }
  }
  return settings;
}

/** Stores the given settings (already checked) and returns all of them. */
export function setSettings(db: Db, patch: SettingsPatch): AppSettings {
  atomic(db, () => {
    const now = Date.now();
    for (const key of KEYS) {
      if (patch[key] === undefined) continue;
      const row = { key, value: JSON.stringify(patch[key]), updatedAt: now };
      db.insert(t.settings)
        .values(row)
        .onConflictDoUpdate({ target: t.settings.key, set: { value: row.value, updatedAt: now } })
        .run();
    }
  });
  return getSettings(db);
}
