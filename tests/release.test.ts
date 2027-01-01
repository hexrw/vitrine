// A release's pure parts (docs/releasing.md, "A release"): what `.release` says, the platforms, what
// scripts/release packs and prints, and where a program built without the Agent SDK finds it. The
// installers themselves: get-script.test.ts and install-release.test.ts.
import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import {
  ARCHIVED,
  archiveName,
  bundledPackages,
  licencesText,
  lockedSdk,
  notesOf,
  publishCommand,
  readOptions,
  releaseFor,
  sumsText,
  tarArgs,
} from '../scripts/release-lib.ts';
import { CliError } from '../src/cli/args.ts';
import { uninstall } from '../src/cli/uninstall.ts';
import { type UpdateIo, update } from '../src/cli/update.ts';
import { sdkApart, sdkFile, sdkFrom, sdkLine } from '../src/core/agent/sdk-module.ts';
import { TEXT_FILES } from '../src/core/instructions/compose.ts';
import {
  digits,
  INSTALL_LINE,
  installKind,
  isVersion,
  PLATFORMS,
  platformOf,
  readRelease,
  releaseAt,
  releaseText,
} from '../src/core/release.ts';

const ROOT = resolve(import.meta.dir, '..');
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');
const TMP = mkdtempSync(join(tmpdir(), 'vitrine-release-'));
afterAll(() => rmSync(TMP, { recursive: true, force: true }));
const write = (path: string, text: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

const RELEASE = {
  version: '0.4.0',
  commit: '1a2b3c4',
  platform: 'linux-x64',
  sdk: '0.3.1',
  fetch: { url: 'https://registry.example/sdk.tgz', sha512: 'ab'.repeat(64) },
};

describe('the release file', () => {
  test('says what was written into it, with the SDK to fetch or without', () => {
    expect(readRelease(releaseText(RELEASE))).toEqual(RELEASE);
    const inside = { ...RELEASE, fetch: null };
    expect(releaseText(inside)).not.toContain('sdk-url');
    expect(readRelease(releaseText(inside))).toEqual(inside);
  });

  test('another file, or a version that is no number, is no release', () => {
    expect(readRelease('')).toBeNull();
    expect(readRelease('version=0.4.0\n')).toBeNull();
    for (const version of ['', '0.4', 'v0.4.0', '../..', '0.4.0-rc1', '0.4.0/x']) {
      expect(isVersion(version)).toBe(false);
      expect(readRelease(`version=${version}\nplatform=linux-x64\n`)).toBeNull();
    }
  });

  test('makes a folder a release; this checkout is none', () => {
    const folder = join(TMP, 'folder');
    write(join(folder, '.release'), releaseText(RELEASE));
    expect(releaseAt(folder)?.version).toBe('0.4.0');
    expect(releaseAt(ROOT)).toBeNull();
  });

  test('doctor names the kind of install and where it lives', () => {
    expect(installKind('/home/me/.vitrine/versions/0.4.0', RELEASE, null)).toBe(
      'a release, 0.4.0 for linux-x64, in /home/me/.vitrine/versions/0.4.0',
    );
    expect(installKind('/home/me/vitrine', null, '1a2b3c4')).toBe(
      'a checkout at 1a2b3c4, in /home/me/vitrine',
    );
    expect(installKind('/home/me/vitrine', null, null)).toBe(
      'a folder without git, /home/me/vitrine',
    );
  });
});

describe('an install from a release', () => {
  const versions = join(TMP, 'home/.vitrine/versions');
  const root = join(versions, '0.4.0');
  write(join(root, '.release'), releaseText(RELEASE));
  write(join(root, 'install.sh'), '');

  test('vitrine update names the line to run again, and asks git and the network nothing', async () => {
    const asked: string[] = [];
    const never = async () => {
      asked.push('asked');
      return null;
    };
    const io = { terminal: true, read: never, act: never, say: () => {} } as unknown as UpdateIo;
    for (const check of [true, false]) {
      const refusal = await update({ root, yes: true, check }, io).catch((error) => error);
      expect(refusal).toBeInstanceOf(CliError);
      expect(refusal.code).toBe(2);
      expect(refusal.message).toContain(`0.4.0, in ${root}`);
      expect(refusal.message).toContain(INSTALL_LINE);
    }
    expect(asked).toEqual([]);
  });

  test('vitrine uninstall says how to delete every version, and where the data is', async () => {
    const data = join(TMP, 'home/.vitrine/data');
    write(join(data, 'vitrine.db'), 'x');
    const said: string[] = [];
    const ran: string[][] = [];
    const code = await uninstall(
      { root, data, yes: true, deleteData: false },
      {
        terminal: false,
        ask: async () => '',
        run: async (argv) => {
          ran.push(argv);
          return 0;
        },
        say: (line) => said.push(line),
      },
    );
    expect(code).toBe(0);
    expect(ran).toEqual([['/bin/sh', join(root, 'install.sh'), '--uninstall', '--yes']]);
    const text = said.join('\n');
    expect(text).toContain(`rm -rf '${versions}' '${join(TMP, 'home/.vitrine/current')}'`);
    expect(text).toContain(`rm -rf '${data}'`);
    expect(text).not.toContain('checkout');
  });
});

describe('the archives', () => {
  test('one for each platform, by the name get.sh works out', () => {
    expect(platformOf('darwin', 'arm64')?.id).toBe('darwin-arm64');
    expect(platformOf('linux', 'x64')?.id).toBe('linux-x64');
    expect(platformOf('win32', 'x64')).toBeNull();
    expect(archiveName('0.4.0', 'linux-x64')).toBe('vitrine-0.4.0-linux-x64.tar.gz');
    // get.sh puts "<os>-<processor>" together from these words.
    const script = read('get.sh');
    for (const { id } of PLATFORMS) {
      const [os, cpu] = id.split('-');
      expect(script).toContain(`os=${os} ;;`);
      expect(script).toContain(`cpu=${cpu} ;;`);
    }
  });

  test('hold files that are there, and all that install.sh reads from its folder', () => {
    for (const path of ARCHIVED) expect(existsSync(join(ROOT, path))).toBe(true);
    const script = read('install.sh');
    expect(script).toContain('src/hooks/instructions.ts');
    for (const path of ['src/hooks/instructions.ts', 'skills'] as const) {
      expect(ARCHIVED).toContain(path);
    }
    // And what the program reads when a session starts.
    for (const file of Object.values(TEXT_FILES)) expect(ARCHIVED).toContain(file);
    // What the archive brings of src/ runs alone: it takes nothing from the rest.
    expect(read('src/hooks/instructions.ts')).not.toMatch(/from '\.\.?\//);
  });

  test('are packed without the name or the number of who packs them', () => {
    expect(tarArgs(false, 'a.tar.gz', '/w', 'vitrine-0.4.0').join(' ')).toBe(
      'tar --uid 0 --gid 0 --uname  --gname  -czf a.tar.gz -C /w vitrine-0.4.0',
    );
    expect(tarArgs(true, 'a.tar.gz', '/w', 'vitrine-0.4.0')).toContain('--numeric-owner');
  });

  test('the checksums are written as sha256sum writes them', () => {
    expect(sumsText([{ name: 'a.tar.gz', sha256: 'ff' }])).toBe('ff  a.tar.gz\n');
  });
});

describe('the Claude Agent SDK', () => {
  test('the lockfile gives its version, its address and its checksum as digits', () => {
    const sdk = lockedSdk(read('bun.lock'));
    const pinned = JSON.parse(read('package.json')).dependencies['@anthropic-ai/claude-agent-sdk'];
    expect(sdk.version).toBe(pinned);
    expect(sdk.url).toBe(
      `https://registry.npmjs.org/@anthropic-ai/claude-agent-sdk/-/claude-agent-sdk-${pinned}.tgz`,
    );
    expect(sdk.sha512).toMatch(/^[0-9a-f]{128}$/);
    expect(() => lockedSdk('{}')).toThrow('bun.lock names no');
    expect(() => digits('sha1-abc')).toThrow('not a sha512 checksum');
  });

  test('is left out unless asked for, and the archive then says where it is', () => {
    const of = { version: '0.4.0', commit: '1a2b3c4', lock: read('bun.lock') };
    const mac = PLATFORMS[0];
    expect(releaseFor(mac, { ...of, withSdk: false }).fetch?.url).toContain('registry.npmjs.org');
    expect(releaseFor(mac, { ...of, withSdk: true }).fetch).toBeNull();
    expect(readOptions([]).withSdk).toBe(false);
  });

  test('a program built without it loads it from its own folder, or says how to get it', async () => {
    const folder = join(TMP, 'program');
    await expect(sdkFrom(folder)).rejects.toThrow(`run ${join(folder, 'install.sh')} again`);
    expect(await sdkLine(folder, true)).toContain('NOT there: the Claude Agent SDK is missing');
    write(sdkFile(folder), 'export const forkSession = () => "forked";\n');
    expect((await sdkFrom(folder)).forkSession as unknown as () => string).toBeFunction();
    expect(await sdkLine(folder, true)).toBe(`loads from ${sdkFile(folder)}`);
  });

  test('from source, and in a checkout’s build, it is inside and doctor says nothing', async () => {
    expect(sdkApart()).toBe(false);
    expect(await sdkLine()).toBeNull();
    const script = read('scripts/build-bin');
    expect(script).toContain('--external @anthropic-ai/claude-agent-sdk');
    expect(script).toContain('--define VITRINE_SDK_APART=true');
  });
});

describe('scripts/release', () => {
  test('its options', () => {
    expect(readOptions([])).toMatchObject({ version: null, platforms: PLATFORMS, dryRun: false });
    const some = readOptions(['0.4.0', '--only', 'linux-x64,darwin-arm64', '--dry-run']);
    expect(some.version).toBe('0.4.0');
    expect(some.platforms.map((p) => p.id)).toEqual(['darwin-arm64', 'linux-x64']);
    expect(() => readOptions(['v0.4.0'])).toThrow('not a version');
    expect(() => readOptions(['--only', 'windows'])).toThrow('--only takes');
    expect(() => readOptions(['--publish'])).toThrow('unknown option');
  });

  test('the notes are the changelog’s section, no more', () => {
    const log = '# Changelog\n\n## Unreleased\n\n- c\n\n## 0.4.0\n\n- b\n\n## 0.3.0\n\n- a\n';
    expect(notesOf(log, '0.4.0')).toBe('- b');
    expect(notesOf(log, '0.3.0')).toBe('- a');
    expect(notesOf(log, '0.2.0')).toBeNull();
  });

  test('prints the command that publishes, and runs neither gh nor a push nor a tag', () => {
    const line = publishCommand('0.4.0', 'f'.repeat(40), '/Users/me/vitrine/dist/release/0.4.0');
    expect(line).toContain(
      `gh release create v0.4.0 --repo hexrw/vitrine --target ${'f'.repeat(40)}`,
    );
    expect(line).toContain('SHA256SUMS vitrine-0.4.0-*.tar.gz');
    const script = read('scripts/release.ts');
    expect(script).not.toMatch(/'gh'|'push'|'tag'/);
  });

  test('the licences of what is bundled: found through the packages, a missing one is said', () => {
    const root = join(TMP, 'project');
    write(join(root, 'package.json'), '{"dependencies":{"a":"1","sdk":"1"}}');
    const a = join(root, 'node_modules/a');
    write(join(a, 'package.json'), '{"version":"1.0.0","license":"MIT","dependencies":{"b":"2"}}');
    write(join(a, 'LICENSE'), 'Copyright A');
    write(join(a, 'node_modules/b/package.json'), '{"version":"2.0.0"}');
    write(join(root, 'node_modules/sdk/package.json'), '{"version":"3.0.0"}');
    const found = bundledPackages(root, new Set(['sdk']));
    expect(found.map((p) => `${p.name} ${p.version} ${p.licence}`)).toEqual([
      'a 1.0.0 MIT',
      'b 2.0.0 not named in its package.json',
    ]);
    const text = licencesText([...found, ...found], '1.3.14');
    expect(text.match(/Copyright A/g)).toHaveLength(1);
    expect(text).toContain('The package brings no licence file.');
    expect(text).toContain('Bun 1.3.14');
    expect(() => bundledPackages(root, new Set())).not.toThrow();
  });
});

test('the install line is the same wherever it stands', () => {
  for (const path of [
    'README.md',
    'guide/start/install-update-remove.md',
    'docs/releasing.md',
    'get.sh',
  ]) {
    expect(read(path)).toContain(INSTALL_LINE);
  }
});
