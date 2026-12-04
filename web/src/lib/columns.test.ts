import { describe, expect, test } from 'bun:test';
import type { SessionCard } from '@shared/types';
import { byStatus, toEntries } from './board';
import { columnModes, columnsFit, columnTemplate } from './columns';

function card(id: string, fields: Partial<SessionCard> = {}): SessionCard {
  return {
    id,
    name: null,
    cwd: null,
    project: null,
    ticket: null,
    status: 'idle',
    waitingFor: null,
    host: null,
    branch: null,
    prUrl: null,
    summary: null,
    startedAt: null,
    updatedAt: null,
    endedAt: null,
    archived: false,
    counts: {},
    lastItemAt: 0,
    covers: [],
    ...fields,
  };
}

describe('columnModes', () => {
  const columns = byStatus(
    toEntries(
      [
        card('w', { status: 'waiting' }),
        card('b', { status: 'busy' }),
        card('i', { status: 'idle' }),
        card('e', { status: 'ended' }),
      ],
      'sessions',
    ),
  );

  test('quiet columns are rails until opened; the loud ones are open', () => {
    expect(columnModes(columns, [])).toEqual({
      waiting: 'open',
      busy: 'open',
      idle: 'rail',
      ended: 'rail',
    });
    expect(columnModes(columns, ['ended']).ended).toBe('open');
  });

  test('an empty column is left out, and something is always open', () => {
    const quiet = byStatus(toEntries([card('i', { status: 'idle' })], 'sessions'));
    expect(columnModes(quiet, [])).toEqual({
      waiting: 'empty',
      busy: 'empty',
      idle: 'open',
      ended: 'empty',
    });
  });
});

describe('columnTemplate', () => {
  test('rails are narrow; open columns share the rest of the width evenly; empty ones take none', () => {
    expect(columnTemplate({ waiting: 'open', busy: 'open', idle: 'rail', ended: 'rail' })).toBe(
      'minmax(0,1fr) minmax(0,1fr) 3.25rem 3.25rem',
    );
    expect(columnTemplate({ waiting: 'empty', busy: 'open', idle: 'open', ended: 'rail' })).toBe(
      'minmax(0,1fr) minmax(0,1fr) 3.25rem',
    );
  });
});

describe('columnsFit', () => {
  const modes = { waiting: 'open', busy: 'open', idle: 'rail', ended: 'rail' } as const;
  const all = { waiting: 'open', busy: 'open', idle: 'open', ended: 'open' } as const;

  test('columns stand side by side while every open one holds a card', () => {
    // Two cards of 232, two rails of 52 and three gaps of 20.
    expect(columnsFit(modes, 2 * 232 + 2 * 52 + 3 * 20, 232)).toBe(true);
    expect(columnsFit(modes, 2 * 232 + 2 * 52 + 3 * 20 - 1, 232)).toBe(false);
  });

  test('four open columns need four cards of width, or they stack', () => {
    expect(columnsFit(all, 4 * 232 + 3 * 20, 232)).toBe(true);
    expect(columnsFit(all, 976, 232)).toBe(false);
  });

  test('an empty column takes no room', () => {
    const three = { waiting: 'empty', busy: 'open', idle: 'open', ended: 'rail' } as const;
    expect(columnsFit(three, 2 * 232 + 52 + 2 * 20, 232)).toBe(true);
  });
});
