import type { BoardSearch } from '@/lib/search';

// The board view the user last had, so the breadcrumb's "Board" leads back to it.
let last: BoardSearch = {};

export function rememberBoardSearch(search: BoardSearch): void {
  last = search;
}

export function lastBoardSearch(): BoardSearch {
  return last;
}

// The session last opened, so the board can put the focus back on its card.
let visited: string | null = null;

export function rememberVisit(session: string): void {
  visited = session;
}

export function takeVisit(): string | null {
  const session = visited;
  visited = null;
  return session;
}
