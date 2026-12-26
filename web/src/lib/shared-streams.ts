// The tabs of one browser share their event streams (docs/web.md, "Many tabs, few connections";
// who holds what is decided in lib/stream-plan.ts). One tab leads: it holds the browser's lock for
// as long as it is open, hears what every tab listens to, and says which tab holds which stream.
// The holder passes what the stream says on to the others. The lock passes to the next tab the
// moment the leader closes; a leader that keeps the lock but answers nothing (a frozen tab) has it
// taken away by a visible one. After either, every tab hears its stream open again, as after a
// dropped connection, and asks for what it may have missed. A tab that shares with none (`lock`
// and `channel` null) leads itself alone and holds its own streams.
// Pure: api/event-stream.ts runs it on Web Locks, a BroadcastChannel and the browser's streams.
import { EVENTS, type Hold, planStreams } from './stream-plan';

/** How long a leader may take to answer before a visible tab takes its place. */
export const ANSWER_MS = 3000;
const LATE_MS = 500;
/** How long a visible tab goes without a word from the leader before it asks. */
export const QUIET_MS = 10_000;
/** How often the leader asks which tabs are still there. */
export const ROLL_MS = 30_000;
/** How long a chat's stream is held at a time while more chats are in sight than there is room for. */
export const TURN_MS = 5000;

/** What a tab does with a stream it listens to. */
export interface SharedStream {
  open(): void;
  close(): void;
  /** Tries now if the connection waits between two tries. */
  hurry(): void;
}

export interface StreamListener {
  onEvent(name: string, data: string): void;
  /** The stream is open. `again`: after a gap since open(), so what happened meanwhile is unknown. */
  onOpen?(again: boolean): void;
  onLost?(): void;
}

/** What a connection tells the tab that holds it. */
export interface StreamHears {
  opened(): void;
  lost(): void;
  event(name: string, data: string): void;
}

/** Makes a connection, not open yet, that comes back by itself (lib/event-stream.ts). */
export type Connect = (hears: StreamHears) => SharedStream;

export interface StreamLock {
  /**
   * Waits for the lock, or takes it from the tab that has it. `took`: it is this tab's; `lost`:
   * another tab took it (`had`), or the browser gives none. The returned function lets it go, or
   * stops waiting; nothing is told after it.
   */
  take(how: 'wait' | 'steal', took: () => void, lost: (had: boolean) => void): () => void;
}

interface Said {
  readonly tab: string;
  readonly path: string;
  /** For this tab alone; for every tab when absent. */
  readonly to?: string;
}

type StreamWord =
  /** `gap`: the tab was not served for a while without knowing it. */
  | (Said & { readonly t: 'opened'; readonly gap?: boolean })
  | (Said & { readonly t: 'lost' })
  | (Said & { readonly t: 'event'; readonly name: string; readonly data: string });

interface Needs {
  readonly t: 'needs';
  readonly tab: string;
  readonly visible: boolean;
  readonly paths: readonly string[];
  /** Of those, the ones it has not heard open from the leader of now. */
  readonly joins: readonly string[];
  /** The streams it holds. */
  readonly holds: readonly string[];
}

/** What tabs say to each other. A change here needs a new name of the channel and the lock. */
export type TabMessage =
  | StreamWord
  | Needs
  | { readonly t: 'gone'; readonly tab: string }
  /** The leader: asks what each tab listens to. */
  | { readonly t: 'who'; readonly tab: string; readonly term: number }
  /** To the leader, which answers with the plan. */
  | { readonly t: 'ask'; readonly tab: string }
  | {
      readonly t: 'plan';
      readonly tab: string;
      readonly term: number;
      readonly holds: readonly Hold[];
      /** The tabs whose needs are in it. */
      readonly tabs: readonly string[];
    }
  /** To a stream's holder: a tab joined, so open it again for the state it begins with. */
  | { readonly t: 'again'; readonly tab: string; readonly to: string; readonly path: string }
  | { readonly t: 'hurry'; readonly tab: string; readonly path: string };

export interface SharedStreamsOptions {
  /** This tab's name, no other tab's. */
  readonly tab: string;
  readonly lock: StreamLock | null;
  /** Says a message to every other tab; theirs come in through hear(). */
  readonly channel: { post(message: TabMessage): void } | null;
  readonly visible: boolean;
  now(): number;
  /** Runs `then` after `ms`; the returned function calls it off. */
  after(ms: number, then: () => void): () => void;
}

interface Listening {
  readonly listener: StreamListener;
  /** It heard the stream open since it began to listen. */
  opened: boolean;
  /** Another tab leads since: until the stream is said to be open again, there may be a gap. */
  stale: boolean;
}

interface Held {
  readonly link: SharedStream;
  state: 'connecting' | 'open' | 'lost';
}

interface Lead {
  readonly tabs: Map<string, { visible: boolean; paths: readonly string[]; answered: boolean }>;
  holders: Map<string, string>;
  round: number;
  /** Call off the next roll call and the next turn. */
  stopRoll: (() => void) | null;
  stopTurn: (() => void) | null;
}

const samePlan = (a: readonly Hold[], b: readonly Hold[]): boolean =>
  a.length === b.length &&
  a.every((hold, i) => {
    const other = b[i];
    return hold.path === other?.path && hold.tab === other.tab && hold.shared === other.shared;
  });

export class SharedStreams {
  private readonly listening = new Map<string, Set<Listening>>();
  private readonly connects = new Map<string, Connect>();
  /** The connections this tab holds. */
  private readonly held = new Map<string, Held>();
  private plan: readonly Hold[] = [];
  /** Set while this tab leads. */
  private lead: Lead | null = null;
  /** The leader last heard: a later one has a higher term, and an earlier one is not heard. */
  private leader = { tab: '', term: 0, heardAt: 0 };
  private started = false;
  private alone: boolean;
  /** The page was left (it may come back from the browser's cache). */
  private away = false;
  private visible: boolean;
  /** Lets go of the lock, or of the wait for it. */
  private letGo: (() => void) | null = null;
  /** When the leader was asked and has not answered; null when it owes nothing. */
  private asked: number | null = null;
  /** Calls off the next look at the leader. */
  private stopLook: (() => void) | null = null;

  constructor(private readonly options: SharedStreamsOptions) {
    this.alone = !options.lock || !options.channel;
    this.visible = options.visible;
  }

  /** A stream to listen to, not open yet. `connect` is used when this tab is to hold it. */
  stream(path: string, connect: Connect, listener: StreamListener): SharedStream {
    const mine: Listening = { listener, opened: false, stale: false };
    return {
      open: () => {
        const all = this.listening.get(path) ?? new Set<Listening>();
        if (all.has(mine)) return;
        mine.opened = false;
        mine.stale = false;
        all.add(mine);
        this.listening.set(path, all);
        this.connects.set(path, connect);
        if (this.away) return;
        this.start();
        this.tell([path]);
      },
      close: () => {
        const all = this.listening.get(path);
        if (!all?.delete(mine) || all.size > 0) return;
        this.listening.delete(path);
        if (!this.away) this.tell([]);
      },
      hurry: () => {
        const held = this.held.get(path);
        if (held) held.link.hurry();
        else if (!this.away) this.post({ t: 'hurry', tab: this.options.tab, path });
      },
    };
  }

  /** The streams this tab holds a connection for. */
  holding(): string[] {
    return [...this.held.keys()];
  }

  /** The page came into sight or went out of it. */
  sight(visible: boolean): void {
    if (visible === this.visible) return;
    this.visible = visible;
    if (!this.started) return;
    this.tell([]);
    if (visible) this.ask();
    else this.stopLooking();
  }

  /** The page is left: its streams and the lock go to the other tabs at once. */
  leave(): void {
    if (!this.started || this.alone) return;
    this.away = true;
    this.started = false;
    this.stopLooking();
    this.stopLeading();
    this.plan = [];
    this.follow();
    this.post({ t: 'gone', tab: this.options.tab });
    this.letGo?.();
    this.letGo = null;
  }

  /** The page left is shown again, as it was. */
  comeBack(): void {
    if (!this.away) return;
    this.away = false;
    this.missed();
    if (this.listening.size === 0) return;
    this.start();
    this.tell([...this.listening.keys()]);
  }

  /** What another tab said. */
  hear(message: TabMessage): void {
    if (!this.started || this.alone || message.tab === this.options.tab) return;
    if (message.tab === this.leader.tab) this.leader.heardAt = this.options.now();
    switch (message.t) {
      case 'who':
        this.hearWho(message.tab, message.term);
        return;
      case 'plan':
        if (message.term < this.leader.term) return;
        this.follows(message.tab, message.term);
        this.plan = message.holds;
        // A new leader's first plans may come before it heard what this tab holds.
        if (message.tabs.includes(this.options.tab)) this.follow();
        return;
      case 'needs':
        this.hearNeeds(message);
        return;
      case 'gone':
        if (this.lead?.tabs.delete(message.tab)) this.replan();
        return;
      case 'ask':
        if (this.lead) this.postPlan(this.lead);
        return;
      case 'again':
        if (message.to === this.options.tab) this.reopen(message.path);
        return;
      case 'hurry':
        this.held.get(message.path)?.link.hurry();
        return;
      default:
        // A tab that held the stream before may still have a word under way.
        if (message.to !== undefined && message.to !== this.options.tab) return;
        if (this.holderOf(message.path) === message.tab) this.deliver(message);
    }
  }

  // ------------------------------------------------------------------ every tab

  private post(message: TabMessage): void {
    if (!this.alone) this.options.channel?.post(message);
  }

  private holderOf(path: string): string | undefined {
    return this.plan.find((hold) => hold.path === path)?.tab;
  }

  private start(): void {
    if (this.started) return;
    this.started = true;
    if (this.alone) this.takeLead();
    else {
      this.queue('wait');
      this.look();
    }
  }

  private queue(how: 'wait' | 'steal'): void {
    this.letGo?.();
    this.letGo =
      this.options.lock?.take(
        how,
        () => this.takeLead(),
        (had) => {
          if (had) return this.loseLead();
          // The browser gives this page no lock at all: it holds its own streams.
          this.alone = true;
          this.takeLead();
        },
      ) ?? null;
  }

  /** Says what this tab listens to; `joins`: what it has to hear open. */
  private tell(joins: readonly string[]): void {
    const needs: Needs = {
      t: 'needs',
      tab: this.options.tab,
      visible: this.visible,
      paths: [...this.listening.keys()],
      joins,
      holds: [...this.held.keys()],
    };
    if (this.lead) {
      this.hearNeeds(needs);
      return;
    }
    this.post(needs);
    if (joins.length > 0) this.expectAnswer();
  }

  /** What this tab listens to and another holds may have said something it did not hear. */
  private missed(): void {
    for (const [path, all] of this.listening) {
      if (!this.held.has(path)) for (const each of all) each.stale = true;
    }
  }

  private follows(tab: string, term: number): void {
    if (this.lead) this.loseLead();
    this.leader = { tab, term, heardAt: this.options.now() };
  }

  private hearWho(tab: string, term: number): void {
    if (term < this.leader.term) return;
    const another = term > this.leader.term;
    this.follows(tab, term);
    if (another) this.missed();
    this.tell(another ? [...this.listening.keys()].filter((path) => !this.held.has(path)) : []);
  }

  /** Holds what the plan gives this tab, and lets go of the rest. */
  private follow(): void {
    const mine = this.plan.filter((h) => h.tab === this.options.tab).map((h) => h.path);
    for (const [path, held] of [...this.held]) {
      if (mine.includes(path)) continue;
      this.held.delete(path);
      held.link.close();
    }
    for (const path of mine) if (!this.held.has(path)) this.hold(path);
  }

  private hold(path: string): void {
    const connect = this.connects.get(path);
    if (!connect) return;
    const { tab } = this.options;
    const current = () => this.held.get(path) === held;
    const link = connect({
      opened: () => {
        if (!current()) return;
        held.state = 'open';
        this.say({ t: 'opened', tab, path });
      },
      lost: () => {
        if (!current()) return;
        held.state = 'lost';
        this.say({ t: 'lost', tab, path });
      },
      event: (name, data) => {
        if (current()) this.say({ t: 'event', tab, path, name, data });
      },
    });
    const held: Held = { link, state: 'connecting' };
    this.held.set(path, held);
    link.open();
  }

  /** Opens a stream this tab holds anew, for a tab that joined; one on its way serves it as well. */
  private reopen(path: string): void {
    const held = this.held.get(path);
    if (!held || held.state === 'connecting') return;
    held.state = 'connecting';
    held.link.close();
    held.link.open();
  }

  /** What a stream this tab holds said, to every tab that listens to it. */
  private say(word: StreamWord): void {
    if (this.plan.some((hold) => hold.path === word.path && hold.shared)) this.post(word);
    this.deliver(word);
  }

  private deliver(word: StreamWord): void {
    for (const each of [...(this.listening.get(word.path) ?? [])]) {
      if (word.t === 'event') each.listener.onEvent(word.name, word.data);
      else if (word.t === 'lost') each.listener.onLost?.();
      else {
        // Said to this tab alone, for what joined: the rest of it heard the stream all along.
        if (word.to !== undefined && each.opened && !each.stale && !word.gap) continue;
        const again = each.opened;
        each.opened = true;
        each.stale = false;
        each.listener.onOpen?.(again);
      }
    }
  }

  // ------------------------------------------------------------------ is the leader there

  private stopLooking(): void {
    this.stopLook?.();
    this.stopLook = null;
    this.asked = null;
  }

  /** A visible tab looks after the leader; a hidden one has nothing to show. */
  private looks(): boolean {
    return this.started && !this.alone && !this.lead && this.visible;
  }

  private look(): void {
    if (!this.looks() || this.stopLook) return;
    this.stopLook = this.options.after(QUIET_MS, () => {
      this.stopLook = null;
      if (this.options.now() - this.leader.heardAt >= QUIET_MS) this.ask();
      else this.look();
    });
  }

  private ask(): void {
    if (!this.looks()) return;
    this.post({ t: 'ask', tab: this.options.tab });
    this.expectAnswer();
  }

  private expectAnswer(): void {
    if (!this.looks() || this.asked !== null) return;
    this.stopLooking();
    const asked = this.options.now();
    this.asked = asked;
    this.stopLook = this.options.after(ANSWER_MS, () => {
      this.stopLooking();
      if (this.leader.heardAt >= asked) return this.look();
      // Late: this page was busy or the machine slept, and the answer may not have been read yet.
      if (this.options.now() - asked > ANSWER_MS + LATE_MS) return this.ask();
      this.queue('steal');
    });
  }

  // ------------------------------------------------------------------ the leader

  private takeLead(): void {
    if (!this.started) return;
    this.stopLooking();
    const { tab } = this.options;
    const term = Math.max(this.leader.term + 1, this.options.now());
    this.leader = { tab, term, heardAt: this.options.now() };
    this.lead = {
      tabs: new Map([
        [tab, { visible: this.visible, paths: [...this.listening.keys()], answered: true }],
      ]),
      holders: new Map([...this.held.keys()].map((path) => [path, tab])),
      round: 0,
      stopRoll: null,
      stopTurn: null,
    };
    this.post({ t: 'who', tab, term });
    this.replan();
    if (!this.alone) this.callRoll(this.lead);
  }

  private stopLeading(): void {
    this.lead?.stopRoll?.();
    this.lead?.stopTurn?.();
    this.lead = null;
  }

  /** Another tab took the lead, for this one did not answer. */
  private loseLead(): void {
    if (!this.lead) return;
    this.stopLeading();
    this.plan = this.plan.filter((hold) => hold.path !== EVENTS);
    this.follow();
    this.missed();
    this.queue('wait');
    this.tell([...this.listening.keys()].filter((path) => !this.held.has(path)));
    this.look();
  }

  private callRoll(lead: Lead): void {
    lead.stopRoll = this.options.after(ROLL_MS, () => {
      for (const [tab, needs] of [...lead.tabs]) {
        if (tab === this.options.tab) continue;
        // Gone without a word (its process ended).
        if (!needs.answered) lead.tabs.delete(tab);
        needs.answered = false;
      }
      this.post({ t: 'who', tab: this.options.tab, term: this.leader.term });
      this.replan();
      this.callRoll(lead);
    });
  }

  private hearNeeds({ tab, visible, paths, joins, holds }: Needs): void {
    const { lead } = this;
    if (!lead) return;
    const known = lead.tabs.has(tab);
    const running = joins.filter((path) => this.holderOf(path) !== undefined);
    lead.tabs.set(tab, { visible, paths, answered: true });
    for (const path of holds) if (!lead.holders.has(path)) lead.holders.set(path, tab);
    this.replan(joins.length > 0 || !known);
    for (const path of running) this.join(tab, path, false);
    // Struck off for not answering, and it answers after all: it does not know that it missed any.
    if (!known && paths.includes(EVENTS) && !joins.includes(EVENTS)) this.join(tab, EVENTS, true);
  }

  /** A tab began to listen to a stream that is held already. */
  private join(tab: string, path: string, gap: boolean): void {
    const holder = this.holderOf(path);
    if (holder === undefined) return;
    const held = this.held.get(path);
    if (path === EVENTS && held) {
      // The live updates begin with nothing: the tab is only told how they are.
      if (held.state === 'connecting') return;
      const said = { tab: this.options.tab, path, to: tab };
      const word: StreamWord =
        held.state === 'open' ? { ...said, t: 'opened', gap } : { ...said, t: 'lost' };
      if (tab === this.options.tab) this.deliver(word);
      else this.post(word);
    } else if (held) this.reopen(path);
    else this.post({ t: 'again', tab: this.options.tab, to: holder, path });
  }

  private postPlan(lead: Lead): void {
    const { tab, term } = this.leader;
    this.post({ t: 'plan', tab, term, holds: this.plan, tabs: [...lead.tabs.keys()] });
  }

  /** Works out who holds what, says it when it changed (or a tab waits for it: `say`), and does it. */
  private replan(say = false): void {
    const { lead } = this;
    if (!lead) return;
    const { holds, turns } = planStreams(
      [...lead.tabs].map(([tab, { visible, paths }]) => ({ tab, visible, paths })),
      {
        leader: this.connects.has(EVENTS) ? this.options.tab : null,
        holders: lead.holders,
        round: lead.round,
      },
    );
    lead.holders = new Map(holds.map((hold) => [hold.path, hold.tab]));
    const changed = !samePlan(holds, this.plan);
    this.plan = holds;
    if (changed || say) this.postPlan(lead);
    if (!turns) {
      lead.stopTurn?.();
      lead.stopTurn = null;
    } else if (!lead.stopTurn) {
      lead.stopTurn = this.options.after(TURN_MS, () => {
        lead.stopTurn = null;
        lead.round++;
        this.replan();
      });
    }
    this.follow();
  }
}
