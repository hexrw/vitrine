// What scripts/release.ts works out before it builds and packs: the files of an archive, the SDK the
// lockfile pins, the notes, the licences of what the program and the page bundle, the checksums and
// the command that publishes. Pure but for reading packages: tests/release.test.ts.
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { digits, isVersion, PLATFORMS, type Platform, type Release } from '../src/core/release.ts';

export const SDK = '@anthropic-ai/claude-agent-sdk';
export const REPOSITORY = 'hexrw/vitrine';

/** What stands in every archive as it is in git, beside the program (dist/) and the page (web/dist). */
export const ARCHIVED = [
  'install.sh',
  'instructions.md',
  'instructions-short.md',
  'instructions-outside.md',
  'instructions-subagent.md',
  'src/hooks/instructions.ts', // install.sh finds an old block in CLAUDE.md through it
  'guide',
  'skills',
  'capture',
  'CHANGELOG.md',
  'LICENSE',
  'THIRD-PARTY-NOTICES.md',
] as const;

/** Words the SDK's own code has and Vitrine's has not: a program that holds one has the SDK inside. */
export const SDK_MARKS = [
  'CLAUDE_AGENT_SDK_VERSION',
  'Query closed before response received',
] as const;

export interface ReleaseOptions {
  version: string | null;
  platforms: readonly Platform[];
  /** Leave the Claude Agent SDK inside the program. */
  withSdk: boolean;
  dryRun: boolean;
}

export function readOptions(argv: readonly string[]): ReleaseOptions {
  const o: { -readonly [K in keyof ReleaseOptions]: ReleaseOptions[K] } = {
    version: null,
    platforms: PLATFORMS,
    withSdk: false,
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    if (arg === '--dry-run') o.dryRun = true;
    else if (arg === '--with-sdk') o.withSdk = true;
    else if (arg === '--only') {
      const names = (argv[++i] ?? '').split(',').filter(Boolean);
      const unknown = names.find((name) => !PLATFORMS.some((p) => p.id === name));
      if (unknown !== undefined || names.length === 0) {
        throw new Error(`--only takes ${PLATFORMS.map((p) => p.id).join(', ')}`);
      }
      o.platforms = PLATFORMS.filter((p) => names.includes(p.id));
    } else if (arg.startsWith('-')) throw new Error(`unknown option ${arg}`);
    else if (o.version !== null || !isVersion(arg)) throw new Error(`not a version: ${arg}`);
    else o.version = arg;
  }
  return o;
}

export const folderName = (version: string): string => `vitrine-${version}`;
export const archiveName = (version: string, platform: string): string =>
  `${folderName(version)}-${platform}.tar.gz`;

/** The SDK's version and where its package is, from bun.lock. */
export function lockedSdk(lock: string): { version: string; url: string; sha512: string } {
  const line = lock.split('\n').find((l) => l.trim().startsWith(`"${SDK}": ["${SDK}@`));
  const version = line?.match(/claude-agent-sdk@(\d+\.\d+\.\d+)"/)?.[1];
  const integrity = line?.match(/"(sha512-[^"]+)"\]/)?.[1];
  if (!version || !integrity) throw new Error(`bun.lock names no ${SDK} with its checksum`);
  return {
    version,
    url: `https://registry.npmjs.org/${SDK}/-/claude-agent-sdk-${version}.tgz`,
    sha512: digits(integrity),
  };
}

/** What an archive's `.release` says. */
export function releaseFor(
  platform: Platform,
  of: { version: string; commit: string; lock: string; withSdk: boolean },
): Release {
  const { version: sdk, url, sha512 } = lockedSdk(of.lock);
  return {
    version: of.version,
    commit: of.commit,
    platform: platform.id,
    sdk,
    fetch: of.withSdk ? null : { url, sha512 },
  };
}

/** The changelog's section of a version, without its heading; null when it has none. */
export function notesOf(changelog: string, version: string): string | null {
  const lines = changelog.split('\n');
  const start = lines.indexOf(`## ${version}`);
  if (start < 0) return null;
  const end = lines.findIndex((line, i) => i > start && line.startsWith('## '));
  return lines
    .slice(start + 1, end < 0 ? undefined : end)
    .join('\n')
    .trim();
}

/** The page's text on GitHub: the notes, then how to install this release. */
export const releasePage = (notes: string, line: string): string =>
  `${notes}\n\nInstall or update, on macOS or Linux: \`${line}\`. What it does, and another way: https://vitrine.hexrw.com/guide/start/install-update-remove/\n`;

/** SHA256SUMS, as \`sha256sum\` writes it and get.sh reads it. */
export const sumsText = (sums: readonly { name: string; sha256: string }[]): string =>
  sums.map(({ name, sha256 }) => `${sha256}  ${name}\n`).join('');

/** How tar packs without the packer's own name, number or macOS' extra files in the archive. */
export const tarArgs = (gnu: boolean, file: string, from: string, folder: string): string[] => [
  'tar',
  ...(gnu
    ? ['--owner=0', '--group=0', '--numeric-owner']
    : ['--uid', '0', '--gid', '0', '--uname', '', '--gname', '']),
  '-czf',
  file,
  '-C',
  from,
  folder,
];

/** The command that publishes; nothing here runs it. gh uploads to a draft and publishes that. */
export function publishCommand(version: string, commit: string, folder: string): string {
  const quote = (word: string) => `'${word.replaceAll("'", "'\\''")}'`;
  return [
    `cd ${quote(folder)} && gh release create v${version} --repo ${REPOSITORY} --target ${commit}`,
    `--title 'Vitrine ${version}' --notes-file notes.md SHA256SUMS ${folderName(version)}-*.tar.gz`,
  ].join(' ');
}

// What the program and the page bundle, with their licences

export interface BundledPackage {
  name: string;
  version: string;
  licence: string;
  /** The texts of its licence files; none when the package brings none. */
  texts: string[];
}

interface PackageJson {
  name?: string;
  version?: string;
  license?: string | { type?: string };
  dependencies?: Record<string, string>;
}

const readPackage = (folder: string) =>
  JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as PackageJson;

/** The folder a package gets its dependency from: the nearest node_modules above it. */
function packageFolder(from: string, name: string): string | null {
  for (let at = from; ; at = dirname(at)) {
    const folder = join(at, 'node_modules', name);
    if (existsSync(join(folder, 'package.json'))) return realpathSync(folder);
    if (at === dirname(at)) return null;
  }
}

/**
 * The packages `root` depends on, and theirs, by name; `without` are left out with what only they
 * need. Some are only used while building: a licence too many harms nobody, one too few does.
 */
export function bundledPackages(root: string, without: ReadonlySet<string>): BundledPackage[] {
  const found = new Map<string, BundledPackage>();
  const visit = (from: string) => {
    for (const name of Object.keys(readPackage(from).dependencies ?? {})) {
      if (without.has(name)) continue;
      const folder = packageFolder(from, name);
      if (!folder) throw new Error(`${name} is not installed: run bun install in ${root}`);
      const pkg = readPackage(folder);
      const key = `${name}@${pkg.version}`;
      if (found.has(key)) continue;
      const licence = typeof pkg.license === 'string' ? pkg.license : pkg.license?.type;
      found.set(key, {
        name,
        version: pkg.version ?? '',
        licence: licence ?? 'not named in its package.json',
        texts: readdirSync(folder)
          .filter((file) => /^(licen[cs]e|copying|notice)([.-]|$)/i.test(file))
          .sort()
          .map((file) => readFileSync(join(folder, file), 'utf8').trim()),
      });
      visit(folder);
    }
  };
  visit(root);
  return [...found.values()];
}

/** PACKAGE-LICENCES.txt: what the finished program and page hold of others, each with its licence. */
export function licencesText(packages: readonly BundledPackage[], bun: string): string {
  const byName = new Map(packages.map((p) => [`${p.name}@${p.version}`, p]));
  const sorted = [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
  const rule = '-'.repeat(78);
  return [
    'The finished program and page of this release hold code from these packages, each under its own',
    "licence. Vitrine's own licence is in LICENSE; the parts of its sources that come from others are",
    'in THIRD-PARTY-NOTICES.md.',
    '',
    `The program runs on Bun ${bun}, which is inside it. Bun is MIT-licensed and statically links`,
    'JavaScriptCore (and WebKit), which is LGPL-2 licensed. Its sources, the licences of all its parts',
    'and how to relink it: https://bun.com/docs/project/license, https://github.com/oven-sh/bun and',
    'https://github.com/oven-sh/webkit. Vitrine’s own sources, from which the program can be built with',
    `another Bun: https://github.com/${REPOSITORY}.`,
    '',
    ...sorted.flatMap((p) => [
      rule,
      `${p.name} ${p.version} (${p.licence})`,
      rule,
      '',
      ...(p.texts.length > 0 ? p.texts : ['The package brings no licence file.']),
      '',
    ]),
  ].join('\n');
}
