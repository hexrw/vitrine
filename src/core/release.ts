// A release: the finished program in an archive, which scripts/release packs and get.sh unpacks into
// ~/.vitrine/versions/<version>/ (docs/releasing.md, "A release"). A file `.release` beside its
// install.sh makes a folder one: `key=value` lines, which install.sh reads too. Here: what that file
// says, the platforms an archive is made for, and doctor's line on which kind of install this is.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const RELEASE_FILE = '.release';

/** The one line that installs the newest release, and updates one (README.md, "Install"). */
export const INSTALL_LINE =
  'curl -fsSL https://raw.githubusercontent.com/hexrw/vitrine/main/get.sh | sh';

/** What an archive is made for: its name there, as get.sh works it out, and Bun's for the build. */
export const PLATFORMS = [
  { id: 'darwin-arm64', target: 'bun-darwin-arm64', words: 'a Mac with Apple silicon' },
  { id: 'darwin-x64', target: 'bun-darwin-x64', words: 'a Mac with an Intel processor' },
  { id: 'linux-arm64', target: 'bun-linux-arm64', words: 'Linux on ARM, 64 bit' },
  // The baseline build also starts on processors without AVX2, as older home servers have.
  { id: 'linux-x64', target: 'bun-linux-x64-baseline', words: 'Linux on Intel or AMD, 64 bit' },
] as const;
export type Platform = (typeof PLATFORMS)[number];

/** The platform of a machine by Node's names for it, or null: there is no archive for it. */
export const platformOf = (os: string, arch: string): Platform | null =>
  PLATFORMS.find((p) => p.id === `${os}-${arch}`) ?? null;

export interface Release {
  /** Three numbers, as in package.json. */
  version: string;
  /** The short commit it was built from. */
  commit: string;
  platform: string;
  /** The Claude Agent SDK's version the program works with. */
  sdk: string;
  /** Where the install fetches that SDK, and its checksum; null when the program has it inside. */
  fetch: { url: string; sha512: string } | null;
}

/** Whether `version` is one a release may have. It becomes part of a path and an address. */
export const isVersion = (version: string): boolean => /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(version);

export function releaseText(r: Release): string {
  const lines = [
    `version=${r.version}`,
    `commit=${r.commit}`,
    `platform=${r.platform}`,
    `sdk=${r.sdk}`,
  ];
  if (r.fetch) lines.push(`sdk-url=${r.fetch.url}`, `sdk-sha512=${r.fetch.sha512}`);
  return `${lines.join('\n')}\n`;
}

/** What a `.release` file says, or null when it is not one. */
export function readRelease(text: string): Release | null {
  const said = new Map(
    text.split('\n').flatMap((line): [string, string][] => {
      const at = line.indexOf('=');
      return at > 0 ? [[line.slice(0, at), line.slice(at + 1).trim()]] : [];
    }),
  );
  const version = said.get('version') ?? '';
  const platform = said.get('platform') ?? '';
  if (!isVersion(version) || !platform) return null;
  const url = said.get('sdk-url');
  const sha512 = said.get('sdk-sha512');
  return {
    version,
    commit: said.get('commit') ?? '',
    platform,
    sdk: said.get('sdk') ?? '',
    fetch: url && sha512 ? { url, sha512 } : null,
  };
}

/** The release that lives in `root`, or null: a checkout, or any other folder. */
export function releaseAt(root: string): Release | null {
  try {
    return readRelease(readFileSync(join(root, RELEASE_FILE), 'utf8'));
  } catch {
    return null;
  }
}

/** Doctor's line on the kind of install. `folder` is where it lives, `head` a checkout's commit. */
export function installKind(folder: string, release: Release | null, head: string | null): string {
  if (release) {
    return `a release, ${release.version} for ${release.platform}, in ${folder}`;
  }
  return head ? `a checkout at ${head}, in ${folder}` : `a folder without git, ${folder}`;
}

/** The checksum a lockfile gives (`sha512-<base64>`) as the digits `shasum -a 512` prints. */
export function digits(integrity: string): string {
  const [kind, sum] = integrity.split('-', 2);
  const hex = kind === 'sha512' && sum ? Buffer.from(sum, 'base64').toString('hex') : '';
  if (hex.length !== 128) throw new Error(`not a sha512 checksum: ${integrity}`);
  return hex;
}
