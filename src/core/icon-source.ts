// Where icons' drawings come from: the Iconify sets Vitrine offers (ICON_SETS), each fetched once,
// whole, from an npm CDN (esm.sh by default: `@iconify-json/<set>@1/icons.json`, a versioned file
// that never changes) when an icon or a search first needs it, checked (every body through
// cleanBody) and kept in the data folder (below), with the set's names for search in
// `<set>.names`. After that nothing leaves the machine for that set. A request carries
// the set's name and nothing else. It has a deadline and fails soft: a set that cannot be fetched
// is tried again after a while, and its icons draw the default mark meanwhile. With fetching
// turned off (the iconFetch setting) only what is kept draws. The command and the server share
// the folder. docs/icons.md.
//
// A set is kept in shards, `<home>/icons/<set>/<c>.json.gz` for the names starting with c, so
// drawing a row's icons reads a few small files rather than whole sets of several megabytes.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ICON_SETS, iconName } from '../shared/icon-sets.ts';
import { rankNames } from './icon-search.ts';
import { cleanBody } from './icon-svg.ts';
import { homeDir } from './paths.ts';
import type { FetchLike } from './providers/http.ts';

export interface IconData {
  /** The SVG's content, checked. */
  body: string;
  width: number;
  height: number;
}

/** One set, or one shard of it, as kept: its drawings checked, its aliases. */
interface KeptSet {
  prefix: string;
  width: number;
  height: number;
  icons: Record<string, { body: string; width?: number; height?: number }>;
  aliases: Record<string, { parent: string; hFlip?: boolean; vFlip?: boolean; rotate?: number }>;
}

export const iconsDir = () => join(homeDir(), 'icons');
/** $VITRINE_ICON_CDN (a test's fake CDN), else esm.sh. */
export const iconCdn = () => (process.env.VITRINE_ICON_CDN || 'https://esm.sh').replace(/\/+$/, '');
export const setUrl = (cdn: string, prefix: string) =>
  `${cdn}/@iconify-json/${prefix}@1/icons.json?raw`;

/** A set's file is at most this large (the offered sets' largest is about 6.5 MB). */
const DOWNLOAD_MAX = 32 * 1024 * 1024;
const TIMEOUT_MS = 30_000;
/** A set that could not be fetched is not asked for again until this long has passed. */
const RETRY_MS = 5 * 60_000;
/** Shards held in memory, the most recently used last: each a few to a few hundred kB. */
const KEEP_SHARDS = 48;
const KEEP_BODIES = 5000;
/** The shard of a name: its first character. */
const shardOf = (name: string) => name.charAt(0);

export interface IconSourceOptions {
  dir?: string;
  cdn?: string;
  fetch?: FetchLike;
  timeoutMs?: number;
  /** Whether a set not kept yet may be fetched (the iconFetch setting). */
  allowed?: () => boolean;
  now?: () => number;
}

export interface SearchResult {
  names: string[];
  /** Sets whose names were searched, of `sets` asked. */
  searched: number;
  sets: number;
}

const num = (v: unknown, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 4096 ? v : fallback;
const record = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

/** A downloaded set, checked: null when it is not the set asked for. */
export function keptSet(prefix: string, raw: unknown): KeptSet | null {
  const set = record(raw);
  const icons = record(set?.icons);
  if (!set || set.prefix !== prefix || !icons) return null;
  const width = num(set.width, 16);
  const height = num(set.height, 16);
  const kept: KeptSet = { prefix, width, height, icons: {}, aliases: {} };
  for (const [name, value] of Object.entries(icons)) {
    const icon = record(value);
    if (!icon || typeof icon.body !== 'string' || icon.hidden === true) continue;
    if (!iconName(`${prefix}:${name}`)) continue;
    const body = cleanBody(icon.body);
    if (body === null) continue;
    kept.icons[name] = {
      body,
      ...(icon.width !== undefined ? { width: num(icon.width, width) } : {}),
      ...(icon.height !== undefined ? { height: num(icon.height, height) } : {}),
    };
  }
  for (const [name, value] of Object.entries(record(set.aliases) ?? {})) {
    const alias = record(value);
    if (!alias || typeof alias.parent !== 'string' || !iconName(`${prefix}:${name}`)) continue;
    kept.aliases[name] = {
      parent: alias.parent,
      ...(alias.hFlip === true ? { hFlip: true } : {}),
      ...(alias.vFlip === true ? { vFlip: true } : {}),
      ...(typeof alias.rotate === 'number' ? { rotate: alias.rotate % 4 } : {}),
    };
  }
  return Object.keys(kept.icons).length > 0 ? kept : null;
}

/**
 * An icon of a kept set, an alias followed to its drawing (turned or flipped as it says); `shard`
 * reads the part of the set that holds a name.
 */
function drawing(shard: (name: string) => KeptSet | null, name: string): IconData | null {
  let set = shard(name);
  let alias = set?.aliases[name];
  let icon = set?.icons[name];
  for (let hops = 0; set && !icon && alias && hops < 4; hops++) {
    const parent: string = alias.parent;
    set = shard(parent);
    icon = set?.icons[parent];
    if (!icon) alias = set?.aliases[parent];
  }
  if (!icon || !set) return null;
  const width = icon.width ?? set.width;
  const height = icon.height ?? set.height;
  const turns: string[] = [];
  if (alias?.hFlip) turns.push(`translate(${width} 0) scale(-1 1)`);
  if (alias?.vFlip) turns.push(`translate(0 ${height}) scale(1 -1)`);
  if (alias?.rotate) turns.push(`rotate(${alias.rotate * 90} ${width / 2} ${height / 2})`);
  const body = turns.length > 0 ? `<g transform="${turns.join(' ')}">${icon.body}</g>` : icon.body;
  return { body, width, height };
}

export class IconSource {
  readonly #dir: string;
  readonly #cdn: string;
  readonly #fetch: FetchLike;
  readonly #timeoutMs: number;
  readonly #allowed: () => boolean;
  readonly #now: () => number;
  /** Parsed shards by `set/c`, the most recently used last. */
  readonly #shards = new Map<string, KeptSet>();
  readonly #names = new Map<string, string[]>();
  readonly #bodies = new Map<string, IconData | null>();
  readonly #fetching = new Map<string, Promise<boolean>>();
  readonly #failedAt = new Map<string, number>();
  /** Requests made, for tests. */
  requests = 0;

  constructor(options: IconSourceOptions = {}) {
    this.#dir = options.dir ?? iconsDir();
    this.#cdn = options.cdn ?? iconCdn();
    this.#fetch = options.fetch ?? fetch;
    this.#timeoutMs = options.timeoutMs ?? TIMEOUT_MS;
    this.#allowed = options.allowed ?? (() => true);
    this.#now = options.now ?? Date.now;
  }

  #namesFile = (prefix: string) => join(this.#dir, `${prefix}.names`);
  #shardFile = (prefix: string, c: string) => join(this.#dir, prefix, `${c}.json.gz`);

  /** Whether the set is kept in the data folder. */
  kept(prefix: string): boolean {
    return this.#names.has(prefix) || existsSync(this.#namesFile(prefix));
  }

  /**
   * Fetches a set not kept yet, once at a time, unless fetching is off or it failed lately; true
   * once it is kept.
   */
  fetchSet(prefix: string): Promise<boolean> {
    if (this.kept(prefix)) return Promise.resolve(true);
    const going = this.#fetching.get(prefix);
    if (going) return going;
    const failed = this.#failedAt.get(prefix);
    if (!this.#allowed() || (failed !== undefined && this.#now() - failed < RETRY_MS)) {
      return Promise.resolve(false);
    }
    const run = this.#download(prefix)
      .catch(() => false)
      .then((ok) => {
        if (!ok) this.#failedAt.set(prefix, this.#now());
        this.#fetching.delete(prefix);
        return ok;
      });
    this.#fetching.set(prefix, run);
    return run;
  }

  async #download(prefix: string): Promise<boolean> {
    this.requests++;
    const res = await this.#fetch(setUrl(this.#cdn, prefix), {
      headers: { Accept: 'application/json', 'User-Agent': 'vitrine' },
      redirect: 'follow',
      signal: AbortSignal.timeout(this.#timeoutMs),
    });
    const size = Number(res.headers.get('content-length') ?? 0);
    if (!res.ok || size > DOWNLOAD_MAX) {
      await res.body?.cancel();
      return false;
    }
    const text = await res.text();
    if (text.length > DOWNLOAD_MAX) return false;
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return false;
    }
    const set = keptSet(prefix, parsed);
    if (!set) return false;
    // Each shard written beside, then moved: the command and the server may fetch a set at once.
    // The names go last: they say the set is kept.
    const tmp = `.${process.pid}-${Math.random().toString(36).slice(2)}`;
    const shards = new Map<string, KeptSet>();
    const part = (name: string) => {
      const c = shardOf(name);
      let shard = shards.get(c);
      if (!shard) {
        shard = { prefix, width: set.width, height: set.height, icons: {}, aliases: {} };
        shards.set(c, shard);
      }
      return shard;
    };
    for (const [name, icon] of Object.entries(set.icons)) part(name).icons[name] = icon;
    for (const [name, alias] of Object.entries(set.aliases)) part(name).aliases[name] = alias;
    mkdirSync(join(this.#dir, prefix), { recursive: true });
    for (const [c, shard] of shards) {
      const file = this.#shardFile(prefix, c);
      writeFileSync(file + tmp, Bun.gzipSync(new TextEncoder().encode(JSON.stringify(shard))));
      renameSync(file + tmp, file);
    }
    const names = this.#namesFile(prefix);
    writeFileSync(names + tmp, Object.keys(set.icons).join('\n'));
    renameSync(names + tmp, names);
    this.#names.set(prefix, Object.keys(set.icons));
    return true;
  }

  /**
   * The shard of a kept set that holds a name, read from the data folder when it is not in memory
   * (as written: it was checked when it came); null when there is none.
   */
  #shard(prefix: string, name: string): KeptSet | null {
    const key = `${prefix}/${shardOf(name)}`;
    let shard = this.#shards.get(key);
    if (!shard) {
      try {
        const zipped = readFileSync(this.#shardFile(prefix, shardOf(name)));
        const raw: unknown = JSON.parse(new TextDecoder().decode(Bun.gunzipSync(zipped)));
        const kept = record(raw);
        if (!kept || !record(kept.icons) || !record(kept.aliases)) return null;
        shard = raw as KeptSet;
      } catch {
        return null;
      }
    }
    this.#shards.delete(key);
    this.#shards.set(key, shard);
    while (this.#shards.size > KEEP_SHARDS) {
      const oldest = this.#shards.keys().next().value;
      if (oldest === undefined) break;
      this.#shards.delete(oldest);
    }
    return shard;
  }

  /** A kept set's names, for search; null when the set is not kept. */
  names(prefix: string): string[] | null {
    const held = this.#names.get(prefix);
    if (held) return held;
    try {
      const names = readFileSync(this.#namesFile(prefix), 'utf8').split('\n').filter(Boolean);
      this.#names.set(prefix, names);
      return names;
    } catch {
      return null;
    }
  }

  /**
   * The drawings of these names, from kept sets, fetching sets not kept yet for up to `waitMs`.
   * A name whose set cannot be had, or that its set does not hold, is null; `pending` names the
   * ones whose set is still on its way.
   */
  async icons(
    names: readonly string[],
    waitMs = 0,
  ): Promise<{ icons: Map<string, IconData | null>; pending: string[] }> {
    const valid = names.map((n) => ({ full: n, parsed: iconName(n) }));
    const prefixes = [
      ...new Set(
        valid.flatMap((v) => (v.parsed && !this.#bodies.has(v.full) ? [v.parsed.prefix] : [])),
      ),
    ];
    const missing = prefixes.filter((p) => !this.kept(p));
    if (missing.length > 0) await within(Promise.all(missing.map((p) => this.fetchSet(p))), waitMs);
    const icons = new Map<string, IconData | null>();
    const pending: string[] = [];
    for (const { full, parsed } of valid) {
      if (!parsed) {
        icons.set(full, null);
        continue;
      }
      if (this.#bodies.has(full)) {
        icons.set(full, this.#bodies.get(full) ?? null);
        continue;
      }
      if (!this.kept(parsed.prefix)) {
        icons.set(full, null);
        if (this.#fetching.has(parsed.prefix)) pending.push(full);
        continue;
      }
      const found = drawing((n) => this.#shard(parsed.prefix, n), parsed.name);
      if (this.#bodies.size >= KEEP_BODIES) this.#bodies.clear();
      this.#bodies.set(full, found);
      icons.set(full, found);
    }
    return { icons, pending };
  }

  /** Whether the icon exists: null when its set cannot be had to tell. */
  async exists(name: string, waitMs: number): Promise<boolean | null> {
    const parsed = iconName(name);
    if (!parsed) return false;
    const { icons } = await this.icons([name], waitMs);
    if (icons.get(name)) return true;
    return this.kept(parsed.prefix) ? false : null;
  }

  /**
   * Icons whose names match the words, over the sets asked (every offered set by default) in
   * their rank: those not kept yet are fetched, waited for up to `waitMs`, and searched once here.
   */
  async search(
    query: string,
    { limit = 48, prefixes = ICON_SETS.map((s) => s.prefix), waitMs = 0 } = {},
  ): Promise<SearchResult> {
    const missing = prefixes.filter((p) => !this.kept(p));
    if (missing.length > 0) {
      await within(Promise.all(missing.map((p) => this.fetchSet(p))), waitMs);
    }
    const sets = prefixes.flatMap((prefix) => {
      const names = this.names(prefix);
      return names ? [{ prefix, names }] : [];
    });
    return { names: rankNames(sets, query, limit), searched: sets.length, sets: prefixes.length };
  }

  /** Whether a set is on its way now. */
  fetching(prefix: string): boolean {
    return this.#fetching.has(prefix);
  }
}

/** Waits for the promise at most `ms`; what is still going carries on. */
async function within(promise: Promise<unknown>, ms: number): Promise<void> {
  if (ms <= 0) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    promise,
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, ms);
    }),
  ]);
  clearTimeout(timer);
}
