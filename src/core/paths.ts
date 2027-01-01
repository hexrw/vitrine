import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const compiled = import.meta.dir.startsWith('/$bunfs') || import.meta.dir.startsWith('B:\\~BUN');

/** The Vitrine folder: the repo checkout, or the folder holding dist/vitrine. */
export function rootDir(): string {
  if (process.env.VITRINE_ROOT) return resolve(process.env.VITRINE_ROOT);
  if (compiled) return dirname(dirname(realpathSync(process.execPath)));
  return resolve(import.meta.dir, '../..');
}

/**
 * The folder this very program is in, its links followed once, as it starts. An update of a release
 * points ~/.vitrine/current at another version, which moves rootDir() for what still runs; a file
 * that must fit the running program is looked for here.
 */
const startedIn = compiled ? programFolder() : null;
function programFolder(): string | null {
  try {
    return dirname(dirname(realpathSync(process.execPath)));
  } catch {
    return null;
  }
}
export const programDir = (): string => startedIn ?? rootDir();

/** Where the database and files live. */
export function homeDir(): string {
  return resolve(process.env.VITRINE_HOME || join(rootDir(), 'data'));
}

/** The folders of the data folder the server runs a `claude` of its own in (see sessions.ts). */
export const HELPER_FOLDER = 'vitrine-helper';
export const MASTER_FOLDER = 'vitrine-master';
export const IMPROVE_FOLDER = 'vitrine-improve';
export const serverFolders = (): string[] =>
  [HELPER_FOLDER, MASTER_FOLDER, IMPROVE_FOLDER].map((name) => join(homeDir(), name));

/** A folder with its links followed, or as it is written when it is not there. */
export function realFolder(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path.replace(/\/+$/, '');
  }
}

export const filesDir = () => join(homeDir(), 'files');
export const dbPath = () => join(homeDir(), 'vitrine.db');
/** The copies of the database an update keeps before its schema moves (store-copy.ts). */
export const copiesDir = () => join(homeDir(), 'backups');
export const webDir = () => join(rootDir(), 'web', 'dist');
export const captureRunner = () => join(rootDir(), 'capture', 'run.mjs');
export const claudeDir = () => process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
export const HOST = hostname().split('.')[0] ?? 'localhost';

interface Config {
  host?: string;
  port?: number;
  url?: string;
  allowedHosts?: unknown;
}

/** Settings written by install.sh; the environment wins over the file. */
function config(): Config {
  const file = join(homeDir(), 'config.json');
  if (!existsSync(file)) return {};
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'));
    return data && typeof data === 'object' ? data : {};
  } catch {
    return {};
  }
}

export const listenPort = () => Number(process.env.VITRINE_PORT || config().port || 4747);
export const listenHost = () => process.env.VITRINE_HOST || config().host || '127.0.0.1';

/**
 * More host names the server answers to, as written (src/core/host-names.ts reads them):
 * VITRINE_ALLOWED_HOSTS, separated by commas or spaces, or `allowedHosts` in config.json, a list
 * or such a string. None by default.
 */
export function allowedHostsSetting(): unknown[] {
  const saved = process.env.VITRINE_ALLOWED_HOSTS || config().allowedHosts;
  if (typeof saved === 'string') return saved.split(/[\s,]+/).filter(Boolean);
  return Array.isArray(saved) ? saved : [];
}

/**
 * The address this machine reaches its own server at, never VITRINE_URL: for what the server and
 * the command use themselves (`vitrine doctor`'s and `restore`'s probes, the vault command's
 * calls) and links opened on this machine (the daemon's notifications). Through VITRINE_URL a
 * probe could go out over a tailnet or a proxy and back.
 */
export function localUrl(): string {
  const host = listenHost();
  const shown = host === '127.0.0.1' || host === '0.0.0.0' ? 'localhost' : host;
  return `http://${shown}:${listenPort()}`;
}

/**
 * The address a person opens, perhaps on another device: VITRINE_URL (`url` in config.json), else
 * localUrl(). Printed after every command (`view:`) and in links a session hands on.
 */
export function publicUrl(): string {
  const explicit = process.env.VITRINE_URL || config().url;
  return explicit ? explicit.replace(/\/+$/, '') : localUrl();
}

export const sessionUrl = (id: string) => `${publicUrl()}/s/${id}`;
