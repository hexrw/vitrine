// A plan limit in the stream of a session through the Agent SDK (src/server/sdk-live.ts): which end
// of a turn is a stop that can be carried on, and which is not. The messages are
// tests/fixtures/sdk-limit-by-hand.jsonl, written from the SDK's types and not recorded.
import { expect, test } from 'bun:test';
import { join } from 'node:path';
import type {
  SDKAssistantMessage,
  SDKMessage,
  SDKRateLimitEvent,
} from '@anthropic-ai/claude-agent-sdk';
import { readSdkMessage, type SdkLive, sdkLive } from '../src/server/sdk-live.ts';

const SID = '00000000-0000-4000-8000-00000000000a';
const RESET = 1_800_000_000_000;
/** Four hours before the reset: when the first row was said. */
const START = RESET - 4 * 3_600_000;

interface Row {
  at: number;
  turn: number;
  message: SDKMessage;
}
const rows = (await Bun.file(join(import.meta.dir, 'fixtures/sdk-limit-by-hand.jsonl')).text())
  .split('\n')
  .filter(Boolean)
  .map((line) => JSON.parse(line) as Row)
  .filter((row) => row.message);

const read = (given: readonly Row[], from: SdkLive = sdkLive(SID)): SdkLive =>
  given.reduce((state, { at, message }) => readSdkMessage(state, message, START + at).state, from);
const turn = (n: number) => rows.filter((row) => row.turn === n);
const isEvent = (m: SDKMessage): m is SDKRateLimitEvent => m.type === 'rate_limit_event';
const isSaid = (m: SDKMessage): m is SDKAssistantMessage => m.type === 'assistant';
/** The turn a limit refused, its event or its message another. */
const refused = (over: {
  event?: Partial<SDKRateLimitEvent['rate_limit_info']>;
  said?: Partial<SDKAssistantMessage>;
}) =>
  turn(2).map((row): Row => {
    const { message: m } = row;
    if (isEvent(m)) {
      return {
        ...row,
        message: { ...m, rate_limit_info: { ...m.rate_limit_info, ...over.event } },
      };
    }
    return isSaid(m) ? { ...row, message: { ...m, ...over.said } } : row;
  });

test('a turn the limit refused is a stop, until the session goes on', () => {
  expect(sdkLive(SID).stop).toBeUndefined();
  const warned = read(turn(1));
  expect(warned.stop).toBeNull();
  const stopped = read(turn(2), warned);
  expect(stopped.stop).toEqual({
    key: '00000000-0000-4000-8000-000000000007',
    at: START + 60_320,
    window: 'five_hour',
    resetsAt: RESET,
  });
  expect(read(turn(3).slice(0, 1), stopped).stop).toBeNull();
  expect(read(turn(3), stopped)).toMatchObject({ stop: null, spent: null });
});

test('a second request refused under the same limit is another stop, without another event', () => {
  const first = read(turn(2));
  const uuid = crypto.randomUUID();
  const again = refused({ said: { uuid } }).filter((r) => !isEvent(r.message));
  expect(read(again, first).stop).toMatchObject({ key: uuid, resetsAt: RESET });
});

test('not a stop: a busy moment, extra usage that carries on, and what has no reset to wait for', () => {
  // A 429 with no limit said to be reached.
  expect(read(turn(2).filter((r) => !isEvent(r.message))).stop).toBeNull();
  // The limit refused, and extra usage answered.
  expect(read(refused({ said: { error: undefined } })).stop).toBeNull();
  expect(read(refused({ event: { rateLimitType: 'overage' } })).stop).toBeNull();
  expect(read(refused({ event: { errorCode: 'credits_required' } })).stop).toBeNull();
  // It reset before the turn ended.
  expect(read(refused({ event: { resetsAt: START / 1000 } })).stop).toBeNull();
});

test('a limit that names no reset is a stop all the same: the readings may know it', () => {
  expect(read(refused({ event: { resetsAt: undefined } })).stop).toMatchObject({ resetsAt: null });
});
