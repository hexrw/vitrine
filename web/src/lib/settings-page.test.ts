import { describe, expect, test } from 'bun:test';
import { SETTING_GROUPS, SETTINGS } from '@shared/settings-registry';
import type { AppSettings, SettingDefinition } from '@shared/types';
import {
  anchorOf,
  changedOf,
  currentGroup,
  groupAsked,
  groupHref,
  groupOn,
  headingOf,
  INDEX_HEADINGS,
  inIndexOrder,
  isChanged,
  markWords,
  matches,
  matchesRow,
  matchesText,
  namesGroup,
  pageGroups,
  rowsOf,
  searchedGroups,
  sectionAnchor,
  sectionsOf,
  sectionTitles,
  settingValue,
  stepGroup,
  underHeadings,
  valueText,
} from './settings-page';

const def = (key: string): SettingDefinition => {
  const found = SETTINGS.find((s) => s.key === key);
  if (!found) throw new Error(key);
  return found;
};
const DEFAULTS = Object.fromEntries(
  SETTINGS.map((s) => [s.key, s.default]),
) as unknown as AppSettings;
const WORDS = { on: 'On', off: 'Off', none: 'None' };

describe('a search over the settings', () => {
  test('finds a setting by its name, description, key or a choice; every word must be there', () => {
    expect(matches(def('accent'), 'accent')).toBe(true);
    expect(matches(def('accent'), 'focus ring')).toBe(true);
    expect(matches(def('accent'), 'graphite')).toBe(true);
    expect(matches(def('terminalFontSize'), 'TERMINALFONT')).toBe(true);
    expect(matches(def('accent'), 'ring blink')).toBe(false);
    expect(SETTINGS.filter((s) => matches(s, 'cursor')).map((s) => s.key)).toEqual([
      'terminalCursor',
      'terminalCursorBlink',
      // Cursor is an editor too.
      'editorProgram',
    ]);
    expect(matchesText('Heavy slot One heavy command', 'heavy')).toBe(true);
    expect(matches(def('theme'), '  ')).toBe(true);
  });
});

describe('a search over a group’s rows', () => {
  test('all of its words must be in one row, not spread over two', () => {
    const rows = ['Pair a device with a code', 'The address of this computer'];
    expect(matchesRow(rows, 'pair code')).toBe(true);
    expect(matchesRow(rows, 'this computer')).toBe(true);
    expect(matchesRow(rows, 'pair address')).toBe(false);
    expect(matchesRow(rows, '')).toBe(true);
    expect(matchesRow([], 'pair')).toBe(false);
  });

  test('a group’s own name, typed whole, asks for the whole group', () => {
    expect(namesGroup('Remote access', 'remote access ')).toBe(true);
    expect(namesGroup('Remote access', 'remote')).toBe(false);
    expect(namesGroup('Usage', '')).toBe(false);
  });
});

describe('what differs from the defaults', () => {
  test('a value against its default; an unordered list by its items only', () => {
    expect(isChanged(def('accent'), 'blue')).toBe(false);
    expect(isChanged(def('accent'), 'pink')).toBe(true);
    expect(isChanged(def('sidebarHidden'), [])).toBe(false);
    expect(isChanged(def('sidebarHidden'), ['days'])).toBe(true);
    const order = def('sidebarOrder');
    const usual = order.default as string[];
    expect(isChanged(order, [...usual])).toBe(false);
    expect(isChanged(order, [...usual].reverse())).toBe(true);
  });

  test('a group’s changed settings; a field an older server leaves out is its default', () => {
    const settings = { ...DEFAULTS, accent: 'teal', textSize: 'large' } as AppSettings;
    const appearance = SETTINGS.filter((s) => s.group === 'appearance');
    expect(changedOf(appearance, settings).map((s) => s.key)).toEqual(['accent', 'textSize']);
    const older = { ...DEFAULTS } as Partial<AppSettings>;
    delete older.glass;
    expect(settingValue(older as AppSettings, def('glass'))).toBe('full');
  });
});

describe('a value in words', () => {
  test('choices, numbers with their unit, on or off, a list, null', () => {
    expect(valueText(def('accent'), 'teal', WORDS)).toBe('Teal');
    expect(valueText(def('terminalFontSize'), 13, WORDS)).toBe('13 px');
    expect(valueText(def('terminalLineHeight'), 1.15, WORDS)).toBe('1.15');
    expect(valueText(def('terminalCursorBlink'), false, WORDS)).toBe('Off');
    expect(valueText(def('sidebarHidden'), ['days', 'usage'], WORDS)).toBe('Day by day, Usage');
    expect(valueText(def('sidebarHidden'), [], WORDS)).toBe('None');
    expect(valueText(def('videoRetentionDays'), null, WORDS)).toBe('keep videos for good');
    expect(valueText(def('terminalFontName'), '', WORDS)).toBe('None');
  });
});

describe('the group index', () => {
  const LAID_OUT = ['appearance', 'terminal', 'slot', 'retention'];
  const OWN = { slot: 'Heavy commands' };

  test('every group of the registry, the laid-out ones first in the page’s order', () => {
    const groups = pageGroups(SETTING_GROUPS, LAID_OUT, OWN);
    expect(groups.slice(0, 4)).toEqual([
      { id: 'appearance', label: 'Appearance' },
      { id: 'terminal', label: 'Terminal' },
      { id: 'slot', label: 'Heavy commands' },
      { id: 'retention', label: 'Retention' },
    ]);
    const ids = groups.map((g) => g.id);
    for (const g of SETTING_GROUPS) expect(ids).toContain(g.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test('a group added to the registry shows in the index by itself, after the laid-out ones', () => {
    const later = [
      ...SETTING_GROUPS,
      { id: 'prompts', label: 'Permission prompts', description: '' },
    ];
    const groups = pageGroups(later, LAID_OUT, OWN);
    expect(groups.at(-1)).toEqual({ id: 'prompts', label: 'Permission prompts' });
    expect(pageGroups([], ['slot', 'gone'], OWN)).toEqual([
      { id: 'slot', label: 'Heavy commands' },
    ]);
  });

  test('the group the page is at follows the scroll', () => {
    const tops = [
      { id: 'a', top: 120 },
      { id: 'b', top: 700 },
      { id: 'c', top: 1400 },
    ];
    expect(currentGroup(tops, 160)).toBe('a');
    expect(
      currentGroup(
        tops.map((t) => ({ ...t, top: t.top - 600 })),
        160,
      ),
    ).toBe('b');
    expect(
      currentGroup(
        tops.map((t) => ({ ...t, top: t.top - 2000 })),
        160,
      ),
    ).toBe('c');
    expect(
      currentGroup(
        tops.map((t) => ({ ...t, top: t.top + 500 })),
        160,
      ),
    ).toBe('a');
    expect(currentGroup(tops, 160, true)).toBe('c');
    expect(currentGroup([], 160)).toBeNull();
    // At the end, a group just jumped to that cannot reach the line stays the current one.
    const end = tops.map((t) => ({ ...t, top: t.top - 400 }));
    expect(currentGroup(end, 160, true, 'b')).toBe('b');
    expect(currentGroup(end, 160, true, 'a')).toBe('c');
  });

  test('the next and previous group stay at the ends', () => {
    const ids = ['a', 'b', 'c'];
    expect(stepGroup(ids, 'a', 1)).toBe('b');
    expect(stepGroup(ids, 'c', 1)).toBe('c');
    expect(stepGroup(ids, 'a', -1)).toBe('a');
    expect(stepGroup(ids, null, 1)).toBe('a');
    expect(stepGroup(ids, null, -1)).toBe('c');
    expect(stepGroup([], 'a', 1)).toBeNull();
  });
});

describe('a search’s words marked in a setting', () => {
  test('every word, case ignored; overlapping words make one mark', () => {
    expect(markWords('Accept by themselves', 'accept')).toEqual([
      { text: 'Accept', hit: true },
      { text: ' by themselves', hit: false },
    ]);
    expect(markWords('Permission prompts', 'prompt PERM')).toEqual([
      { text: 'Perm', hit: true },
      { text: 'ission ', hit: false },
      { text: 'prompt', hit: true },
      { text: 's', hit: false },
    ]);
    expect(markWords('cursor', 'curs urso')).toEqual([
      { text: 'curso', hit: true },
      { text: 'r', hit: false },
    ]);
    expect(markWords('Wait first', 'permission')).toEqual([{ text: 'Wait first', hit: false }]);
    expect(markWords('Theme', '')).toEqual([{ text: 'Theme', hit: false }]);
  });
});

describe('one group at a time', () => {
  const groups = [
    { id: 'mode', label: 'Mode' },
    { id: 'providers', label: 'Pull requests and tickets' },
  ];

  test('the group an address asks for: its search, or the hash of an older link', () => {
    expect(groupAsked('providers', '')).toBe('providers');
    expect(groupAsked('mode', '#settings-providers')).toBe('mode');
    expect(groupAsked(undefined, '#settings-providers')).toBe('providers');
    expect(groupAsked(undefined, 'settings-chat-hooks')).toBe('chat-hooks');
    for (const hash of ['', '#', '#main', '#settings-']) {
      expect(groupAsked(undefined, hash)).toBeNull();
    }
    expect(groupHref('chat-hooks')).toBe('/settings?group=chat-hooks');
    expect(anchorOf('mode')).toBe('settings-mode');
  });

  test('the group shown: the one asked for; else the first, and on a phone the list', () => {
    expect(groupOn(groups, 'providers', false)).toBe('providers');
    expect(groupOn(groups, 'providers', true)).toBe('providers');
    // One the mode hides, or one that is gone.
    expect(groupOn(groups, 'master', false)).toBe('mode');
    expect(groupOn(groups, 'master', true)).toBeNull();
    expect(groupOn(groups, null, false)).toBe('mode');
    expect(groupOn(groups, null, true)).toBeNull();
    expect(groupOn([], null, false)).toBeNull();
  });
});

describe('sectionsOf: a long group’s settings under titles', () => {
  const inGroup = (id: string) => SETTINGS.filter((d) => d.group === id);
  const sectioned = SETTING_GROUPS.filter((g) => sectionsOf(inGroup(g.id)).length > 0);

  test('every group of more than ten settings has sections, Sessions among them; and a shorter one', () => {
    const long = SETTING_GROUPS.filter((g) => inGroup(g.id).length > 10).map((g) => g.id);
    // Permission prompts are fewer, and hold three things: accepted, declined, and what never runs.
    // So are notifications, one of which is a row for every kind.
    const fewer = ['permissions', 'notifications'] as const;
    expect(sectioned.map((g) => g.id).sort()).toEqual([...long, ...fewer].sort());
    expect(long).toContain('sessions');
  });

  test('the index lists their names, and none for a group of one card', () => {
    expect(sectionTitles(inGroup('sessions'))).toContain('Instructions');
    expect(sectionTitles(inGroup('sessions'))).toHaveLength(sectionsOf(inGroup('sessions')).length);
    expect(sectionTitles(inGroup('retention'))).toEqual([]);
  });

  test('each setting of such a group is in one section, none is left over or drawn twice', () => {
    for (const group of sectioned) {
      const defs = inGroup(group.id);
      const sections = sectionsOf(defs);
      // But for one switch over all of them, which has no title and comes first.
      expect(sections.slice(1).map((s) => s.title)).not.toContain(null);
      if (sections[0]?.title === null) expect(sections[0].defs).toHaveLength(1);
      const drawn = sections.flatMap((s) => s.defs.map((d) => d.key));
      expect([...drawn].sort()).toEqual(defs.map((d) => d.key).sort());
      // A heading over most of the group would say nothing.
      for (const s of sections) expect(s.defs.length).toBeLessThanOrEqual(8);
      // Each has a place of its own to jump to, told from a group's (groupAsked).
      const anchors = sections.map((s) => sectionAnchor(group.id, s.title ?? ''));
      expect(new Set(anchors).size).toBe(sections.length);
      for (const anchor of anchors) expect(groupAsked(undefined, `#${anchor}`)).toBeNull();
    }
  });

  test('sections come where the registry first names them, their settings in its order', () => {
    const sections = sectionsOf(inGroup('sessions'));
    expect(sections[0]?.title).toBe('The list');
    expect(sections[0]?.defs.slice(0, 3).map((d) => d.key)).toEqual([
      'sessionsGroup',
      'sessionsOrder',
      'sessionsDensity',
    ]);
  });

  test('the switch for every notification stands over what it switches', () => {
    const [first, ...rest] = sectionsOf(inGroup('notifications'));
    expect([first?.title, first?.defs.map((d) => d.key)]).toEqual([null, ['systemNotifications']]);
    expect(rest.map((s) => s.title)).toEqual([
      'Where they show',
      'Notify me about',
      'How they come',
    ]);
  });

  test('a setting with no section among some with one comes last, under no title', () => {
    const [a, b] = inGroup('appearance');
    if (!a || !b) throw new Error('two settings of appearance');
    expect(sectionsOf([a, b])).toEqual([]);
    const coloured = { ...b, section: 'Colour' };
    const colour = { title: 'Colour', defs: [coloured] };
    expect(sectionsOf([coloured, a])).toEqual([colour, { title: null, defs: [a] }]);
    expect(sectionsOf([a, coloured])).toEqual([{ title: null, defs: [a] }, colour]);
  });

  test('a section’s place is its words, plain', () => {
    expect(sectionAnchor('sessions', 'The Mac’s own sleep')).toBe(
      'section-sessions-the-mac-s-own-sleep',
    );
  });
});

describe('a search in the simple mode', () => {
  const GROUPS = [
    { id: 'sessions', label: 'Sessions' },
    { id: 'providers', label: 'Pull requests and tickets' },
    { id: 'vault', label: 'Vault' },
  ];
  const search = (query: string, found: string[], here: string[], advanced: string[]) => {
    const { shown, hidden } = searchedGroups(GROUPS, query, {
      finds: (id) => found.includes(id),
      here: (id) => here.includes(id),
      advanced: (id) => advanced.includes(id),
    });
    return { shown: shown.map((g) => g.id), hidden: hidden.map((g) => g.label) };
  };

  test('names the groups that only Advanced mode has', () => {
    expect(search('github', ['providers'], ['sessions'], ['sessions', 'providers'])).toEqual({
      shown: [],
      hidden: ['Pull requests and tickets'],
    });
    expect(
      search('session', ['sessions', 'providers'], ['sessions'], ['sessions', 'providers']),
    ).toEqual({ shown: ['sessions'], hidden: ['Pull requests and tickets'] });
  });

  test('names none that neither mode shows here, and none without a search', () => {
    expect(search('vault', ['vault'], ['sessions'], ['sessions'])).toEqual({
      shown: [],
      hidden: [],
    });
    expect(search('', ['sessions', 'providers'], ['sessions'], ['providers'])).toEqual({
      shown: ['sessions'],
      hidden: [],
    });
  });
});

describe('the index', () => {
  const groups = [...SETTING_GROUPS, { id: 'not-named-yet', label: 'New' }];
  test('five headings, each with groups, every group once, in the page’s order', () => {
    const ordered = inIndexOrder(groups);
    const under = underHeadings(ordered);
    expect(under.map((h) => h.heading)).toEqual([...INDEX_HEADINGS]);
    expect(under.flatMap((h) => h.groups)).toEqual(ordered);
    expect(ordered).toHaveLength(groups.length);
    expect(ordered[0]?.id).toBe('mode');
  });
  test('a group no heading names is this computer’s; Retention, which ends with Uninstall, is last', () => {
    expect(headingOf('not-named-yet')).toBe('computer');
    expect(headingOf('computers')).toBe('connections');
    expect(
      inIndexOrder(groups)
        .slice(-2)
        .map((g) => g.id),
    ).toEqual(['not-named-yet', 'retention']);
  });
  test('Glass has no row: its key stays in the registry and does nothing', () => {
    expect(SETTINGS.some((s) => s.key === 'glass')).toBe(true);
    expect(rowsOf(SETTINGS).map((s) => s.key)).toEqual(
      SETTINGS.filter((s) => s.key !== 'glass').map((s) => s.key),
    );
  });
});
