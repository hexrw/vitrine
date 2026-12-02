// The contract between the server and the UI. Types only: nothing here runs.

export const ITEM_KINDS = [
  'video',
  'image',
  'diagram',
  'pdf',
  'html',
  'text',
  'file',
  'link',
  'note',
] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

export type SessionStatus = 'busy' | 'waiting' | 'idle' | 'ended';

export interface Chapter {
  /** Seconds from the start of the video. */
  t: number;
  label: string;
}

export interface ItemMeta {
  duration?: number | null;
  chapters?: Chapter[];
  crop?: { x: number; y: number; w: number; h: number } | null;
  viewport?: { width: number; height: number } | null;
  url?: string | null;
  browser?: string | null;
  source?: string | null;
}

export interface Item {
  id: number;
  sessionId: string;
  kind: ItemKind;
  title: string | null;
  caption: string | null;
  /** Heading the item is grouped under on the session page, e.g. "Before". */
  section: string | null;
  objectKey: string | null;
  posterKey: string | null;
  /** A small JPEG of an image, for grids and board covers. */
  thumbKey: string | null;
  url: string | null;
  body: string | null;
  meta: ItemMeta;
  size: number | null;
  width: number | null;
  height: number | null;
  createdAt: number;
}

export interface Session {
  id: string;
  name: string | null;
  cwd: string | null;
  project: string | null;
  ticket: string | null;
  status: SessionStatus;
  waitingFor: string | null;
  host: string | null;
  branch: string | null;
  prUrl: string | null;
  summary: string | null;
  startedAt: number | null;
  updatedAt: number | null;
  endedAt: number | null;
  archived: boolean;
}

export interface SessionCard extends Session {
  counts: Partial<Record<ItemKind, number>>;
  lastItemAt: number;
  /** Up to four image keys (thumbnails or video posters), newest first. */
  covers: string[];
}

export interface BoardResponse {
  host: string;
  now: number;
  sessions: SessionCard[];
}

export interface SessionResponse {
  session: Session;
  items: Item[];
  now: number;
}

export interface SessionPatch {
  archived?: boolean;
  summary?: string;
  ticket?: string;
  prUrl?: string;
  name?: string;
}

export interface ItemPatch {
  title?: string;
  caption?: string;
  section?: string | null;
}
