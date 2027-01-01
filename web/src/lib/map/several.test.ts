import { describe, expect, test } from 'bun:test';
import { DEFAULT_COLD_RULE } from '@shared/cold-send';
import type { HostedSession, HostedTeam, SessionMove } from '@shared/types';
import { MAP_SEVERAL } from '../glossary-map';
import { inTurn, MOST_PICKED, NONE, pick, sendRows, wholeTeam } from './several';

const NOW = Date.UTC(2026, 11, 30, 12, 0);

const hosted = (id: string, over: Partial<HostedSession> = {}): HostedSession =>
  ({ id, title: id, state: 'running', status: 'idle', ...over }) as HostedSession;
const team = (id: string): HostedTeam => ({ id, role: 'member', word: null, said: null });
const node = (key: string, over: Partial<HostedSession> = {}) => ({
  key,
  session: hosted(key, over),
});
const keys = (picked: ReadonlySet<string>) => [...picked];

describe('choosing several', () => {
  test('one in, and out again', () => {
    const { picked } = pick(NONE, [node('a')], 'turn');
    expect(keys(picked)).toEqual(['a']);
    expect(keys(pick(picked, [node('a')], 'turn').picked)).toEqual([]);
  });

  test('a region: those that are missing come in, and only a whole one goes out', () => {
    const region = [node('a'), node('b'), node('c')];
    const all = pick(new Set(['b', 'z']), region, 'turn').picked;
    expect(keys(all)).toEqual(['b', 'z', 'a', 'c']);
    expect(keys(pick(all, region, 'turn').picked)).toEqual(['z']);
    expect(keys(pick(all, region, 'add').picked)).toEqual(['b', 'z', 'a', 'c']);
  });

  test('never a linked computer’s, nor one that was archived', () => {
    const linked = { key: 'l', session: null };
    const gone = node('g', { archivedAt: NOW });
    expect(pick(NONE, [linked, gone, node('a')], 'turn')).toEqual({
      picked: new Set(['a']),
      left: 0,
    });
  });

  test('twenty at most, and how many found no place', () => {
    const many = Array.from({ length: 23 }, (_, i) => node(`n${i}`));
    const first = pick(NONE, many, 'add');
    expect(first.picked.size).toBe(MOST_PICKED);
    expect(first.left).toBe(3);
    const more = pick(first.picked, [node('n0'), node('late')], 'turn');
    expect(more.picked).toEqual(first.picked);
    expect(more.left).toBe(1);
  });
});

describe('a whole team', () => {
  const a = hosted('a', { team: team('t1') });
  const b = hosted('b', { team: team('t1') });
  const other = hosted('o', { team: team('t2') });
  const alone = hosted('x');

  test('all of its sessions, and nobody else', () => {
    expect(wholeTeam([a, b], [a, b, other, alone])).toBe('t1');
    expect(wholeTeam([a], [a, b])).toBeNull();
    expect(wholeTeam([a, b, alone], [a, b, alone])).toBeNull();
    expect(wholeTeam([a, b, other], [a, b, other])).toBeNull();
    expect(wholeTeam([alone], [alone])).toBeNull();
  });

  test('one that is archived is not missed, one that sleeps is', () => {
    const put = hosted('p', { team: team('t1'), archivedAt: NOW });
    expect(wholeTeam([a, b], [a, b, put])).toBe('t1');
    expect(
      wholeTeam([a, b], [a, b, hosted('s', { team: team('t1'), state: 'sleeping' })]),
    ).toBeNull();
  });
});

describe('what happens to the text', () => {
  const how = { text: 'Stop and commit', rule: DEFAULT_COLD_RULE, now: NOW, daemon: true };
  const T = MAP_SEVERAL.takes;

  test('who takes it, and why another does not', () => {
    const rows = sendRows(
      [
        hosted('idle'),
        hosted('works', { status: 'busy' }),
        hosted('sleeps', { state: 'sleeping' }),
        hosted('asks', { status: 'waiting' }),
        hosted('away', { state: 'sleeping', liveElsewhere: true }),
        hosted('moves', { moving: {} as SessionMove }),
      ],
      how,
    );
    expect(rows.map((r) => [r.id, r.can, r.words])).toEqual([
      ['idle', true, T.ready],
      ['works', true, T.busy],
      ['sleeps', true, T.asleep],
      ['asks', false, T.waiting],
      ['away', false, T['not-hosted']],
      ['moves', false, T.moving],
    ]);
    expect(sendRows([hosted('idle')], { ...how, daemon: false })[0]).toMatchObject({
      can: false,
      words: T['no-daemon'],
    });
  });

  test('what it costs, where the owner’s rule asks: never for one that gets nothing', () => {
    const large = { context: { tokens: 700_000, window: null } } as Partial<HostedSession>;
    const cost = (over: Partial<HostedSession>, text = how.text) =>
      sendRows([hosted('s', { ...large, ...over })], { ...how, text })[0]?.cost ?? null;
    expect(cost({ state: 'sleeping' })).toContain('700k');
    expect(cost({ state: 'sleeping' }, '/clear')).toBeNull();
    expect(cost({ state: 'sleeping', liveElsewhere: true })).toBeNull();
    expect(
      sendRows([hosted('s', { ...large, state: 'sleeping' })], {
        ...how,
        rule: { on: false, overTokens: 0 },
      })[0]?.cost,
    ).toBeNull();
  });
});

test('no more than so many at a time, in order, and one that is slow holds nobody back', async () => {
  const began: string[] = [];
  const ends = new Map<string, () => void>();
  let most = 0;
  let now = 0;
  const whole = inTurn(['a', 'b', 'c', 'd'], 2, (one) => {
    began.push(one);
    now += 1;
    most = Math.max(most, now);
    return new Promise<void>((done) =>
      ends.set(one, () => {
        now -= 1;
        done();
      }),
    );
  });
  const settle = () => new Promise((done) => setTimeout(done, 0));
  await settle();
  expect(began).toEqual(['a', 'b']);
  ends.get('b')?.();
  await settle();
  expect(began).toEqual(['a', 'b', 'c']);
  ends.get('c')?.();
  await settle();
  ends.get('d')?.();
  ends.get('a')?.();
  await whole;
  expect(began).toEqual(['a', 'b', 'c', 'd']);
  expect(most).toBe(2);
});
