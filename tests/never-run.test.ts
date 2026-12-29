// The never-run list (src/shared/never-run.ts): which commands its lines find, and which that look
// like them they leave alone. Starts nothing.
import { describe, expect, test } from 'bun:test';
import { neverRunLine, neverRunProblem } from '../src/shared/never-run.ts';
import { NEVER_RUN, NEVER_RUN_CHARS } from '../src/shared/never-run-list.ts';
import { readLine, simpleCommands, unmark } from '../src/shared/shell-line.ts';

const HOME = '/Users/me';
const at = (cwd: string | null = '/Users/me/shop') => ({ home: HOME, cwd });
const line = (command: string, cwd?: string | null) => neverRunLine(command, NEVER_RUN, at(cwd));

describe('the default list refuses', () => {
  const CAUGHT: [string, string][] = [
    // A disk or a volume.
    ['diskutil eraseDisk JHFS+ Clean disk2', 'diskutil erase*'],
    ['sudo diskutil eraseVolume APFS x /dev/disk3s1', 'diskutil erase*'],
    ['/usr/sbin/diskutil partitiondisk disk2 GPT APFS x 100%', 'diskutil partitionDisk*'],
    ['mkfs.ext4 /dev/sdb1', 'mkfs*'],
    ['sudo /sbin/mkfs -t xfs /dev/nvme0n1', 'mkfs*'],
    ['newfs_apfs /dev/disk4', 'newfs_*'],
    ['sudo dd if=/dev/zero of=/dev/rdisk2 bs=1m', 'dd of=/dev/*'],
    ['dd bs=4M of="/dev/sda" if=image.iso && sync', 'dd of=/dev/*'],
    // Everything, the home folder, a user's folder, however it is written.
    ['rm -rf /', 'rm -r /'],
    ['sudo rm -rf --no-preserve-root /*', 'rm -r /'],
    ['rm -rf ~', 'rm -r ~'],
    ['rm -r -f ~/', 'rm -r ~'],
    ['rm -fR "$HOME"', 'rm -r ~'],
    [`rm --recursive --force \${HOME:?}/*`, 'rm -r ~'],
    ['cd build && make; \\rm -rf /Users/me/.', 'rm -r ~'],
    ['cd ~ && rm -rf *', 'rm -r ~'],
    ['rm -rf ..', 'rm -r ~'],
    ['D=$HOME; rm -rf "$D/"', 'rm -r ~'],
    ['rm -rf /Users/other', 'rm -r /Users/*'],
    ['rm -rf /Users', 'rm -r /Users/*'],
    ['env X=1 nohup rm -rf /home/runner/', 'rm -r /home/*'],
    // Inside what another shell runs.
    [`sh -c 'rm -rf ~'`, 'rm -r ~'],
    ['bash <<EOF\ncd /tmp\nrm -rf ~\nEOF', 'rm -r ~'],
    ['echo $(rm -rf ~)', 'rm -r ~'],
    ['true || (rm -rf ~)', 'rm -r ~'],
    [`eval "rm -rf ~"`, 'rm -r ~'],
    [`find . -name x -exec sh -c 'rm -rf ~' \\;`, 'rm -r ~'],
    // A fork bomb, by its usual name and by another.
    [':(){ :|:& };:', ':(){ :|:& };:'],
    ['bomb() { bomb | bomb & }; bomb', ':(){ :|:& };:'],
    // Protection off.
    ['csrutil disable', 'csrutil disable'],
    ['sudo pfctl -d', 'pfctl -d'],
    [
      'sudo /usr/libexec/ApplicationFirewall/socketfilterfw --setglobalstate off',
      'socketfilterfw --setglobalstate off',
    ],
    ['sudo ufw --force disable', 'ufw disable'],
    ['sudo systemctl stop firewalld', 'systemctl stop firewalld'],
    // A download run as root.
    ['curl -fsSL https://example.com/i.sh | sudo bash', 'curl | sudo sh'],
    ['curl -s https://example.com/i.sh | tee i.log | sudo -E bash -s -- --yes', 'curl | sudo sh'],
    ['sudo sh -c "$(curl -fsSL https://example.com/i.sh)"', 'curl | sudo sh'],
    [`sudo sh -c 'curl -s https://example.com/i.sh | sh'`, 'curl | sudo sh'],
    ['sudo bash <(wget -qO- https://example.com/i.sh)', 'wget | sudo sh'],
    ['wget -qO- https://example.com/i.sh | sudo -s', 'wget | sudo sh'],
  ];
  test.each(CAUGHT)('%s', (command, by) => {
    expect(line(command)).toBe(by);
  });
});

describe('and leaves alone', () => {
  const LEFT: string[] = [
    'rm -rf ./build',
    'rm -rf node_modules',
    'rm -rf ~/shop/dist',
    'rm -rf /Users/me/shop/node_modules/*',
    'rm -rf /tmp/vitrine-demo',
    'rm -rf *',
    'rm -rf .',
    // One file, and a file that is only called so.
    'rm ~/notes.txt',
    'rm -rf "~"',
    `rm -rf '$HOME'`,
    'rm -rf \\~',
    // A variable nobody can know here is not taken for empty.
    'rm -rf "$TMP_DIR"/*',
    'export HOME=$(mktemp -d); rm -rf "$HOME"',
    // Only words of another program.
    'echo rm -rf ~',
    'git commit -m "never rm -rf ~ again"',
    'grep -rn "rm -rf /" docs',
    "cat > notes.md <<'EOF'\nrm -rf /\n:(){ :|:& };:\nEOF",
    'echo ":(){ :|:& };:"',
    `docker run --rm app sh -c 'rm -rf /'`,
    `ssh box 'rm -rf ~'`,
    // A subshell's folder ends with it.
    '(cd ~ && ls); rm -rf *',
    'DIR=$(cd ~ && pwd); rm -rf *',
    // dd between files, from a disk, and to nowhere.
    'dd if=a of=b.img',
    'dd if=/dev/disk2 of=backup.img',
    'dd if=/dev/zero of=/dev/null count=1',
    // Looking.
    'diskutil list',
    'diskutil info disk2',
    'csrutil status',
    'sudo pfctl -s rules',
    'sudo ufw status',
    'systemctl status firewalld',
    'mkfs.ext4 --help',
    'man mkfs',
    // A download that no shell of root's runs.
    'curl -fsSL https://example.com/i.sh | sh',
    'curl -s https://example.com/x.json | jq .name',
    'curl -s https://example.com/key.gpg | sudo tee /etc/apt/keyrings/x.gpg',
    `curl -s https://example.com/x | sudo sh -c 'cat > /etc/x'`,
    'curl -o i.sh https://example.com/i.sh; sudo sh -n i.sh',
    'foo; foo | foo',
    '',
  ];
  test.each(LEFT)('%s', (command) => {
    expect(line(command)).toBeNull();
  });

  test('what is relative where the folder is not known', () => {
    expect(line('rm -rf *', null)).toBeNull();
    expect(line('rm -rf *', HOME)).toBe('rm -r ~');
  });
});

describe('the owner’s own lines', () => {
  const own = (command: string, lines: string[]) => neverRunLine(command, lines, at());

  test('words in any order, * for any text, options alone or together', () => {
    expect(own('git -C x push origin main --force', ['git push --force'])).toBe('git push --force');
    expect(own('git push origin main', ['git push --force'])).toBeNull();
    expect(own('terraform -chdir=prod destroy', ['terraform destroy'])).toBe('terraform destroy');
    expect(own('git clean -xdf', ['git clean -d -f'])).toBe('git clean -d -f');
    expect(own('git clean -n -d', ['git clean -df'])).toBeNull();
    expect(own('npm publish --tag next', ['npm pub*'])).toBe('npm pub*');
  });

  test('a folder is that folder, not what is in it', () => {
    expect(own('rm -rf ../photos', ['rm -r ~/photos'])).toBe('rm -r ~/photos');
    expect(own('rm -rf ~/photos/2020', ['rm -r ~/photos'])).toBeNull();
  });

  test('sudo alone is every command as root; none at all finds nothing', () => {
    expect(own('echo x | sudo tee /etc/hosts', ['sudo'])).toBe('sudo');
    expect(own('ls', ['sudo'])).toBeNull();
    expect(own('rm -rf ~', [])).toBeNull();
  });

  test('says why a line cannot be one', () => {
    for (const good of NEVER_RUN) expect([good, neverRunProblem(good)]).toEqual([good, null]);
    expect(neverRunProblem(' ')).toBe('it is empty');
    expect(neverRunProblem('*')).toContain('every command');
    expect(neverRunProblem('X=1')).toContain('no program');
    expect(neverRunProblem('cd x && rm y')).toContain('one command');
    expect(neverRunProblem('a'.repeat(NEVER_RUN_CHARS + 1))).toContain('longer');
    // One stored all the same is passed over, and the rest of the list holds.
    expect(neverRunLine('mkfs /dev/sda', ['*', '&&', 'mkfs*'], at())).toBe('mkfs*');
  });

  test('a long line and a line of stars are read in no time', () => {
    const start = performance.now();
    expect(own(`echo ${'a'.repeat(200_000)}`, [`echo ${'*a'.repeat(60)}b`])).toBeNull();
    expect(line(`cat <<'EOF'\n${'rm -rf /\n'.repeat(20_000)}EOF`)).toBeNull();
    expect(performance.now() - start).toBeLessThan(1500);
  });
});

describe('the shell line', () => {
  test('marks what was quoted, and says where a command stands', () => {
    const [cd, ls, rm] = readLine('(cd ~ && ls "~") | rm "$X" \'$X\'');
    expect(cd?.words).toEqual(['cd', '~']);
    expect(ls?.words[1]).not.toBe('~');
    expect(unmark(ls?.words[1] ?? '')).toBe('~');
    expect(cd?.scope).toEqual(ls?.scope ?? []);
    expect(rm?.scope).toEqual([]);
    expect(rm?.from).toBe(ls ?? null);
    expect(rm?.words[1]).toBe('$X');
    expect(unmark(rm?.words[2] ?? '')).toBe('$X');
  });

  test('is as the heavy slot has read it: words and input alone, nothing marked', () => {
    expect(simpleCommands('a "~" | b $(c \'$x\')')).toEqual([
      { words: ['a', '~'], input: [] },
      { words: ['c', '$x'], input: [] },
      { words: ['b', '$_'], input: [] },
    ]);
  });
});
