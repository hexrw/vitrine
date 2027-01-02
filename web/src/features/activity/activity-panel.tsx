// The Activity panel: a session's tool calls as they happen, newest first, one readable line each
// with its state and how long it took (or has run), opening onto its input, the start of its
// result and the images it brought back; a subagent's calls under the Agent call that started it.
// The Browser tab lists the pages the session opened, its steps in words and its captures.
// Above them, the State section: what Claude Code keeps for the session (state-section.tsx).
// Beside the terminal on the Sessions page (and in a sheet where there is no room), and in a
// session page's Activity row. Loads on demand (lazy.ts). Inputs and results are the owner's
// private text and are shown as text only, never as HTML.
import type { CallAgent, ToolCall } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import {
  AppWindow,
  Bot,
  ChevronRight,
  FoldVertical,
  MessagesSquare,
  ShieldCheck,
  ShieldX,
} from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { imageUrl, useSessionCalls } from '@/api/calls';
import { sessionSystemQuery } from '@/api/system';
import { OutLink } from '@/components/out-link';
import { type Shape, StateShape } from '@/components/state-shape';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { InlineError } from '@/features/errors/error-box';
import {
  type BrowserView,
  browserView,
  type CallNode,
  callLine,
  callTree,
  type HeldCalls,
  shortUrl,
  took,
} from '@/lib/activity';
import { acceptedEntries, refusalEntries, switchEntries } from '@/lib/auto-accept';
import { isHttpUrl } from '@/lib/files';
import { formatClock } from '@/lib/format';
import { CALL_STATE, COMPACT, PANEL, SENT } from '@/lib/glossary-activity';
import { masterEntries } from '@/lib/master-activity';
import { type CompactEntry, compactEntries, interleave } from '@/lib/self-compact';
import { sentEntries } from '@/lib/session-sends';
import { systemEntries } from '@/lib/system-asks';
import { cn } from '@/lib/utils';
import { StateSection } from './state-section';

/** A clock for elapsed times, ticking each second while something runs. */
function useTick(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [on]);
  return now;
}

const clock = (ms: number | null) =>
  ms === null ? '' : formatClock(ms, { twoDigitHour: true, seconds: true });

const CALL_SHAPE: Record<ToolCall['state'], Shape> = {
  running: 'working',
  done: 'done',
  failed: 'failed',
  stopped: 'asleep',
};

function StateMark({ call }: { call: ToolCall }) {
  const label = CALL_STATE[call.state];
  return (
    <span data-call-state={call.state} className="grid w-4 shrink-0 place-items-center">
      <StateShape shape={CALL_SHAPE[call.state]} label={label} />
      <span className="sr-only">{label}</span>
    </span>
  );
}

/** A block of the owner's text, shown as text: wraps, scrolls past a few lines, never widens. */
function TextBlock({ label, text }: { label: string; text: string }) {
  return (
    <div className="grid min-w-0 gap-1">
      <p className="text-muted-foreground text-xs">{label}</p>
      <pre className="max-h-48 min-w-0 overflow-auto whitespace-pre-wrap rounded-md border bg-(--code-bg) px-2.5 py-1.5 font-mono text-xs leading-[1.5] [overflow-wrap:anywhere]">
        {text}
      </pre>
    </div>
  );
}

interface Capture {
  callId: string;
  n: number;
  label: string;
}

function Thumb({
  sessionId,
  capture,
  index,
  onOpen,
  className,
}: {
  sessionId: string;
  capture: Capture;
  index: number;
  onOpen: (capture: Capture) => void;
  className?: string;
}) {
  const what = `${PANEL.capture(index + 1)}: ${capture.label}`;
  return (
    <button
      type="button"
      data-capture=""
      onClick={() => onOpen(capture)}
      aria-label={PANEL.openCapture(what)}
      title={capture.label}
      className={cn(
        'group/thumb relative block overflow-hidden rounded-lg bg-fill outline-none focus-visible:ring-2 focus-visible:ring-ring',
        className,
      )}
    >
      <img
        src={imageUrl(sessionId, capture.callId, capture.n)}
        alt=""
        loading="lazy"
        decoding="async"
        className="size-full object-cover object-top transition-opacity group-hover/thumb:opacity-90"
      />
    </button>
  );
}

/** One call's row: 32 px, 44 under a finger. */
const ROW =
  'flex min-h-8 min-w-0 items-center gap-2 px-(--group-pad) text-sm pointer-coarse:min-h-11';
/** What a group of the panel is called, over it. */
const NAME = 'grouped-head font-semibold text-muted-foreground text-xs';
/** A sentence in a group with nothing to list. */
const NOTHING = 'px-(--group-pad) py-3 text-muted-foreground text-sm';

function CallRow({
  call,
  sessionId,
  cwd,
  now,
  open,
  onToggle,
  onCapture,
  children,
  agent,
}: {
  call: ToolCall;
  sessionId: string;
  cwd: string | null;
  now: number;
  open: boolean;
  onToggle: () => void;
  onCapture: (capture: Capture) => void;
  children?: ReactNode;
  agent?: CallAgent | null;
}) {
  const line = callLine(call, cwd);
  const time = took(call, now);
  const what = agent?.description && !line.what ? agent.description : line.what;
  const full = [line.verb, what].filter(Boolean).join(' ');
  const shots: Capture[] = Array.from({ length: call.images }, (_, n) => ({
    callId: call.id,
    n,
    label: full,
  }));
  return (
    <li data-call={call.id} className="min-w-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        title={`${full}${call.at ? ` · ${clock(call.at)}` : ''}`}
        className={cn(
          ROW,
          'w-full rounded-sm text-left outline-none hover:bg-fill focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-expanded:bg-fill',
        )}
      >
        <StateMark call={call} />
        <span className="min-w-0 flex-1 truncate">
          <span className={cn(call.state === 'failed' && 'text-destructive')}>{line.verb}</span>
          {what && (
            <>
              {' '}
              {line.code ? (
                <code className="font-mono text-xs">{what}</code>
              ) : (
                <span className="text-muted-foreground">{what}</span>
              )}
            </>
          )}
        </span>
        {call.images > 0 && (
          <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
            {PANEL.images(call.images)}
          </span>
        )}
        {time && <span className="fact shrink-0">{time}</span>}
      </button>
      {open && (
        <div className="grid min-w-0 gap-2 pt-2 pr-(--group-pad) pb-3 pl-[calc(var(--group-pad)+1.5rem)]">
          {call.note && <p className="text-muted-foreground text-xs">{call.note}</p>}
          <TextBlock label={PANEL.input} text={call.input} />
          {call.output !== null && (
            <TextBlock label={PANEL.output} text={call.output || PANEL.noOutput} />
          )}
          {call.images > 0 && (
            <div className="grid grid-cols-3 gap-1.5">
              {shots.map((shot) => (
                <Thumb
                  key={`${shot.callId}-${shot.n}`}
                  sessionId={sessionId}
                  capture={shot}
                  index={shot.n}
                  onOpen={onCapture}
                  className="aspect-[4/3]"
                />
              ))}
            </div>
          )}
        </div>
      )}
      {children}
    </li>
  );
}

/** A compaction, one Claude asked for, or a reminder to compact, among the calls. */
function CompactRow({ entry }: { entry: CompactEntry }) {
  const quiet = entry.kind === 'reminder';
  return (
    <li data-compact-entry={entry.kind} className="min-w-0">
      <div
        title={[entry.title, entry.detail, clock(entry.at)].filter(Boolean).join(' · ')}
        className={cn(ROW, quiet && 'text-muted-foreground text-xs')}
      >
        <span aria-hidden="true" className="grid size-4 shrink-0 place-items-center">
          {entry.kind === 'master' ? (
            <Bot className="size-3.5 text-muted-foreground" />
          ) : entry.kind === 'sent' ? (
            <MessagesSquare className="size-3.5 text-muted-foreground" />
          ) : entry.kind === 'system' ? (
            <AppWindow className="size-3.5 text-muted-foreground" />
          ) : entry.kind === 'refused' ? (
            <ShieldX className="size-3.5 text-muted-foreground" />
          ) : entry.kind === 'accepted' || entry.kind === 'switch' ? (
            <ShieldCheck
              className={cn(
                'size-3.5',
                entry.kind === 'accepted' ? 'text-waiting-ink' : 'text-muted-foreground',
              )}
            />
          ) : (
            <FoldVertical
              className={cn(
                'size-3.5',
                entry.failed
                  ? 'text-destructive'
                  : entry.kind === 'compaction'
                    ? 'text-foreground'
                    : 'text-muted-foreground',
              )}
            />
          )}
        </span>
        <span className="min-w-0 flex-1 truncate">
          <span
            className={cn(
              entry.kind === 'compaction' && 'font-semibold',
              entry.failed && 'text-destructive',
            )}
          >
            {entry.title}
          </span>
          {entry.detail && <span className="text-muted-foreground"> · {entry.detail}</span>}
        </span>
        {entry.link && (
          <Link
            to="/s/$id"
            params={{ id: entry.link.sessionId }}
            hash={entry.link.hash}
            className="shrink-0 text-xs underline-offset-2 hover:underline"
          >
            {COMPACT.handoff}
          </Link>
        )}
        {entry.sender && (
          <Link
            to="/s/$id"
            params={{ id: entry.sender }}
            className="shrink-0 text-xs underline-offset-2 hover:underline"
          >
            {SENT.open}
          </Link>
        )}
        <span className="fact shrink-0">{clock(entry.at).slice(0, 5)}</span>
      </div>
    </li>
  );
}

function CallList({
  nodes,
  entries,
  sessionId,
  cwd,
  now,
  onCapture,
}: {
  nodes: CallNode[];
  entries: CompactEntry[];
  sessionId: string;
  cwd: string | null;
  now: number;
  onCapture: (capture: Capture) => void;
}) {
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  // Subagents fold; while their Agent call runs they show, unless folded by hand.
  const [folded, setFolded] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const toggle = (id: string) =>
    setOpen((was) => {
      const next = new Set(was);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const row = (call: ToolCall) => (
    <CallRow
      key={call.id}
      call={call}
      sessionId={sessionId}
      cwd={cwd}
      now={now}
      open={open.has(call.id)}
      onToggle={() => toggle(call.id)}
      onCapture={onCapture}
    />
  );
  return (
    <ol aria-label={PANEL.calls} className="grid min-w-0">
      {interleave(nodes, (n) => n.call?.at ?? n.at, entries).map(({ node, entry }) => {
        if (entry) return <CompactRow key={entry.key} entry={entry} />;
        if (!node.agent) return node.call ? row(node.call) : null;
        const key = node.call?.id ?? `agent:${node.agent.id}`;
        const running = node.call?.state === 'running';
        const shown = !(folded.get(key) ?? !running);
        const sub = node.children.length > 0 && (
          <div className="grid min-w-0">
            <button
              type="button"
              aria-expanded={shown}
              onClick={() => setFolded(new Map(folded).set(key, shown))}
              className="flex min-h-7 items-center gap-1 rounded-sm pl-[calc(var(--group-pad)+1.5rem)] text-left text-muted-foreground text-xs outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:min-h-11"
            >
              <ChevronRight aria-hidden="true" className={cn('size-3', shown && 'rotate-90')} />
              {PANEL.callCount(node.children.length)}
              {node.agent.type ? ` · ${node.agent.type}` : ''}
            </button>
            {shown && (
              <ol
                aria-label={`${PANEL.subagent}: ${node.agent.description ?? node.agent.id}`}
                className="ml-[calc(var(--group-pad)+0.5rem)] grid min-w-0 border-card-edge border-l pl-1"
              >
                {node.children.map(row)}
              </ol>
            )}
          </div>
        );
        if (node.call) {
          return (
            <CallRow
              key={key}
              call={node.call}
              agent={node.agent}
              sessionId={sessionId}
              cwd={cwd}
              now={now}
              open={open.has(node.call.id)}
              onToggle={() => toggle(node.call?.id ?? '')}
              onCapture={onCapture}
            >
              {sub}
            </CallRow>
          );
        }
        return (
          <li key={key} className="min-w-0">
            <p className={cn(ROW, 'block truncate py-1.5 text-muted-foreground')}>
              {PANEL.subagent}: {node.agent.description ?? node.agent.id}
            </p>
            {sub}
          </li>
        );
      })}
    </ol>
  );
}

function Browser({
  view,
  sessionId,
  onCapture,
}: {
  view: BrowserView;
  sessionId: string;
  onCapture: (capture: Capture) => void;
}) {
  if (view.steps.length === 0 && view.captures.length === 0) {
    return <p className={NOTHING}>{PANEL.noBrowser}</p>;
  }
  return (
    <div className="grid min-w-0 gap-4 px-(--group-pad) py-2.5">
      {view.captures.length > 0 && (
        <section aria-label={PANEL.captures} className="grid gap-1.5">
          <h3 className="font-semibold text-muted-foreground text-xs">{PANEL.captures}</h3>
          <div className="grid grid-cols-2 gap-1.5">
            {view.captures.slice(0, 24).map((capture, i) => (
              <Thumb
                key={`${capture.callId}-${capture.n}`}
                sessionId={sessionId}
                capture={capture}
                index={i}
                onOpen={onCapture}
                className="aspect-[4/3]"
              />
            ))}
          </div>
        </section>
      )}
      {view.pages.length > 0 && (
        <section aria-label={PANEL.pages} className="grid gap-0.5">
          <h3 className="font-semibold text-muted-foreground text-xs">{PANEL.pages}</h3>
          <ul className="grid min-w-0">
            {view.pages.map((page) => (
              <li key={page.url} className="flex min-w-0 items-baseline gap-2 py-1 text-sm">
                {isHttpUrl(page.url) ? (
                  <OutLink url={page.url} title={page.url} className="flex min-w-0 flex-1 gap-1">
                    <span className="truncate">{shortUrl(page.url)}</span>
                  </OutLink>
                ) : (
                  <span title={page.url} className="min-w-0 flex-1 truncate">
                    {shortUrl(page.url)}
                  </span>
                )}
                <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
                  {clock(page.at)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {view.steps.length > 0 && (
        <section aria-label={PANEL.steps} className="grid gap-0.5">
          <h3 className="font-semibold text-muted-foreground text-xs">{PANEL.steps}</h3>
          <ol className="grid min-w-0">
            {view.steps.slice(0, 200).map((step) => (
              <li key={step.id} className="flex min-w-0 items-center gap-2 py-1 text-sm">
                <StateMark call={step.call} />
                <span title={step.words} className="min-w-0 flex-1 truncate">
                  {step.words}
                </span>
                <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
                  {clock(step.at)}
                </span>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}

function Notes({ held }: { held: HeldCalls }) {
  const notes = [!held.live ? PANEL.ended : null, held.cut ? PANEL.cut : null].filter(Boolean);
  if (notes.length === 0) return null;
  return (
    <p className="px-(--group-pad) pt-2 pb-1 text-muted-foreground text-xs">{notes.join(' ')}</p>
  );
}

export interface ActivityPanelProps {
  /** The Claude session; null while a hosted session has not told its id yet. */
  sessionId: string | null;
  /** The session's folder: paths inside it are shown from there. */
  cwd?: string | null;
  /** `side`: tabs filling a dock or sheet; `page`: both parts one after the other, in a row. */
  layout: 'side' | 'page';
  className?: string;
}

export default function ActivityPanel({
  sessionId,
  cwd = null,
  layout,
  className,
}: ActivityPanelProps) {
  const query = useSessionCalls(sessionId);
  const held = query.data;
  const asked = useQuery({ ...sessionSystemQuery(sessionId ?? ''), enabled: sessionId !== null })
    .data?.record;
  const running = held?.calls.some((c) => c.state === 'running') ?? false;
  const tick = useTick(running);
  // Elapsed times run on the server's clock, as the calls' times do.
  const now = held ? tick + (held.serverNow - held.receivedAt) : tick;
  const nodes = useMemo(() => (held ? callTree(held.calls, held.agents) : []), [held]);
  const entries = useMemo(
    () =>
      sessionId
        ? [
            ...compactEntries(sessionId, held?.selfCompact),
            ...acceptedEntries(held?.autoAccepts),
            ...switchEntries(held?.autoAcceptSwitches),
            ...refusalEntries(held?.refusals),
            ...masterEntries(held?.masterActions),
            ...sentEntries(held?.sends),
            ...systemEntries(asked),
          ].sort((a, b) => b.at - a.at)
        : [],
    [sessionId, held, asked],
  );
  const browser = useMemo(() => browserView(held?.calls ?? [], cwd), [held, cwd]);
  const [large, setLarge] = useState<Capture | null>(null);
  const [tab, setTab] = useState('calls');

  let calls: ReactNode;
  if (!sessionId) calls = <p className={NOTHING}>{PANEL.noSession}</p>;
  else if (query.isPending) {
    calls = (
      <div role="status" aria-label={PANEL.loading} className="grid gap-1.5 p-2">
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-5 rounded-md" />
        ))}
      </div>
    );
  } else if (query.isError && !held) {
    calls = (
      <InlineError
        error={query.error}
        title={PANEL.failedToLoad}
        onTryAgain={() => void query.refetch()}
        retrying={query.isFetching}
        className="m-2"
      />
    );
  } else if (held?.missing && !held.live && entries.length === 0) {
    // A session Claude runs writes its transcript with its first prompt: until then, no calls.
    calls = <p className={NOTHING}>{PANEL.missing}</p>;
  } else if (!held || (held.calls.length === 0 && entries.length === 0)) {
    calls = <p className={NOTHING}>{PANEL.none}</p>;
  } else {
    calls = (
      <>
        <CallList
          nodes={nodes}
          entries={entries}
          sessionId={sessionId}
          cwd={cwd}
          now={now}
          onCapture={setLarge}
        />
        <Notes held={held} />
      </>
    );
  }
  const browserPart =
    sessionId && held ? (
      <Browser view={browser} sessionId={sessionId} onCapture={setLarge} />
    ) : null;
  const browserCount = browser.steps.length;
  const stateSection = sessionId && held?.state && (
    <StateSection
      sessionId={sessionId}
      state={held.state}
      selfCompact={held.selfCompact}
      cut={held.cut}
      now={now}
    />
  );

  const viewer = sessionId && (
    <Dialog open={large !== null} onOpenChange={(o) => !o && setLarge(null)}>
      <DialogContent className="grid max-h-[94dvh] w-[min(96vw,1400px)] max-w-none gap-3 p-3 sm:max-w-none">
        <DialogTitle className="truncate pr-8 text-sm">{large?.label}</DialogTitle>
        <DialogDescription className="sr-only">{PANEL.captures}</DialogDescription>
        {large && (
          <img
            src={imageUrl(sessionId, large.callId, large.n)}
            alt={large.label}
            className="max-h-[82dvh] w-full rounded-lg bg-fill object-contain"
          />
        )}
      </DialogContent>
    </Dialog>
  );

  if (layout === 'page') {
    return (
      <div data-activity-panel="" className={cn('grid min-w-0 gap-4', className)}>
        {stateSection}
        <section aria-label={PANEL.calls} className="grid min-w-0 gap-1.5 [--group-pad:0.75rem]">
          <h3 className={NAME}>{PANEL.calls}</h3>
          <div className="max-h-[28rem] min-w-0 overflow-y-auto overflow-x-hidden rounded-md border border-card-edge py-1">
            {calls}
          </div>
        </section>
        {browserCount > 0 && browserPart && (
          <section
            aria-label={PANEL.browser}
            className="grid min-w-0 gap-1.5 [--group-pad:0.75rem]"
          >
            <h3 className={NAME}>{PANEL.browser}</h3>
            <div className="min-w-0 rounded-md border border-card-edge">{browserPart}</div>
          </section>
        )}
        {viewer}
      </div>
    );
  }

  return (
    <Tabs
      value={tab}
      onValueChange={setTab}
      data-activity-panel=""
      // Groups on the grey ground, as every grouped list (styles/app.css, `grouped`).
      className={cn(
        'flex min-h-0 min-w-0 flex-1 flex-col gap-2 bg-(--group-ground) pt-2',
        className,
      )}
    >
      {stateSection && (
        <div className="max-h-[45%] shrink-0 overflow-y-auto overflow-x-hidden px-2">
          {stateSection}
        </div>
      )}
      <TabsList className="mx-2 h-8 w-auto shrink-0 bg-fill pointer-coarse:h-11!">
        <TabsTrigger value="calls" className="gap-1.5 px-3 text-xs">
          {PANEL.calls}
          {held && <span className="text-muted-foreground tabular-nums">{held.calls.length}</span>}
        </TabsTrigger>
        <TabsTrigger value="browser" className="gap-1.5 px-3 text-xs">
          {PANEL.browser}
          {browserCount > 0 && (
            <span className="text-muted-foreground tabular-nums">{browserCount}</span>
          )}
        </TabsTrigger>
      </TabsList>
      <TabsContent
        value="calls"
        className="mt-0 min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden px-2 pb-2"
      >
        <div className="grouped grouped-rows min-w-0">
          <div className="min-w-0 py-1">{calls}</div>
        </div>
      </TabsContent>
      <TabsContent
        value="browser"
        className="mt-0 min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden px-2 pb-2"
      >
        <div className="grouped grouped-rows min-w-0">{browserPart ?? calls}</div>
      </TabsContent>
      {viewer}
    </Tabs>
  );
}
