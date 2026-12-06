import { describe, expect, test } from 'bun:test';
import { parseSearchWith } from '@tanstack/react-router';
import { parseTerminalsSearch } from './route-search';

// The router's own reading of an address's search, as the app's router uses it (the default).
const read = parseSearchWith(JSON.parse);

describe('the Sessions page search', () => {
  test('?new with or without a value opens the new session dialog', () => {
    for (const search of ['?new', '?new=', '?new=1', '?new=true']) {
      expect(parseTerminalsSearch(read(search))).toEqual({ new: true });
    }
  });

  test('anything else opens nothing', () => {
    for (const search of ['', '?new=0', '?new=false', '?new=no', '?other']) {
      expect(parseTerminalsSearch(read(search))).toEqual({});
    }
  });
});
