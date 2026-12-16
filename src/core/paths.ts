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

/** Where the database and files live. */
export function homeDir(): string {
  return resolve(process.env.VITRINE_HOME || join(rootDir(), 'data'));
}

export const filesDir = () => join(homeDir(), 'files');
export const dbPath = () => join(homeDir(), 'vitrine.db');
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

/** The address a person opens, as printed after every command. */
export function baseUrl(): string {
  const explicit = process.env.VITRINE_URL || config().url;
  if (explicit) return explicit.replace(/\/+$/, '');
  const host = listenHost();
  const shown = host === '127.0.0.1' || host === '0.0.0.0' ? 'localhost' : host;
  return `http://${shown}:${listenPort()}`;
}

export const sessionUrl = (id: string) => `${baseUrl()}/s/${id}`;
