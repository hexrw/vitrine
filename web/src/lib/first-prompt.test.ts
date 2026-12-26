import { describe, expect, test } from 'bun:test';
import type { ChatItem } from '@shared/types';
import { firstSent, parseFirstPrompts, transcriptHasFirst, withFirstPrompt } from './first-prompt';

const DAY = 86_400_000;
const NOW = 10 * DAY;
const kept = { text: 'Add the tax line', at: NOW };
const prompt = { kind: 'prompt', id: 'p1', text: 'Add the tax line' } as unknown as ChatItem;
const note = { kind: 'note', id: 'n1' } as unknown as ChatItem;

describe('the first prompt, until the transcript shows it', () => {
  test('kept for the tab: read back, one of yesterday and a broken one left out', () => {
    const raw = JSON.stringify({
      a: kept,
      old: { text: 'x', at: NOW - 2 * DAY },
      empty: { text: ' ', at: NOW },
      odd: 3,
    });
    expect(parseFirstPrompts(raw, NOW)).toEqual({ a: kept });
    for (const bad of [null, '', '{', '[]', '7']) expect(parseFirstPrompts(bad, NOW)).toEqual({});
  });

  test('kept by session, the newest twenty; forgotten by one', () => {
    let all = withFirstPrompt({}, 'a', kept);
    expect(all).toEqual({ a: kept });
    expect(withFirstPrompt(all, 'b', { text: '  ', at: NOW })).toEqual({ a: kept });
    for (let i = 0; i < 25; i++) all = withFirstPrompt(all, `s${i}`, { text: 'x', at: NOW + i });
    expect(Object.keys(all)).toHaveLength(20);
    expect(all.a).toBeUndefined();
    expect(withFirstPrompt({ a: kept }, 'a', null)).toEqual({});
  });

  test('the transcript has it once it holds a prompt, or more than the page read', () => {
    expect(transcriptHasFirst(undefined)).toBe(false);
    expect(transcriptHasFirst({ items: [], from: null })).toBe(false);
    expect(transcriptHasFirst({ items: [note], from: null })).toBe(false);
    expect(transcriptHasFirst({ items: [note, prompt], from: null })).toBe(true);
    expect(transcriptHasFirst({ items: [note], from: 4096 })).toBe(true);
  });

  test('Starting, then sent as Claude works; not sent when the session stopped', () => {
    const stopped = 'the session stopped';
    const known = { read: true, now: NOW + 5_000, stopped };
    expect(firstSent(null, { running: true, busy: false, ...known })).toBeNull();
    expect(firstSent(kept, { running: true, busy: false, ...known })).toMatchObject({
      text: 'Add the tax line',
      state: 'sent',
      starting: true,
    });
    const working = firstSent(kept, { running: true, busy: true, ...known });
    expect(working?.state).toBe('sent');
    expect(working?.starting).toBeUndefined();
    expect(firstSent(kept, { running: false, busy: false, ...known })).toMatchObject({
      state: 'failed',
      error: stopped,
    });
    // The conversation not read yet: nothing is said of a session started a while ago.
    const unread = { ...known, read: false };
    expect(firstSent(kept, { running: true, busy: false, ...unread })).not.toBeNull();
    expect(firstSent(kept, { running: false, busy: false, ...unread })).toBeNull();
    expect(
      firstSent(kept, { running: true, busy: false, ...unread, now: NOW + 61_000 }),
    ).toBeNull();
  });
});
