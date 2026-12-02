import type { BoardSearch } from '@/lib/search';

// The board view the user last had, so "All sessions" leads back to it.
let last: BoardSearch = {};

export function rememberBoardSearch(search: BoardSearch): void {
  last = search;
}

export function lastBoardSearch(): BoardSearch {
  return last;
}
