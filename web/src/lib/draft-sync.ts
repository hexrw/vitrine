// One session's draft (or the Master page's) followed between this page's box and the server (docs/chat.md, "The draft"):
// what is written here is saved once the person stops typing, what another device wrote is put in the
// box when nobody is writing in it, and offered in a quiet line ("Use that text") when somebody is.
// Text under a caret is never replaced without asking; the last save wins. The prepared prompts are a
// list, not a text: another device's is taken as it comes, and one set aside on each stays on both.
// Pure: features/conversation/use-kept-draft.ts runs it in the browser.
import type { KeptDraft, KeptDraftInput } from '@shared/types';
import type { ChatDraft, DraftFile, DraftLevel, PreparedPrompt } from './chat-draft';

/** How long after the last key what is written is saved. */
export const SAVE_MS = 1000;
/** When a save that did not reach the server is tried again. */
export const RETRY_MS = 15_000;

/** What a box holds that the server keeps. */
export interface BoxNow {
  text: string;
  caret: number;
  files: readonly DraftFile[];
  prepared: readonly PreparedPrompt[];
  /** The sessions picked with @ on the Master page: they go with its text. */
  picks?: readonly string[];
}

type Written = Pick<BoxNow, 'text' | 'files' | 'picks'>;

const picked = (box: Written) => (box.picks ?? []).join('\n');
const names = (files: readonly DraftFile[]) => files.map((f) => f.name).join('\n');
const sameText = (a: Written, b: Written) =>
  a.text === b.text && names(a.files) === names(b.files) && picked(a) === picked(b);
/** No words and no file: sessions picked alone are nothing to protect. */
const nothing = (box: Written) => box.text === '' && box.files.length === 0;
const samePrepared = (a: readonly PreparedPrompt[], b: readonly PreparedPrompt[]) =>
  a.length === b.length &&
  a.every((p, i) => {
    const other = b[i];
    return other !== undefined && p.id === other.id && sameText(p, other);
  });

/** Two page ids of one browser: `<browser>-<page load>`. */
const sameBrowser = (a: string, b: string) => a !== '' && a.split('-')[0] === b.split('-')[0];

const NOTHING_KEPT: KeptDraft = {
  text: '',
  caret: 0,
  files: [],
  prepared: [],
  textAt: 0,
  page: '',
};

/** How the box stands as the server's draft is read. */
export interface Standing extends Written {
  /** The server's version the text comes from (0: none); null when it was never level with one. */
  from: number | null;
  /** The text holds what the server does not have. */
  unsent: boolean;
  /** The person wrote in it since it was drawn. */
  typed: boolean;
  /** When the text last changed (ms). */
  at: number;
  /** The first read since the box was drawn. */
  opening: boolean;
  /** The caret is in it. */
  cursor: boolean;
  /** This page's id. */
  page: string;
}

/**
 * What to do with the box's text and the server's: `level`, they are the same; `send`, the box's
 * goes; `take`, the server's goes into the box; `ask`, the box keeps its own and offers the server's.
 */
export function settleText(box: Standing, kept: KeptDraft): 'level' | 'send' | 'take' | 'ask' {
  if (sameText(box, kept)) return 'level';
  if (box.from === null) {
    if (nothing(box)) return 'take';
    if (nothing(kept)) return 'send';
    // Written in this browser before the server kept drafts: the later one wins, once.
    if (!box.typed) return box.at > kept.textAt ? 'send' : 'take';
    return 'ask';
  }
  if (box.unsent) {
    if (kept.textAt === box.from) return 'send';
    // The server's is an earlier text of this same browser, whose answer never came back.
    if (box.opening ? sameBrowser(kept.page, box.page) : kept.page === box.page) return 'send';
    if (nothing(box)) return 'take';
    return nothing(kept) ? 'send' : 'ask';
  }
  return box.opening || !box.cursor || nothing(box) ? 'take' : 'ask';
}

export interface DraftSyncOptions {
  /** This page's id. */
  page: string;
  /** What the box holds as it is drawn, and this browser's copy it was drawn from. */
  box: BoxNow;
  copy: Pick<ChatDraft, 'from' | 'unsent' | 'at'> | null;
  now(): number;
  /** Runs `then` after `ms`; the returned function calls it off. */
  after(ms: number, then: () => void): () => void;
  /** The server's draft; rejects when it cannot be read. */
  read(): Promise<KeptDraft | null>;
  /**
   * Saves at the server (`leaving`: the page goes away), and answers what stands there then;
   * `refused` when it will not keep it, however often it is asked. Rejects when it did not answer.
   */
  save(
    input: Omit<KeptDraftInput, 'page'>,
    leaving: boolean,
  ): Promise<KeptDraft | null | 'refused'>;
  /** Whether the caret is in the box, in a window in front. */
  cursor(): boolean;
  /** Puts the server's text in the box. */
  take(draft: Pick<KeptDraft, 'text' | 'caret' | 'files' | 'picks'>): void;
  /** Puts the server's prepared prompts in the list. */
  prepare(prepared: PreparedPrompt[]): void;
  /** What another device wrote, offered beside the box's own text; null: nothing (any more). */
  offer(other: KeptDraft | null): void;
  /** How level the box's text is now, for this browser's copy. */
  note(text: string, level: DraftLevel): void;
}

export class DraftSync {
  private box: BoxNow;
  private from: number | null;
  private at: number;
  private unsent = false;
  private preparedUnsent = false;
  private typed = false;
  /** The server's draft was read once: nothing is saved over it unread. */
  private opened = false;
  /** The text waits for the owner's choice (offered on opening) or their next key: not saved. */
  private held = false;
  private other: KeptDraft | null = null;
  /** Every prepared prompt this page has had. */
  private readonly known = new Set<string>();
  private callOff: (() => void) | null = null;
  private busy = false;
  /** Asked for while a request ran. */
  private next: 'look' | 'save' | null = null;
  private closed = false;

  constructor(private readonly options: DraftSyncOptions) {
    const { box, copy } = options;
    this.box = box;
    this.from = copy?.from ?? null;
    this.at = copy?.at ?? 0;
    this.unsent = copy !== null && (copy.unsent === true || copy.from === undefined);
    this.preparedUnsent = this.unsent && box.prepared.length > 0;
    for (const p of box.prepared) this.known.add(p.id);
  }

  /** How level the box is, as this browser's copy keeps it. */
  level(): DraftLevel {
    return {
      ...(this.from === null ? {} : { from: this.from }),
      unsent: this.unsent || this.preparedUnsent,
    };
  }

  /** The box as it is after each change of it. */
  changed(box: BoxNow): DraftLevel {
    const text = !sameText(box, this.box);
    const prepared = !samePrepared(box.prepared, this.box.prepared);
    this.box = box;
    for (const p of box.prepared) this.known.add(p.id);
    if (text) {
      this.unsent = true;
      this.typed = true;
      this.held = false;
      this.at = this.options.now();
      // Sent or cleared: there is no text of its own left to keep.
      if (nothing(box)) this.setOther(null);
    }
    if (prepared) this.preparedUnsent = true;
    // A box just sent and a prompt just set aside go at once: a second would be too late to leave.
    if (text || prepared) this.soon(prepared || nothing(box) ? 0 : SAVE_MS);
    return this.level();
  }

  /** Reads the server's draft: the box was drawn, or a page (its id; null: any) may have saved. */
  async look(page: string | null = null): Promise<void> {
    if (this.closed || page === this.options.page) return;
    if (this.busy) {
      this.next = 'look';
      return;
    }
    this.busy = true;
    let kept: KeptDraft | null;
    try {
      kept = await this.options.read();
    } catch {
      // Away: the next key, or the live updates coming back, asks again.
      this.done();
      return;
    }
    this.settle(kept ?? NOTHING_KEPT);
    this.done();
  }

  /** Saves what the server does not have; `leaving`: the page is hidden or the box goes. */
  async save(leaving = false): Promise<void> {
    this.callOff?.();
    this.callOff = null;
    if (!this.opened) {
      if (!leaving) await this.look();
      return;
    }
    if (this.busy && !leaving) {
      this.next ??= 'save';
      return;
    }
    const text = this.unsent && !this.held;
    const prepared = this.preparedUnsent;
    if (!text && !prepared) return;
    const sent = this.box;
    const alone = !this.busy;
    this.busy = true;
    try {
      const kept = await this.options.save(
        {
          ...(text
            ? {
                text: sent.text,
                caret: sent.caret,
                files: [...sent.files],
                ...(sent.picks?.length ? { picks: [...sent.picks] } : {}),
              }
            : {}),
          ...(prepared ? { prepared: [...sent.prepared], known: [...this.known] } : {}),
        },
        leaving,
      );
      if (kept !== 'refused') this.saved(sent, kept ?? NOTHING_KEPT, { text, prepared });
    } catch {
      if (!this.closed) this.soon(RETRY_MS);
    }
    if (alone) this.done();
  }

  /** The other device's text into the box ("Use that text"). */
  takeOther(): void {
    const other = this.other;
    if (!other) return;
    // Saved over meanwhile by this box: it goes back to the server too.
    const stands = this.held || this.from === other.textAt;
    this.putIn(other);
    if (stands) return;
    this.unsent = true;
    void this.save();
  }

  /** The box's own text stays, and is the one kept. */
  keepOwn(): void {
    if (!this.other) return;
    this.setOther(null);
    this.held = false;
    this.unsent = true;
    void this.save();
  }

  /** The box goes: what waits is saved, and nothing more is put in it. */
  close(): void {
    void this.save(true);
    this.closed = true;
  }

  private soon(ms: number): void {
    this.callOff?.();
    this.callOff = this.options.after(ms, () => {
      this.callOff = null;
      void this.save();
    });
  }

  /** A request ended: what was asked for meanwhile runs. */
  private done(): void {
    this.busy = false;
    const next = this.next;
    this.next = null;
    if (this.closed || !next) return;
    void (next === 'look' ? this.look() : this.save());
  }

  private saved(sent: BoxNow, kept: KeptDraft, what: { text: boolean; prepared: boolean }): void {
    if (what.text) {
      this.from = kept.textAt;
      // Not what the box holds by now: written on meanwhile, or an earlier save that arrived after
      // the one sent as the page was hidden. What the box holds goes again, an emptied one too.
      this.unsent = !sameText(this.box, sent);
      if (this.unsent && !this.callOff && !this.next) this.soon(0);
    }
    if (what.prepared && samePrepared(this.box.prepared, sent.prepared)) {
      this.preparedUnsent = false;
      this.takePrepared(kept.prepared);
    }
    this.note();
  }

  private settle(kept: KeptDraft): void {
    if (this.closed) return;
    const opening = !this.opened;
    this.opened = true;
    const step = settleText(
      {
        text: this.box.text,
        files: this.box.files,
        from: this.from,
        unsent: this.unsent,
        typed: this.typed,
        at: this.at,
        opening,
        cursor: this.options.cursor(),
        page: this.options.page,
      },
      kept,
    );
    if (step === 'level') {
      this.from = kept.textAt;
      this.unsent = false;
      this.held = false;
      this.setOther(null);
    } else if (step === 'send') {
      this.unsent = true;
    } else if (step === 'take') {
      this.putIn(kept);
    } else {
      // Written here while the server was away: neither text goes until the owner chooses or writes
      // on. Written there while they write here: the next save here wins, and the line keeps theirs.
      if (opening && this.unsent) this.held = true;
      else this.from = kept.textAt;
      this.setOther(kept);
    }
    if (!this.preparedUnsent) this.takePrepared(kept.prepared);
    this.note();
    if ((this.unsent && !this.held && !this.callOff) || this.preparedUnsent) this.soon(0);
  }

  private putIn(kept: KeptDraft): void {
    this.box = {
      ...this.box,
      text: kept.text,
      caret: kept.caret,
      files: kept.files,
      picks: kept.picks ?? [],
    };
    this.from = kept.textAt;
    this.at = this.options.now();
    this.unsent = false;
    this.typed = false;
    this.held = false;
    this.setOther(null);
    this.options.take(kept);
    this.note();
  }

  private takePrepared(prepared: PreparedPrompt[]): void {
    if (this.closed || samePrepared(prepared, this.box.prepared)) return;
    this.box = { ...this.box, prepared };
    for (const p of prepared) this.known.add(p.id);
    this.options.prepare(prepared);
  }

  private setOther(other: KeptDraft | null): void {
    if (other === this.other) return;
    this.other = other;
    if (!this.closed) this.options.offer(other);
  }

  private note(): void {
    this.options.note(this.box.text, this.level());
  }
}
