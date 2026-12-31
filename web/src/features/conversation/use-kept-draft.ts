// A session's draft, or the Master page's, kept by the server, so that it follows the owner between devices (docs/chat.md,
// "The draft"): runs lib/draft-sync.ts for the box that is drawn. This browser's own copy
// (lib/chat-draft.ts) draws the box at once and holds while the server is away.
import type { KeptDraft, KeptDraftInput, KeptDraftResponse } from '@shared/types';
import { useEffect, useRef, useState } from 'react';
import { ApiError, jsonBody } from '@/api/client';
import { onDraftNews } from '@/api/draft-news';
import { after } from '@/api/event-stream';
import { hostedApi } from '@/api/hosted';
import { readStored, writeStored } from '@/hooks/use-stored';
import {
  type ChatDraft,
  DRAFTS_KEY,
  type DraftLevel,
  levelDraft,
  type PreparedPrompt,
  parseDrafts,
} from '@/lib/chat-draft';
import { type BoxNow, DraftSync } from '@/lib/draft-sync';
import { lasts } from '@/lib/words-body';

/** This browser, for telling its own earlier saves from another device's. */
const BROWSER_KEY = 'vitrine.browser';
const word = () => Math.random().toString(36).slice(2, 12);
let page: string | null = null;
/** This page's id: `<browser>-<page load>`. */
function pageId(): string {
  if (page) return page;
  let browser = readStored(BROWSER_KEY);
  if (!browser || !/^[a-z0-9]{1,20}$/.test(browser)) {
    browser = word();
    writeStored(BROWSER_KEY, browser);
  }
  page = `${browser}-${word()}`;
  return page;
}

/**
 * This page as it writes into the draft of a session whose box it does not draw (a file let go on a
 * card): a page of its own, so a box drawn meanwhile reads what it saved.
 */
export const cardPage = (): string => `${pageId()}-card`;

const path = (hostedId: string) => `/${encodeURIComponent(hostedId)}/chat/kept-draft`;
/** The most bytes a draft saved as its page is left may carry (browsers allow 64 kB in all). */
const KEEPALIVE_MAX = 60_000;

/** The server's draft of a session; null while nothing is written. */
export const readKeptDraft = async (hostedId: string): Promise<KeptDraft | null> =>
  (await hostedApi<KeptDraftResponse>(path(hostedId))).draft;

/** Saves it, as `page`; what stands there then, or `refused` when the server will not keep it. */
export async function saveKeptDraft(
  hostedId: string,
  input: Omit<KeptDraftInput, 'page'>,
  leaving: boolean,
  page = pageId(),
): Promise<KeptDraft | null | 'refused'> {
  const body = jsonBody({ page, ...input } satisfies KeptDraftInput);
  try {
    const { draft } = await hostedApi<KeptDraftResponse>(path(hostedId), {
      method: 'PUT',
      body,
      keepalive: leaving && lasts(body, KEEPALIVE_MAX),
    });
    return draft;
  } catch (error) {
    // Too long, a session gone, a server from before drafts: asking again changes nothing.
    if (error instanceof ApiError && error.status >= 400 && error.status < 500) return 'refused';
    throw error;
  }
}

export interface KeptDraftBox {
  /** Tells what the box holds after each change; how level the browser's copy is then. */
  changed(box: BoxNow): DraftLevel | undefined;
  /** What another device wrote, while this box keeps its own text; null: nothing. */
  other: KeptDraft | null;
  /** Puts it in the box. */
  takeOther(): void;
  /** Keeps the box's own text, here and at the server. */
  keepOwn(): void;
}

/**
 * Follows the draft of `hostedId` (MASTER_DRAFT: the Master page's; null: a box that keeps none) from
 * the box as it was drawn (`box`, from the copy `copy`).
 */
export function useKeptDraft(
  hostedId: string | null,
  drawn: { box: BoxNow; copy: ChatDraft | null },
  into: {
    cursor(): boolean;
    take(draft: Pick<KeptDraft, 'text' | 'caret' | 'files' | 'picks'>): void;
    prepare(prepared: PreparedPrompt[]): void;
  },
): KeptDraftBox {
  const [other, setOther] = useState<KeptDraft | null>(null);
  const sync = useRef<DraftSync | null>(null);
  const now = useRef({ drawn, into });
  now.current = { drawn, into };

  useEffect(() => {
    if (!hostedId) return;
    const one = new DraftSync({
      page: pageId(),
      box: now.current.drawn.box,
      copy: now.current.drawn.copy,
      now: () => Date.now(),
      after,
      read: () => readKeptDraft(hostedId),
      save: (input, leaving) => saveKeptDraft(hostedId, input, leaving),
      cursor: () => now.current.into.cursor(),
      take: (draft) => now.current.into.take(draft),
      prepare: (prepared) => now.current.into.prepare(prepared),
      offer: setOther,
      note: (text, level) => {
        const all = parseDrafts(readStored(DRAFTS_KEY), Date.now());
        const next = levelDraft(all, hostedId, text, level);
        if (next !== all) writeStored(DRAFTS_KEY, JSON.stringify(next));
      },
    });
    sync.current = one;
    void one.look();
    const silence = onDraftNews(hostedId, (by) => void one.look(by));
    const leave = () => {
      if (document.visibilityState === 'hidden') void one.save(true);
    };
    const gone = () => void one.save(true);
    document.addEventListener('visibilitychange', leave);
    window.addEventListener('pagehide', gone);
    return () => {
      silence();
      document.removeEventListener('visibilitychange', leave);
      window.removeEventListener('pagehide', gone);
      one.close();
      sync.current = null;
      setOther(null);
    };
  }, [hostedId]);

  return {
    changed: (box) => sync.current?.changed(box),
    other,
    takeOther: () => sync.current?.takeOther(),
    keepOwn: () => sync.current?.keepOwn(),
  };
}
