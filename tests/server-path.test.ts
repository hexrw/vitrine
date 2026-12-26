// Which programs the server's systemd unit lets it find (src/core/server-path.ts), as `vitrine
// doctor` says it on Linux. The unit's text is written here as install.sh writes it.
import { describe, expect, test } from 'bun:test';
import { pathOfUnit, serverToolLines, unitPlaces } from '../src/core/server-path.ts';

const UNIT = `[Service]
ExecStart="/home/me/vitrine/dist/vitrine" serve
Environment="VITRINE_HOME=/home/me/vitrine/data"
Environment="PATH=/home/me/.local/bin:/snap/bin:/usr/bin:/bin"
Restart=on-failure
`;

test("the unit's PATH, and none in one without", () => {
  expect(pathOfUnit(UNIT)).toBe('/home/me/.local/bin:/snap/bin:/usr/bin:/bin');
  expect(pathOfUnit('[Service]\nEnvironment="VITRINE_HOME=/x"\n')).toBeNull();
});

test('the unit under XDG_CONFIG_HOME first, then the default place, each once', () => {
  const own = '/home/me/.config/systemd/user/vitrine.service';
  expect(unitPlaces({}, '/home/me')).toEqual([own]);
  expect(unitPlaces({ XDG_CONFIG_HOME: '/home/me/.config' }, '/home/me')).toEqual([own]);
  expect(unitPlaces({ XDG_CONFIG_HOME: 'relative' }, '/home/me')).toEqual([own]);
  expect(unitPlaces({ XDG_CONFIG_HOME: '/home/me/etc' }, '/home/me')).toEqual([
    '/home/me/etc/systemd/user/vitrine.service',
    own,
  ]);
});

describe('serverToolLines', () => {
  const server: Record<string, string> = { bun: '/usr/bin/bun', gh: '/snap/bin/gh' };
  const shell: Record<string, string> = { ...server, node: '/opt/node/bin/node' };
  const which = (tool: string, path?: string) =>
    (path === undefined ? shell : server)[tool] ?? null;

  test('what the server finds, what only the shell does, what neither has', () => {
    const lines = serverToolLines('/snap/bin:/usr/bin', which);
    expect(lines[0]).toBe('the server finds bun, gh');
    expect(lines[1]).toContain('NOT found by the server, only by this shell: node (/opt/node');
    expect(lines[1]).toContain('./install.sh');
    expect(lines[2]).toBe('found by neither: ffmpeg, glab, claude');
    expect(lines).toHaveLength(3);
  });

  test('nothing to say beyond the first line when it finds all; no unit is said so', () => {
    expect(serverToolLines('/usr/bin', (tool) => `/usr/bin/${tool}`)).toEqual([
      'the server finds bun, node, ffmpeg, gh, glab, claude',
    ]);
    expect(serverToolLines(null, which)[0]).toContain('no systemd unit');
  });
});
