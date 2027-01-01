import { describe, expect, test } from 'bun:test';
import { type MapPlaces, nodeRect, regionRect } from '@shared/map-layout';
import { creep, type Landing, landingOf, nodeStep, regionStep } from './arrange';

const shop = { key: 'p:shop', x: 0, y: 0, cols: 2, rows: 2 };
const team = { key: 't:t1', x: 864, y: 0, cols: 2, rows: 2 };
const docs = { key: 'f:docs', x: 0, y: 1008, cols: 2, rows: 1 };
const hidden = { key: 'f:rest', x: 3000, y: 0, cols: 2, rows: 1, by: 'person' as const };
const places: MapPlaces = {
  regions: [shop, team, docs, hidden],
  nodes: [
    { key: 's:a', region: 'p:shop', col: 0, row: 0 },
    { key: 's:b', region: 'p:shop', col: 1, row: 0 },
    { key: 's:c', region: 't:t1', col: 0, row: 0 },
    { key: 'c:far/1', region: 'f:docs', col: 0, row: 0 },
  ],
};
/** As the page draws them: a team with a row kept free under its one session. */
const shown = new Map(
  [shop, team, docs].map((r) => [
    r.key,
    { rect: regionRect(r.key === team.key ? { ...r, rows: 1 } : r) },
  ]),
);
const grip = { x: 20, y: 12 };
/** Let go with the card's corner here. */
const drop = (key: string, x: number, y: number) =>
  landingOf(places, shown, { what: 'node', key, grip }, { x: x + grip.x, y: y + grip.y });
const dropRegion = (key: string, x: number, y: number) =>
  landingOf(places, shown, { what: 'region', key, grip }, { x: x + grip.x, y: y + grip.y });
const why = (l: Landing) => (l.can ? 'can' : l.why);

describe('a session let go', () => {
  test('lands in the cell most of it is over, and who stood there takes its own', () => {
    const to = nodeRect(shop, { col: 1, row: 0 });
    const landing = drop('s:a', to.x - 100, to.y + 60);
    if (!landing.can) throw new Error(landing.why);
    expect(landing.change).toEqual({ node: 's:a', col: 1, row: 0 });
    expect(landing.at).toEqual(to);
    expect(landing.places.nodes.slice(0, 2)).toEqual([
      { key: 's:a', region: 'p:shop', col: 1, row: 0, by: 'person' },
      { key: 's:b', region: 'p:shop', col: 0, row: 0 },
    ]);
    expect(landing.swaps).toBe('s:b');
    const free = nodeRect(shop, { col: 1, row: 1 });
    expect(drop('s:a', free.x, free.y)).toMatchObject({ can: true, at: free, swaps: null });
  });

  test('stays where it was over its own cell and over the ground', () => {
    const own = nodeRect(shop, { col: 0, row: 0 });
    expect(why(drop('s:a', own.x + 90, own.y + 60))).toBe('back');
    expect(why(drop('s:a', -2000, -2000))).toBe('back');
    expect(why(drop('s:none', own.x, own.y))).toBe('back');
  });

  test('over a team it may join it, over another project it may not', () => {
    const inTeam = nodeRect(team, { col: 1, row: 0 });
    expect(drop('s:a', inTeam.x, inTeam.y)).toEqual({
      can: false,
      why: 'team',
      team: 't1',
      at: regionRect({ ...team, rows: 1 }),
    });
    // Under its last session is the map's ground, though the team has that row for more.
    const kept = nodeRect(team, { col: 1, row: 1 });
    expect(why(drop('s:a', kept.x, kept.y + 24))).toBe('back');
    const inDocs = nodeRect(docs, { col: 1, row: 0 });
    expect(why(drop('s:a', inDocs.x, inDocs.y))).toBe('other');
    // Where teams are not arranged, as in the simple mode, a team is a region like another.
    const held = { what: 'node' as const, key: 's:a', grip };
    expect(why(landingOf(places, shown, held, { x: inTeam.x + 20, y: inTeam.y + 12 }, false))).toBe(
      'other',
    );
    // One of a linked computer is in no team of this one.
    expect(why(drop('c:far/1', inTeam.x, inTeam.y))).toBe('other');
    // And a region nobody sees is ground.
    expect(why(drop('s:a', hidden.x + 24, hidden.y + 96))).toBe('back');
  });
});

describe('a region let go', () => {
  test('lands on the nearest step where there is room', () => {
    const landing = dropRegion('f:docs', 1010, 1513);
    expect(landing).toMatchObject({ can: true, change: { region: 'f:docs', x: 1008, y: 1512 } });
    expect(why(dropRegion('f:docs', 5, 1005))).toBe('back');
  });

  test('not on another: those in the way are named, and one nobody sees is not in it', () => {
    const landing = dropRegion('f:docs', 900, 24);
    if (landing.can || landing.why !== 'taken') throw new Error('it landed');
    expect(landing.others).toEqual([regionRect(team)]);
    expect(why(dropRegion('f:docs', 3000, 0))).toBe('can');
  });
});

describe('by the keys', () => {
  test('a session goes a cell at a time, to its region’s edge', () => {
    expect(nodeStep(places, 's:a', 'ArrowRight')?.change).toEqual({ node: 's:a', col: 1, row: 0 });
    expect(nodeStep(places, 's:a', 'ArrowDown')?.change).toEqual({ node: 's:a', col: 0, row: 1 });
    expect(nodeStep(places, 's:a', 'ArrowLeft')).toBeNull();
    expect(nodeStep(places, 's:none', 'ArrowDown')).toBeNull();
  });

  test('a region goes a little, or past what is in the way', () => {
    expect(regionStep(places, shown, 'p:shop', 'ArrowUp')?.change).toEqual({
      region: 'p:shop',
      x: 0,
      y: -96,
    });
    const past = regionStep(places, shown, 'p:shop', 'ArrowRight');
    const right = regionRect(team).x + regionRect(team).w;
    // The first step of 24 with 48 between them.
    expect(past?.at.x).toBeGreaterThanOrEqual(right + 48);
    expect(past?.at.x).toBeLessThan(right + 48 + 24);
    expect(regionStep(places, shown, 'p:none', 'ArrowUp')).toBeNull();
  });
});

test('at the window’s edge the map comes along, faster the nearer the edge', () => {
  const size = { width: 800, height: 600 };
  expect(creep({ x: 400, y: 300 }, size)).toBeNull();
  expect(creep({ x: 0, y: 300 }, size)).toEqual({ x: 14, y: 0 });
  expect(creep({ x: 784, y: 616 }, size)).toEqual({ x: -7, y: -14 });
});
