import { describe, expect, test } from 'bun:test';
import { pathTyped, projectChoices } from './project-choices';

const SHOP = { name: 'shop', folder: '~/Projects/shop' };
const CATALOG = { name: 'catalog', folder: '~/Projects/catalog' };

const offered = (query: string, projects = [SHOP, CATALOG], resume = false) => {
  const { rows, none } = projectChoices({
    query,
    projects,
    textsOf: (p) => [p.name, p.folder],
    all: resume ? 'All projects every project' : null,
    other: 'Another folder… other path',
    github: resume ? null : 'From GitHub… clone repository repo',
  });
  return {
    none,
    rows: rows.map((r) =>
      r.kind === 'project' ? r.project.name : r.kind === 'use-folder' ? `use ${r.path}` : r.kind,
    ),
  };
};

describe('a path typed', () => {
  test('is an absolute one or one in the home folder', () => {
    expect(pathTyped('/Users/me/Projects/shop')).toBe('/Users/me/Projects/shop');
    expect(pathTyped('  ~/Projects/my shop ')).toBe('~/Projects/my shop');
    expect(pathTyped('~')).toBe('~');
    expect(pathTyped('shop')).toBeNull();
    expect(pathTyped('Projects/shop')).toBeNull();
    expect(pathTyped('~shop')).toBeNull();
    expect(pathTyped('')).toBeNull();
  });
});

describe('the Project list', () => {
  test('opened, offers the projects and then the ways on', () => {
    expect(offered('')).toEqual({ none: false, rows: ['shop', 'catalog', 'other', 'github'] });
    expect(offered('', [SHOP], true)).toEqual({ none: false, rows: ['all', 'shop', 'other'] });
  });

  test('takes a path typed first, with no project known and with some', () => {
    expect(offered('~/Projects/shop', [])).toEqual({
      none: false,
      rows: ['use ~/Projects/shop', 'other', 'github'],
    });
    expect(offered('~/Projects/shop')).toEqual({
      none: false,
      rows: ['use ~/Projects/shop', 'shop', 'other', 'github'],
    });
    expect(offered('/srv/shop', [], true)).toEqual({
      none: false,
      rows: ['use /srv/shop', 'other'],
    });
  });

  test('keeps the ways on for a name nothing goes by, and says that no project does', () => {
    expect(offered('shop', [])).toEqual({ none: true, rows: ['other', 'github'] });
    expect(offered('invoices')).toEqual({ none: true, rows: ['other', 'github'] });
  });

  test('puts what the words name first, so Enter takes it', () => {
    expect(offered('cat')).toEqual({ none: false, rows: ['catalog', 'other', 'github'] });
    expect(offered('another')).toEqual({ none: false, rows: ['other', 'github'] });
    expect(offered('github')).toEqual({ none: false, rows: ['github', 'other'] });
  });
});
