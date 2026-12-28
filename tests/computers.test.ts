// The computers linked with this one (src/core/computers.ts): the key's hash alone in the store, the
// key this computer calls with in a private file of its own, who a key lets in and until when, and
// the record of what crossed the link. Then what another computer says of itself, checked.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeBackup } from '../src/core/backup.ts';
import { computerId, linkAddress, plainText, readComputer } from '../src/core/computer.ts';
import {
  actsFromComputers,
  computerActions,
  computersDoctor,
  dropLinkKey,
  findComputer,
  isKey,
  isKeyHeader,
  KEY_IDLE_DAYS,
  keyHeader,
  linkedComputers,
  linkKey,
  linksFile,
  linksOfAnother,
  makeKey,
  readKeyHeader,
  recordComputerAction,
  revokeComputer,
  saveComputer,
  saveLinkKey,
  setComputerLevel,
  touchComputer,
  updateComputer,
  VISIT_MS,
  VISITS_KEPT,
  Visits,
} from '../src/core/computers.ts';
import { open } from '../src/core/db.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-computers-'));
const before = process.env.VITRINE_HOME;
process.env.VITRINE_HOME = HOME;
const db = open();

const SELF = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const THIRD = '33333333-3333-4333-8333-333333333333';
const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const other = { id: OTHER, name: 'Second', kind: 'server', url: 'https://second.example' } as const;
const find = (id: string, key: string, now = NOW, selfId: string | null = SELF) =>
  findComputer(db, id, key, { now, selfId })?.id ?? null;

beforeEach(() => {
  db.sqlite.exec('DELETE FROM computer_actions; DELETE FROM computers;');
  rmSync(linksFile(), { force: true });
});

afterAll(() => {
  db.sqlite.close();
  if (before === undefined) delete process.env.VITRINE_HOME;
  else process.env.VITRINE_HOME = before;
  rmSync(HOME, { recursive: true, force: true });
});

describe('the keys', () => {
  test('a key is 32 random bytes; the store holds its hash alone', () => {
    const key = makeKey();
    expect(isKey(key)).toBe(true);
    expect(Buffer.from(key, 'base64url').byteLength).toBe(32);
    expect(makeKey()).not.toBe(key);
    saveComputer(db, { computer: other, selfId: SELF, key, now: NOW });
    const row = JSON.stringify(db.sqlite.query('SELECT * FROM computers').all());
    expect(row).not.toContain(key);
    expect(row).toContain('"level":"look"');
    expect(find(OTHER, key)).toBe(OTHER);
  });

  test('only that id with that key', () => {
    const [key, thirds] = [makeKey(), makeKey()];
    saveComputer(db, { computer: other, selfId: SELF, key, now: NOW });
    saveComputer(db, { computer: { ...other, id: THIRD }, selfId: SELF, key: thirds, now: NOW });
    expect(find(OTHER, thirds)).toBeNull();
    expect(find(THIRD, key)).toBeNull();
    expect(find(OTHER, makeKey())).toBeNull();
    expect(find(THIRD, thirds)).toBe(THIRD);
  });

  test('one that may not call has no key that fits', () => {
    saveComputer(db, { computer: other, selfId: SELF, key: null, now: NOW });
    expect(linkedComputers(db, SELF)).toMatchObject([{ id: OTHER, callsHere: false }]);
    expect(find(OTHER, '')).toBeNull();
    expect(find(OTHER, makeKey())).toBeNull();
  });

  test('a revoked one lets nobody in; linked anew, the new key does and the old one does not', () => {
    const [old, key] = [makeKey(), makeKey()];
    saveComputer(db, { computer: other, selfId: SELF, key: old, now: NOW });
    saveLinkKey(OTHER, makeKey());
    expect(revokeComputer(db, OTHER, NOW)).toBe(true);
    expect(revokeComputer(db, OTHER, NOW)).toBe(false);
    expect(find(OTHER, old)).toBeNull();
    expect(linkKey(OTHER)).toBeNull();
    expect(linkedComputers(db, SELF)).toEqual([]);
    saveComputer(db, { computer: other, selfId: SELF, key, now: NOW + 1 });
    expect([find(OTHER, old), find(OTHER, key)]).toEqual([null, OTHER]);
  });

  test('unused for 30 days it lets nobody in; each use starts them anew', () => {
    const key = makeKey();
    saveComputer(db, { computer: other, selfId: SELF, key, now: NOW });
    expect(find(OTHER, key, NOW + KEY_IDLE_DAYS * DAY)).toBe(OTHER);
    expect(find(OTHER, key, NOW + KEY_IDLE_DAYS * DAY + 1)).toBeNull();
    touchComputer(db, OTHER, NOW + 20 * DAY);
    expect(find(OTHER, key, NOW + 40 * DAY)).toBe(OTHER);
    // Written at most once a minute.
    touchComputer(db, OTHER, NOW + 20 * DAY + 5000);
    expect(linkedComputers(db, SELF)[0]?.lastSeenAt).toBe(NOW + 20 * DAY);
  });

  test('a store restored on another computer links nothing', () => {
    const key = makeKey();
    saveComputer(db, { computer: other, selfId: SELF, key, now: NOW });
    expect(find(OTHER, key, NOW, THIRD)).toBeNull();
    expect(find(OTHER, key, NOW, null)).toBeNull();
    expect(linkedComputers(db, THIRD)).toEqual([]);
    expect([linksOfAnother(db, THIRD), linksOfAnother(db, SELF)]).toEqual([1, 0]);
  });

  test('the key this computer calls with is in a private file, in no backup', async () => {
    const key = makeKey();
    expect(linkKey(OTHER)).toBeNull();
    saveLinkKey(OTHER, key);
    saveLinkKey(THIRD, makeKey());
    expect(linkKey(OTHER)).toBe(key);
    expect(statSync(linksFile()).mode & 0o777).toBe(0o600);
    const out = join(HOME, 'backup.tar');
    await writeBackup(db, HOME, out);
    const bytes = readFileSync(out);
    expect([bytes.includes(key), bytes.includes('links.json')]).toEqual([false, false]);
    dropLinkKey(OTHER);
    expect([linkKey(OTHER), linkKey(THIRD) !== null]).toEqual([null, true]);
    writeFileSync(linksFile(), 'not json');
    expect(linkKey(THIRD)).toBeNull();
  });

  test('the header: an id and a key, or it is nobody’s', () => {
    const key = makeKey();
    expect(readKeyHeader(keyHeader(OTHER, key))).toEqual({ id: OTHER, key });
    for (const meant of [
      'Vitrine-Computer',
      'vitrine-computer x.y',
      `Vitrine-Computer ${OTHER}`,
      `Vitrine-Computer ${OTHER}.${key}x`,
      `Vitrine-Computer ${OTHER}.${key}, Bearer x`,
    ]) {
      expect(`${meant} ${isKeyHeader(meant)} ${readKeyHeader(meant)}`).toBe(`${meant} true null`);
    }
    for (const header of [null, 'Bearer x', 'Vitrine-Computers x']) {
      expect(isKeyHeader(header)).toBe(false);
    }
  });
});

describe('what it may do', () => {
  test('its level is this computer’s to change while the link stands', () => {
    saveComputer(db, { computer: other, selfId: SELF, key: makeKey(), now: NOW });
    const level = () => linkedComputers(db, SELF)[0]?.level;
    expect(level()).toBe('look');
    expect(setComputerLevel(db, OTHER, 'host', SELF)).toBe(true);
    expect(level()).toBe('host');
    expect(setComputerLevel(db, THIRD, 'work', SELF)).toBe(false);
    // Under another id the store is another computer's, whose links count for nothing.
    expect(setComputerLevel(db, OTHER, 'work', THIRD)).toBe(false);
    revokeComputer(db, OTHER, NOW);
    expect(setComputerLevel(db, OTHER, 'work', SELF)).toBe(false);
    // Linked anew, it may do what it is given then.
    saveComputer(db, { computer: other, selfId: SELF, key: makeKey(), now: NOW });
    expect(level()).toBe('look');
  });
});

describe('what crossed the link', () => {
  test('a visit goes on while it is read, for each session and computer by itself', () => {
    const visits = new Visits();
    const at = (minutes: number) => NOW + minutes * 60_000;
    expect(visits.begins(OTHER, 'c1', at(0))).toBe(true);
    expect(visits.begins(OTHER, 'c1', at(4))).toBe(false);
    expect(visits.begins(OTHER, 'c1', at(8))).toBe(false);
    expect(visits.begins(OTHER, 'c2', at(8))).toBe(true);
    expect(visits.begins(OTHER, null, at(8))).toBe(true);
    expect(visits.begins(THIRD, 'c1', at(8))).toBe(true);
    expect(visits.begins(OTHER, 'c1', at(8) + VISIT_MS)).toBe(true);
  });

  test('a session’s Activity names the acts that came from a computer, not its reads', () => {
    saveComputer(db, { computer: other, selfId: SELF, key: null, now: NOW });
    const act = (more: { at: number; method?: string; direction?: 'out'; sessionId?: string }) =>
      recordComputerAction(db, {
        computerId: OTHER,
        direction: 'in',
        method: 'POST',
        path: '/api/hosted-sessions/h1/stop',
        sessionId: 'h1',
        status: 200,
        ...more,
      });
    act({ at: NOW });
    act({ at: NOW + 1, sessionId: 'c1' });
    act({ at: NOW + 2, sessionId: 'c2' });
    act({ at: NOW + 3, method: 'GET' });
    act({ at: NOW + 4, direction: 'out' });
    act({ at: NOW - 40 * 86_400_000 });
    const acts = actsFromComputers(db, ['c1', 'h1'], NOW + 10);
    expect(acts.map((a) => [a.at - NOW, a.computer, a.method])).toEqual([
      [1, other.name, 'POST'],
      [0, other.name, 'POST'],
    ]);
    expect(actsFromComputers(db, [], NOW + 10)).toEqual([]);
  });

  const read = (at: number, path = '/api/link/events', status = 200) =>
    recordComputerAction(db, {
      computerId: OTHER,
      at,
      direction: 'in',
      method: 'GET',
      path,
      status,
    });

  test('reads are one line a visit, the last ones kept; each write is a line', () => {
    saveComputer(db, { computer: other, selfId: SELF, key: null, now: NOW });
    read(NOW);
    read(NOW + 30_000);
    expect(computerActions(db, OTHER)).toHaveLength(1);
    read(NOW + 61_000);
    expect(computerActions(db, OTHER)).toHaveLength(2);
    for (let i = 2; i < VISITS_KEPT + 5; i++) read(NOW + i * 61_000);
    for (const at of [1, 2]) {
      recordComputerAction(db, {
        computerId: OTHER,
        at: NOW + 9_000_000 + at,
        direction: 'out',
        method: 'POST',
        path: '/api/link/forget',
        status: null,
      });
    }
    const all = computerActions(db, OTHER, 100);
    expect(all.filter((a) => a.method === 'GET')).toHaveLength(VISITS_KEPT);
    expect(all.slice(0, 2).map((a) => `${a.direction} ${a.method} ${a.status}`)).toEqual([
      'out POST null',
      'out POST null',
    ]);
    expect(computerActions(db, OTHER)).toHaveLength(20);
  });
});

describe('the doctor', () => {
  test('says none, or each with how it is reached and when it asked; and what counts for nothing', () => {
    expect(computersDoctor(db, NOW)).toEqual(['none linked']);
    const self = computerId();
    saveComputer(db, { computer: other, selfId: self, key: makeKey(), now: NOW });
    saveComputer(db, {
      computer: { id: THIRD, name: 'Third', kind: 'own', url: null },
      selfId: self,
      key: makeKey(),
      now: NOW + 1,
    });
    touchComputer(db, THIRD, NOW);
    expect(computersDoctor(db, NOW + 5 * 60_000)).toEqual([
      'Second: https://second.example, NOT reached: its key is gone, link the two again; has not asked here yet',
      'Third: sees this computer, not seen from here; asked here 5 min ago',
    ]);
    saveLinkKey(OTHER, makeKey());
    chmodSync(linksFile(), 0o644);
    expect(computersDoctor(db, NOW + 31 * DAY)).toEqual([
      'Second: https://second.example; let in no more: it did not ask for 30 days',
      'Third: sees this computer, not seen from here; let in no more: it did not ask for 30 days',
      `${linksFile()} can be read by other accounts (mode 644): chmod 600 it`,
    ]);
    // A store that came from another computer.
    db.sqlite.exec(`UPDATE computers SET self_id = '${SELF}'`);
    rmSync(linksFile());
    expect(computersDoctor(db, NOW)).toEqual([
      '2 links were made by another computer, whose store this was: NOT used, link them again',
    ]);
  });
});

describe('what another computer says of itself', () => {
  test('its name follows it; its address never does', () => {
    saveComputer(db, { computer: other, selfId: SELF, key: null, now: NOW });
    expect(updateComputer(db, OTHER, { name: 'Renamed', kind: 'own' })).toBe(true);
    expect(updateComputer(db, OTHER, { name: 'Renamed', kind: 'own' })).toBe(false);
    expect(linkedComputers(db, SELF)[0]).toMatchObject({
      name: 'Renamed',
      kind: 'own',
      url: 'https://second.example',
    });
  });

  test('is checked: an id as one is made, a name on one line, an address that proves itself', () => {
    const said = { ...other, vitrine: '9.9', link: 3, extra: true };
    expect(readComputer(said)).toEqual({ ...other, vitrine: '9.9', link: 1 });
    expect(readComputer({ ...said, id: '../../etc' })).toBeNull();
    expect(readComputer({ ...said, link: undefined })).toBeNull();
    expect(readComputer('x')).toBeNull();
    expect(readComputer({ ...said, name: '\u202ea\u0000\nb'.repeat(99) })?.name).toHaveLength(80);
    expect(readComputer({ ...said, name: 7, url: 'http://second.example' })).toMatchObject({
      name: 'Computer',
      url: null,
    });
    expect(plainText('one\ntwo\u200b  three', 8)).toBe('one two…');
  });

  test('an address: https and a name, http only to 127.0.0.1 for a test', () => {
    const taken = [
      ['second.tailnet.example', 'https://second.tailnet.example'],
      [' https://Second.tailnet.example/ ', 'https://second.tailnet.example'],
      ['https://second.tailnet.example:8443', 'https://second.tailnet.example:8443'],
    ] as const;
    for (const [given, address] of taken) expect(linkAddress(given)).toBe(address);
    const refused = [
      '',
      'second',
      'localhost:4747',
      'http://second.tailnet.example',
      'http://127.0.0.1:4848',
      'https://127.0.0.1',
      'https://[::1]',
      'https://10.0.0.7:443',
      'https://a@second.tailnet.example',
      'https://second.tailnet.example/x',
      'https://second.tailnet.example/?q=1',
      'file:///etc/passwd',
      'second.tailnet.example evil.example',
    ];
    expect(refused.filter((given) => linkAddress(given) !== null)).toEqual([]);
    process.env.VITRINE_LINK_LOOPBACK = '1';
    try {
      expect(linkAddress('http://127.0.0.1:4848')).toBe('http://127.0.0.1:4848');
      expect(linkAddress('http://127.0.0.2:4848')).toBeNull();
      expect(linkAddress('http://second.tailnet.example:4848')).toBeNull();
    } finally {
      delete process.env.VITRINE_LINK_LOOPBACK;
    }
  });
});
