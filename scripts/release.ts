// The steps of scripts/release, which says what it is for: checks, the page built once for each
// word it calls a computer, a program for each platform, an archive each, SHA256SUMS. All of it
// goes into dist/release/<version>/, so the install that may run from this checkout (dist/vitrine,
// web/dist) is not touched. It runs no gh, pushes nothing and makes no tag.
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { INSTALL_LINE, platformOf, RELEASE_FILE, releaseText } from '../src/core/release.ts';
import { runCommand } from '../src/core/run.ts';
import { mayRunHeavy } from '../tests/heavy.ts';
import {
  ARCHIVED,
  archiveName,
  bundledPackages,
  folderName,
  licencesText,
  notesOf,
  publishCommand,
  readOptions,
  releaseFor,
  releasePage,
  SDK,
  SDK_MARKS,
  sumsText,
  tarArgs,
} from './release-lib.ts';

const ROOT = resolve(import.meta.dir, '..');
const MINUTES = 60_000;

const stop = (why: string, code = 1): never => {
  console.error(`release: ${why}`);
  process.exit(code);
};

const text = (path: string) => readFileSync(join(ROOT, path), 'utf8');

/** A command's output; the release stops when it fails. */
async function read(argv: string[], what: string): Promise<string> {
  const ran = await runCommand(argv, { cwd: ROOT, timeoutMs: MINUTES });
  if (ran.code !== 0) stop(`${what}: ${ran.failed ?? (ran.err.trim() || ran.out.trim())}`);
  return ran.out.trim();
}

/** A step of the build, its output shown; the release stops when it fails. */
async function step(argv: string[], what: string, cwd = ROOT, env = {}): Promise<void> {
  const ran = await runCommand(argv, {
    cwd,
    env: { ...process.env, ...env },
    timeoutMs: 15 * MINUTES,
    stdout: 'inherit',
    stderr: 'inherit',
    group: false,
  });
  if (ran.code !== 0) {
    stop(`${what} failed${ran.timedOut ? ', after 15 minutes' : ''}. Nothing was published.`);
  }
}

let options: ReturnType<typeof readOptions>;
try {
  options = readOptions(process.argv.slice(2));
} catch (error) {
  options = stop(`${(error as Error).message} (scripts/release --help)`, 2);
}

// 1. What is released: this commit, whole, under the number it carries.
const pkg = JSON.parse(text('package.json')) as {
  version: string;
  devDependencies: { bun: string };
};
const version = options.version ?? pkg.version;
if (version !== pkg.version) {
  stop(`package.json says ${pkg.version}, not ${version}: change the number there first`);
}
const notes = notesOf(text('CHANGELOG.md'), version);
if (!notes) stop(`CHANGELOG.md has no section "## ${version}"`);
if (await read(['git', 'status', '--porcelain'], 'git status')) {
  stop('this checkout has changes that are in no commit: a release is made from a commit');
}
const commit = await read(['git', 'rev-parse', 'HEAD'], 'git rev-parse');
const short = await read(['git', 'rev-parse', '--short', 'HEAD'], 'git rev-parse');
const tagged = await read(
  ['git', 'for-each-ref', '--format=%(objectname) %(*objectname)', `refs/tags/v${version}`],
  'git for-each-ref',
);
const taken = tagged !== '' && !tagged.includes(commit);
const onRemote = await read(['git', 'branch', '--remotes', '--contains', commit], 'git branch');
const files = (await read(['git', 'ls-files', '-z', '--', ...ARCHIVED], 'git ls-files'))
  .split('\0')
  .filter(Boolean);
const lost = ARCHIVED.find((path) => !files.some((f) => f === path || f.startsWith(`${path}/`)));
if (lost) stop(`git holds no ${lost}, which every archive needs`);

const forMac = options.platforms.filter((p) => p.id.startsWith('darwin'));
if (forMac.length > 0 && process.platform !== 'darwin') {
  stop(
    'a program for a Mac must be signed, which only a Mac does: run this there, or --only linux-arm64,linux-x64',
  );
}

const out = join(ROOT, 'dist', 'release', version);
const own = platformOf(process.platform, process.arch)?.id;
const sdk = releaseFor(options.platforms[0] as (typeof options.platforms)[0], {
  version,
  commit: short,
  lock: text('bun.lock'),
  withSdk: options.withSdk,
}).sdk;
console.log(`Vitrine ${version} (${short}), into ${out}:`);
for (const p of options.platforms) {
  const started = p.id === own ? 'started once here' : 'not started: this machine cannot run it';
  console.log(`  ${archiveName(version, p.id)}  ${p.words}; ${started}`);
}
console.log(
  options.withSdk
    ? `The Claude Agent SDK ${sdk} is inside the program: give it out only when Anthropic's terms allow you to.`
    : `The Claude Agent SDK ${sdk} is not inside: the install fetches it from the public npm registry.`,
);
if (!onRemote) {
  console.log(
    'No branch of the remote holds this commit as far as this checkout knows: push it first.',
  );
}
if (taken) {
  console.log(
    `The tag v${version} is on another commit, so this can be tried but not published: make a new version first.`,
  );
}
if (options.dryRun) {
  console.log('Nothing was built (--dry-run).');
  process.exit(0);
}
if (!mayRunHeavy()) {
  stop(
    'this builds the page and a program for each platform, so it needs the heavy slot, which this session does not hold: vitrine slot acquire, then scripts/release again',
    2,
  );
}

// 2. The page, once for each word it uses for the computer it runs on (docs/web.md).
rmSync(out, { recursive: true, force: true });
const work = join(out, '.work');
mkdirSync(work, { recursive: true });
const pinned = join(ROOT, 'scripts', 'pinned-bun');
const pages = new Map<string, string>();
for (const p of options.platforms) {
  const word = p.id.startsWith('darwin') ? 'Mac' : 'computer';
  if (pages.has(word)) continue;
  const page = join(work, `page-${word}`);
  pages.set(word, page);
  await step(
    [pinned, 'run', 'build', '--outDir', page, '--emptyOutDir'],
    'the build of the page',
    join(ROOT, 'web'),
    { VITRINE_COMPUTER_WORD: word },
  );
  if (!existsSync(join(page, 'index.html'))) stop(`the build of the page left nothing in ${page}`);
}

// 3. Everything that is the same on every platform.
const left = new Set(options.withSdk ? ['playwright'] : ['playwright', SDK]);
const licences = licencesText(
  [...bundledPackages(ROOT, left), ...bundledPackages(join(ROOT, 'web'), new Set())],
  pkg.devDependencies.bun,
);
const top = join(work, folderName(version));
for (const file of files) {
  mkdirSync(dirname(join(top, file)), { recursive: true });
  cpSync(join(ROOT, file), join(top, file));
}
writeFileSync(join(top, 'PACKAGE-LICENCES.txt'), licences);

// 4. One program and one archive for each platform, one after the other.
const gnuTar = /GNU tar/.test(await read(['tar', '--version'], 'tar'));
const program = join(top, 'dist', 'vitrine');
mkdirSync(dirname(program), { recursive: true });
const sdkCode = text(`node_modules/${SDK}/sdk.mjs`);
const stale = SDK_MARKS.find((mark) => !sdkCode.includes(mark));
if (stale) stop(`the SDK's code no longer says "${stale}": name other words in SDK_MARKS`);
const sums: { name: string; sha256: string }[] = [];
for (const p of options.platforms) {
  const name = archiveName(version, p.id);
  await step(
    [
      join(ROOT, 'scripts', 'build-bin'),
      ...(p.target === `bun-${own}` ? [] : ['--target', p.target]),
      ...(options.withSdk ? [] : ['--without-sdk']),
      program,
    ],
    `the program for ${p.id}`,
  );
  const built = readFileSync(program);
  const mark = SDK_MARKS.find((words) => built.includes(words));
  if (mark && !options.withSdk) stop(`the program for ${p.id} holds the SDK's code ("${mark}")`);
  if (built.includes(homedir())) {
    stop(`the program for ${p.id} holds the path of your home folder, so it is not packed`);
  }
  rmSync(join(top, 'web'), { recursive: true, force: true });
  const page = pages.get(p.id.startsWith('darwin') ? 'Mac' : 'computer') ?? '';
  cpSync(page, join(top, 'web', 'dist'), { recursive: true });
  const release = releaseFor(p, {
    version,
    commit: short,
    lock: text('bun.lock'),
    withSdk: options.withSdk,
  });
  writeFileSync(join(top, RELEASE_FILE), releaseText(release));
  // COPYFILE_DISABLE: macOS' tar adds no ._ files.
  await step(tarArgs(gnuTar, join(out, name), work, folderName(version)), `packing ${name}`, ROOT, {
    COPYFILE_DISABLE: '1',
  });
  const sha256 = new Bun.CryptoHasher('sha256').update(readFileSync(join(out, name))).digest('hex');
  sums.push({ name, sha256 });
  const mb = (statSync(join(out, name)).size / 1_000_000).toFixed(1);
  console.log(`packed ${name}, ${mb} MB`);
}
writeFileSync(join(out, 'SHA256SUMS'), sumsText(sums));
writeFileSync(join(out, 'notes.md'), releasePage(notes ?? '', INSTALL_LINE));
rmSync(work, { recursive: true, force: true });

console.log(`\nMade in ${out}. Nothing was published.`);
if (taken) {
  console.log(`It cannot be: the tag v${version} is on another commit. Make a new version first.`);
} else {
  console.log('To publish it, in your own terminal:\n');
  console.log(publishCommand(version, commit, out));
  if (!onRemote) console.log('\nFirst push this commit: GitHub puts the tag on it.');
}
