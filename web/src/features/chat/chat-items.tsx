// What a conversation's rows look like (docs/chat.md): the person's prompts as bands across the
// column, Claude's text as Markdown, tool calls as one quiet line each that opens to what they did
// (a command and its output, an edit as a diff, a read's lines, a search's hits, a fetch, a
// subagent's own steps, a task list, a plan, questions and their answers), quiet notes for
// compaction, /clear, a mode or model change and a stop. Text from the transcript is untrusted:
// Markdown goes through the sanitising renderer, everything else is text, images come only from
// the session's own transcript by position.
import type {
  ChatCallItem,
  ChatItem,
  ChatLiveLine,
  ChatNoteItem,
  ChatPromptItem,
  SessionSender,
  ToolCall,
} from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import {
  AlarmClock,
  Check,
  Circle,
  CircleDot,
  FileText,
  MessagesSquare,
  MoonStar,
} from 'lucide-react';
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { attachmentUrl, conversationImageUrl, useConversation } from '@/api/chat';
import { settingsQuery } from '@/api/queries';
import { CodeBlock, CopyButton } from '@/components/code-block';
import { DiffLines } from '@/components/diff-lines';
import { OutLink } from '@/components/out-link';
import { SentMark } from '@/components/sent-mark';
import { type Shape, StateShape } from '@/components/state-shape';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { ChangeAsked, ChangeRecorded } from '@/features/answers/change-answer';
import { OwnerBubble } from '@/features/conversation/owner-bubble';
import { EndNote, ReplyBlock } from '@/features/conversation/reply-block';
import { StepLine } from '@/features/conversation/step-line';
import { macZone } from '@/features/remote/caller';
import Markdown from '@/features/session/insights/markdown';
import { callLine } from '@/lib/activity';
import { carryOnPrompt } from '@/lib/after-sleep';
import { attachmentsIn } from '@/lib/attachments';
import { type CallFold, foldFiles, foldTook, foldWords } from '@/lib/call-fold';
import { callFact, callTook, startsOpen, tailOf } from '@/lib/call-line';
import { askedRecords } from '@/lib/change-answer';
import { languageOfCall, prettyJson, readParts } from '@/lib/code';
import type { SentPrompt } from '@/lib/conversation';
import { diffLines, foldDiff } from '@/lib/diff-lines';
import { isHttpUrl } from '@/lib/files';
import { clockTime } from '@/lib/format';
import { CALL_STATE } from '@/lib/glossary-activity';
import { BOX, CHAT, MODE_WORDS, NEXT } from '@/lib/glossary-chat';
import { hookNotesView } from '@/lib/hook-notes';
import { macInstant } from '@/lib/mac-clock';
import { contextParts } from '@/lib/next-prompt';
import { senderLine } from '@/lib/session-sends';
import { cn } from '@/lib/utils';
import { wakeUpPrompt, whenWords } from '@/lib/wake-ups';

/** Output lines shown before "Show all". */
const FOLD_LINES = 12;

const clock = (at: number | null) => (at === null ? '' : clockTime(at));

// ------------------------------------------------------------------ prompts

function Images({
  sessionId,
  at,
  count,
  call = null,
}: {
  sessionId: string;
  at: number;
  count: number;
  call?: string | null;
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {Array.from({ length: count }, (_, n) => {
        const src = conversationImageUrl(sessionId, at, n, call);
        return (
          <a
            // biome-ignore lint/suspicious/noArrayIndexKey: the images of a line never move
            key={n}
            href={src}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={CHAT.openImage(n + 1)}
            className="block size-20 overflow-hidden rounded-lg bg-fill outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <img
              src={src}
              alt={CHAT.image(n + 1)}
              loading="lazy"
              decoding="async"
              className="size-full object-cover"
            />
          </a>
        );
      })}
    </div>
  );
}

/** Files attached from the chat's box, named in the prompt as @path: an image's picture, a file's name. */
function Attachments({ files }: { files: ReturnType<typeof attachmentsIn>['files'] }) {
  if (files.length === 0) return null;
  return (
    <ul aria-label={BOX.attach.sent} className="flex flex-wrap gap-1.5" data-attachments="">
      {files.map((f) =>
        f.image ? (
          <li key={f.name}>
            <a
              href={attachmentUrl(f.hosted, f.name)}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={BOX.attach.image(f.name)}
              className="block size-20 overflow-hidden rounded-lg bg-fill outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <img
                src={attachmentUrl(f.hosted, f.name)}
                alt={BOX.attach.image(f.name)}
                loading="lazy"
                decoding="async"
                className="size-full object-cover"
              />
            </a>
          </li>
        ) : (
          <li
            key={f.name}
            className="flex items-center gap-1.5 rounded-lg bg-fill px-2 py-1 text-muted-foreground text-xs"
          >
            <FileText aria-hidden="true" className="size-3.5" />
            {BOX.attach.file(f.name)}
          </li>
        ),
      )}
    </ul>
  );
}

/** Above a prompt a session sent by command: which one, with the way to its page. */
function SenderLine({ from }: { from: SessionSender }) {
  const { words, title, page } = senderLine(from);
  const shown = title ?? words;
  return (
    <p
      data-chat-sent-by={from.by}
      className="flex max-w-full items-center gap-1.5 text-muted-foreground text-xs"
    >
      <MessagesSquare aria-hidden="true" className="size-3.5 shrink-0" />
      {title !== null && <span className="shrink-0">{words}</span>}
      {page !== null ? (
        <Link
          to="/s/$id"
          params={{ id: page }}
          className="min-w-0 truncate underline-offset-2 hover:underline"
        >
          {shown}
        </Link>
      ) : (
        <span className="min-w-0 truncate">{shown}</span>
      )}
    </p>
  );
}

export function PromptBubble({
  item,
  sessionId,
  more = null,
}: {
  item: ChatPromptItem;
  sessionId: string;
  /** Its menu's button, beside its time. */
  more?: ReactNode;
}) {
  // A prompt Vitrine typed for the session's own wake-up, or to carry on after the Mac slept:
  // said for what it is, without its marker, never as the owner's. One a session sent by command
  // is that session's, whatever marker its words carry.
  const wakeUp = item.sentBy ? null : wakeUpPrompt(item.text);
  const carryOn = wakeUp || item.sentBy ? null : carryOnPrompt(item.text);
  // The marker's times are the Mac's clock: written here as every other time.
  const here = (written: string) =>
    item.at === null ? written : clock(macInstant(written, item.at, macZone()));
  const { text, files } = attachmentsIn(wakeUp?.note ?? carryOn?.note ?? item.text);
  return (
    <OwnerBubble
      text={text}
      mono={Boolean(item.command)}
      data-chat-prompt=""
      data-chat-wake-up={wakeUp ? '' : undefined}
      data-chat-carry-on={carryOn ? '' : undefined}
      above={
        item.sentBy ? (
          <SenderLine from={item.sentBy} />
        ) : wakeUp ? (
          <p className="flex items-center gap-1.5 text-muted-foreground text-xs">
            <AlarmClock aria-hidden="true" className="size-3.5" />
            {wakeUp.limit
              ? CHAT.limitCarryOn(here(wakeUp.asked))
              : CHAT.wakeUp(here(wakeUp.asked), here(wakeUp.due))}
          </p>
        ) : carryOn ? (
          <p className="flex items-center gap-1.5 text-muted-foreground text-xs">
            <MoonStar aria-hidden="true" className="size-3.5" />
            {CHAT.carryOn(here(carryOn.at))}
          </p>
        ) : (
          <p className="sr-only">{CHAT.you}</p>
        )
      }
      aside={
        <>
          {more && <span className="-my-2 flex pointer-coarse:-my-3">{more}</span>}
          {item.sentFrom && !item.sentBy && !wakeUp && !carryOn && (
            <SentMark from={item.sentFrom} time={item.at === null ? null : clock(item.at)} />
          )}
          {item.at !== null && clock(item.at)}
        </>
      }
    >
      <Attachments files={files} />
      {item.images > 0 && <Images sessionId={sessionId} at={item.pos} count={item.images} />}
    </OwnerBubble>
  );
}

/** A prompt sent from the prompt box that the transcript does not show yet. */
export function SentBubble({
  sent,
  onRetry,
  onDismiss,
}: {
  sent: SentPrompt;
  onRetry: () => void;
  onDismiss: () => void;
}) {
  const failed = sent.state === 'failed';
  const { text, files } = attachmentsIn(sent.text);
  return (
    <OwnerBubble
      text={text}
      tone={failed ? 'failed' : 'sent'}
      data-chat-sent={sent.starting ? 'starting' : sent.state}
    >
      <Attachments files={files} />
      <p
        role={failed ? 'alert' : 'status'}
        className={cn(
          'flex flex-wrap items-center gap-x-2 text-xs',
          failed ? 'text-destructive' : 'text-muted-foreground',
        )}
      >
        {(sent.state === 'sending' || sent.starting) && (
          <Spinner className="size-3" aria-hidden="true" />
        )}
        <span>
          {failed
            ? `${BOX.failed}${sent.error ? `: ${sent.error}` : ''}`
            : sent.state === 'sending'
              ? BOX.sending
              : sent.starting
                ? BOX.starting
                : sent.queued
                  ? BOX.queued
                  : BOX.sent}
        </span>
        {failed && (
          <>
            <Button variant="link" size="xs" className="h-auto p-0 text-xs" onClick={onRetry}>
              {BOX.retry}
            </Button>
            <Button
              variant="link"
              size="xs"
              className="h-auto p-0 text-muted-foreground text-xs"
              onClick={onDismiss}
            >
              {BOX.dismiss}
            </Button>
          </>
        )}
      </p>
    </OwnerBubble>
  );
}

// --------------------------------------------------------------------- text

// -------------------------------------------------------------------- notes

/**
 * Under a prompt: what hooks added to it (lib/hook-notes.ts). The owner's answers that waited for
 * it, for the person, in one line with what Claude read behind Show, as always; the notes for the
 * session in one quiet line of their own that opens in place, folded, open or hidden as the
 * setting chatHookNotes says.
 */
function ContextLine({ text }: { text: string }) {
  const show = useQuery(settingsQuery).data?.settings.chatHookNotes;
  const view = hookNotesView(text, show);
  if (view.person === null && view.session.length === 0) return null;
  return (
    <div data-chat-context="" className="chat-measure">
      <div className="grid justify-items-start gap-1 text-xs">
        {view.person !== null && <PersonNotes text={view.person} />}
        {view.session.length > 0 && (
          <SessionNotes
            notes={view.session.map((n) => n.text)}
            vitrineOnly={view.vitrineOnly}
            startOpen={view.open}
          />
        )}
      </div>
    </div>
  );
}

/** The owner's answers that went with the prompt, named, with what Claude read behind Show. */
function PersonNotes({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const { answers } = contextParts(text);
  return (
    <div data-hook-note-for="person" className="grid justify-items-start gap-1">
      <p className="flex flex-wrap items-center gap-x-2 text-muted-foreground">
        <span>{answers.length > 0 ? NEXT.sentWith(answers) : NEXT.added}</span>
        <Button
          size="xs"
          variant="link"
          className="h-5 px-0"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? NEXT.hideText : NEXT.showText}
        </Button>
      </p>
      {open && <NoteText text={text} />}
    </div>
  );
}

/** The notes for the session: one quiet line, "Vitrine added 2 notes for the session", that opens. */
function SessionNotes({
  notes,
  vitrineOnly,
  startOpen,
}: {
  notes: string[];
  vitrineOnly: boolean;
  startOpen: boolean;
}) {
  const [open, setOpen] = useState(startOpen);
  return (
    <div data-hook-notes="" className="grid justify-items-start gap-1">
      <Button
        size="xs"
        variant="link"
        className="h-5 px-0 text-muted-foreground"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {NEXT.sessionNotes(notes.length, vitrineOnly)}
      </Button>
      {open &&
        notes.map((note, i) => (
          // The notes never change order once written: their place is their key.
          // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list
          <NoteText key={i} text={note} hookNote />
        ))}
    </div>
  );
}

function NoteText({ text, hookNote = false }: { text: string; hookNote?: boolean }) {
  return (
    <p
      data-hook-note={hookNote ? '' : undefined}
      className="max-w-full whitespace-pre-wrap border-l pl-3 text-foreground [overflow-wrap:anywhere]"
    >
      {text}
    </p>
  );
}

export function NoteLine({ item }: { item: ChatNoteItem }) {
  if (item.note === 'context') return <ContextLine text={item.value ?? ''} />;
  const words =
    item.note === 'compact'
      ? CHAT.note.compact(item.value)
      : item.note === 'clear'
        ? CHAT.note.clear
        : item.note === 'mode'
          ? CHAT.note.mode(MODE_WORDS[item.value ?? ''] ?? item.value ?? '')
          : item.note === 'model'
            ? CHAT.note.model(item.value ?? '')
            : item.note === 'rewound'
              ? CHAT.note.rewound(item.value)
              : CHAT.note.interrupt;
  return (
    <p
      data-chat-note={item.note}
      className="pl-(--chat-gutter) text-muted-foreground text-xs leading-5"
    >
      {words}
      {item.at !== null && <span className="tabular-nums"> · {clock(item.at)}</span>}
    </p>
  );
}

const LINE_TONES: Record<ChatLiveLine['level'], string> = {
  error: 'text-destructive',
  warning: 'text-waiting-ink',
  info: 'text-muted-foreground',
};

/** An error, a retry, a limit or an interrupted turn of a session through the Agent SDK. */
export function SystemLine({ line, now }: { line: ChatLiveLine; now: number }) {
  return (
    <p
      data-chat-line={line.about}
      className={cn(
        'pl-(--chat-gutter) text-xs leading-5',
        // A command's answer keeps its own lines (a report's rows).
        line.about === 'command' && 'whitespace-pre-wrap break-words',
        LINE_TONES[line.level],
      )}
    >
      {line.text}
      {line.resetsAt != null && `, ${CHAT.note.resets(whenWords(line.resetsAt, now))}`}
      <span className="text-muted-foreground tabular-nums"> · {clock(line.at)}</span>
    </p>
  );
}

// -------------------------------------------------------------------- calls

const CALL_SHAPE: Record<ChatCallItem['state'], Shape> = {
  running: 'working',
  done: 'done',
  failed: 'failed',
  stopped: 'asleep',
};

function StateMark({ state }: { state: ChatCallItem['state'] }) {
  const label = CALL_STATE[state];
  return (
    <span data-call-state={state} className="grid place-items-center">
      <StateShape shape={CALL_SHAPE[state]} label={label} />
      <span className="sr-only">{label}</span>
    </span>
  );
}

/** A call as the Activity panel words it. */
const asToolCall = (call: ChatCallItem): ToolCall =>
  ({ ...call, browser: null, input: '', child: null, agent: null, seq: 0 }) as unknown as ToolCall;

/** An edit's diff, up to its twelfth changed line; the rest behind "Show 48 more". */
function EditDiff({ item, diff }: { item: ChatCallItem; diff: string }) {
  const [all, setAll] = useState(false);
  const lines = diffLines(diff);
  const { shown, more } = foldDiff(lines);
  return (
    <figure
      className="code-block"
      data-code-block=""
      data-bare=""
      data-diff=""
      aria-label={CHAT.call.changes(item.added ?? 0, item.removed ?? 0)}
    >
      <span className="code-corner">
        <CopyButton text={diff} copies={CHAT.call.copies.diff} />
      </span>
      <div className="code-scroll">
        <DiffLines lines={all ? lines : shown} path={item.target ?? ''} />
      </div>
      {more > 0 && (
        <Button
          variant="link"
          size="xs"
          aria-expanded={all}
          className="mx-3 mb-1 h-6 p-0 text-xs pointer-coarse:h-11"
          onClick={() => setAll((a) => !a)}
        >
          {all ? CHAT.call.showLess : CHAT.call.showMore(more)}
        </Button>
      )}
    </figure>
  );
}

/** A failed command's last lines, the reason it failed among them; all of them behind a press. */
function FailedOutput({ item, output }: { item: ChatCallItem; output: string }) {
  const [all, setAll] = useState(false);
  const { text, before } = tailOf(output);
  return (
    <div className="grid min-w-0 gap-1">
      {before > 0 && (
        <Button
          variant="link"
          size="xs"
          aria-expanded={all}
          className="h-6 justify-self-start p-0 text-xs pointer-coarse:h-11"
          onClick={() => setAll((a) => !a)}
        >
          {all
            ? CHAT.call.showLess
            : CHAT.call.showAll(Math.max(item.outputLines, output.split('\n').length))}
        </Button>
      )}
      <CodeBlock
        bare
        code={all ? output : text}
        language={languageOfCall(item, 'output', output)}
        label={CHAT.call.output}
        copies={CHAT.call.copies.output}
        scrollClassName="max-h-80"
      />
    </div>
  );
}

/** Output folded after FOLD_LINES lines, with the count of the whole. */
function Output({ item, text: whole, lines }: { item: ChatCallItem; text: string; lines: number }) {
  const [all, setAll] = useState(false);
  const read = item.tool === 'read';
  // A read: Claude Code's notes to Claude (a memory's age) apart from the file's lines.
  // Any other result that is JSON on one line: laid out, shown and copied so.
  const { body: text, notes } = read
    ? readParts(whole)
    : { body: prettyJson(whole) ?? whole, notes: [] };
  const shown = text.split('\n');
  const long = shown.length > FOLD_LINES;
  const range = read && item.lines ? CHAT.call.lines(item.lines.from, item.lines.count) : null;
  return (
    <div className="grid min-w-0 gap-1">
      {notes.map((note) => (
        <p key={note} className="text-muted-foreground text-xs [overflow-wrap:anywhere]">
          {CHAT.call.reminder(note)}
        </p>
      ))}
      {text.trim() === '' ? (
        <p className="text-muted-foreground text-xs">{CHAT.call.noOutput}</p>
      ) : (
        <CodeBlock
          code={long && !all ? shown.slice(0, FOLD_LINES).join('\n') : text}
          // Folded or whole, one language: the whole output decides it.
          language={languageOfCall(item, 'output', text)}
          label={range ?? CHAT.call.output}
          copies={read ? CHAT.call.copies.lines : CHAT.call.copies.output}
          numbered={read}
          scrollClassName="max-h-80"
        />
      )}
      {long && (
        <Button
          variant="link"
          size="xs"
          aria-expanded={all}
          className="h-auto justify-self-start p-0 text-xs"
          onClick={() => setAll((a) => !a)}
        >
          {all ? CHAT.call.showLess : CHAT.call.showAll(Math.max(lines, shown.length))}
        </Button>
      )}
    </div>
  );
}

function Todos({ todos }: { todos: NonNullable<ChatCallItem['todos']> }) {
  return (
    <ul className="grid gap-1 text-sm">
      {todos.map((todo, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a list as the call set it
        <li key={i} className="flex min-w-0 items-start gap-2">
          {todo.status === 'completed' ? (
            <Check aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
          ) : todo.status === 'in_progress' ? (
            <CircleDot aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-mark-busy" />
          ) : (
            <Circle aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
          )}
          <span className="sr-only">{CHAT.todo[todo.status] ?? todo.status}: </span>
          <span
            className={cn(
              'min-w-0 [overflow-wrap:anywhere]',
              todo.status === 'completed' && 'text-muted-foreground line-through',
            )}
          >
            {todo.text}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The question tool's name as Claude Code calls it (src/cli/mcp.ts). */
const ASK_OWNER = 'mcp__vitrine__ask_owner';

function Questions({
  questions,
  change,
}: {
  questions: NonNullable<ChatCallItem['questions']>;
  /** Change answer, under the answer of the question at this place. */
  change?: (n: number) => ReactNode;
}) {
  return (
    <dl className="grid gap-2.5">
      {questions.map((q, n) => (
        <div key={q.question} className="grid gap-0.5">
          <dt className="font-semibold">{q.question}</dt>
          <dd className={cn(q.answer ? 'text-foreground' : 'text-muted-foreground')}>
            {q.answer ?? CHAT.call.notAnswered}
            {q.notes && <span className="text-muted-foreground"> · {q.notes}</span>}
          </dd>
          {q.answer && change && <dd>{change(n)}</dd>}
        </div>
      ))}
    </dl>
  );
}

/** A subagent's own steps, read from its transcript when opened. */
function AgentSteps({
  sessionId,
  call,
  cwd,
}: {
  sessionId: string;
  call: ChatCallItem;
  cwd: string | null;
}) {
  const steps = useConversation(sessionId, { busy: call.state === 'running', call: call.id });
  const items = (steps.data?.items ?? []).filter((i) => i.kind === 'call' || i.kind === 'text');
  return (
    <div className="grid min-w-0 gap-1">
      <p className="text-muted-foreground text-xs">{CHAT.call.steps}</p>
      {steps.isPending ? (
        <p className="text-muted-foreground text-xs">{CHAT.call.readingSteps}</p>
      ) : items.length === 0 ? (
        <p className="text-muted-foreground text-xs">{CHAT.call.noSteps}</p>
      ) : (
        <ol className="grid min-w-0 border-l">
          {items.map((item) =>
            item.kind === 'call' ? (
              <li key={item.id}>
                <CallRow item={item} sessionId={sessionId} cwd={cwd} now={Date.now()} nested />
              </li>
            ) : item.kind === 'text' ? (
              <li key={item.id} className="py-1 pl-(--chat-gutter) text-sm">
                <Markdown text={item.text} className="chat-prose chat-prose-small" />
              </li>
            ) : null,
          )}
        </ol>
      )}
    </div>
  );
}

function CallDetails({
  item,
  sessionId,
  cwd,
  command,
}: {
  item: ChatCallItem;
  sessionId: string;
  cwd: string | null;
  /** The command in a block of its own: its line does not say the whole of it. */
  command: boolean;
}) {
  const out =
    item.output !== null &&
    item.tool === 'bash' &&
    item.state === 'failed' &&
    item.output.trim() ? (
      <FailedOutput key="out" item={item} output={item.output} />
    ) : item.output !== null ? (
      <Output key="out" item={item} text={item.output} lines={item.outputLines} />
    ) : null;
  const parts: ReactNode[] = [];
  switch (item.tool) {
    case 'bash':
      if (item.target && command) {
        parts.push(
          <CodeBlock
            key="cmd"
            code={item.target}
            language={languageOfCall(item, 'command')}
            label={CHAT.call.command}
            copies={CHAT.call.copies.command}
            scrollClassName="max-h-80"
          />,
        );
      }
      parts.push(out);
      break;
    case 'edit':
      if (item.diff) {
        parts.push(<EditDiff key="diff" item={item} diff={item.diff} />);
      }
      if (item.state === 'failed') parts.push(out);
      break;
    case 'write':
      if (item.body !== null) {
        parts.push(
          <CodeBlock
            key="body"
            code={item.body}
            language={languageOfCall(item, 'body')}
            label={CHAT.call.fileText}
            copies={CHAT.call.copies.text}
            scrollClassName="max-h-80"
          />,
        );
      }
      if (item.state === 'failed') parts.push(out);
      break;
    case 'fetch':
      if (item.target && isHttpUrl(item.target)) {
        parts.push(
          <OutLink
            key="url"
            url={item.target}
            className="justify-self-start text-sm [overflow-wrap:anywhere]"
            linkClassName="underline decoration-foreground/30 underline-offset-2"
          >
            {item.target}
          </OutLink>,
        );
      }
      parts.push(out);
      break;
    case 'agent':
      if (item.body) {
        parts.push(
          <CodeBlock
            key="task"
            code={item.body}
            language={null}
            label={CHAT.call.task}
            copies={CHAT.call.copies.task}
            scrollClassName="max-h-40"
          />,
        );
      }
      parts.push(<AgentSteps key="steps" sessionId={sessionId} call={item} cwd={cwd} />);
      if (item.output) parts.push(out);
      break;
    case 'tasks':
      if (item.todos) parts.push(<Todos key="todos" todos={item.todos} />);
      else parts.push(out);
      break;
    case 'plan':
      if (item.body) {
        parts.push(<Markdown key="plan" text={item.body} className="chat-prose" />);
      }
      break;
    case 'question':
      if (item.questions) {
        parts.push(
          <Questions
            key="q"
            questions={item.questions}
            change={(n) => <ChangeAsked sessionId={sessionId} call={item.id} n={n} />}
          />,
        );
      }
      break;
    case 'other':
      if (item.body) {
        parts.push(
          <CodeBlock
            key="input"
            code={item.body}
            language={languageOfCall(item, 'input')}
            label={CHAT.call.input}
            copies={CHAT.call.copies.input}
            scrollClassName="max-h-48"
          />,
        );
      }
      parts.push(out);
      if (item.name === ASK_OWNER) {
        parts.push(
          <ChangeRecorded key="answers" sessionId={sessionId} ids={askedRecords(item.output)} />,
        );
      }
      break;
    default:
      parts.push(out);
  }
  return (
    <div className="grid min-w-0 gap-2 pt-0.5 pb-1.5 pl-(--chat-gutter)">
      {item.note && item.tool !== 'agent' && (
        <p className="text-muted-foreground text-xs [overflow-wrap:anywhere]">{item.note}</p>
      )}
      {item.lines &&
        item.tool === 'read' &&
        (item.output === null || item.output.trim() === '') && (
          <p className="text-muted-foreground text-xs">
            {CHAT.call.lines(item.lines.from, item.lines.count)}
          </p>
        )}
      {parts}
      {item.images > 0 && item.resultPos !== null && (
        <Images sessionId={sessionId} at={item.resultPos} count={item.images} call={item.id} />
      )}
    </div>
  );
}

/** Finished calls in a row as one line (lib/call-fold.ts); open, they stand under it. */
export function CallsFold({ fold, onToggle }: { fold: CallFold; onToggle: () => void }) {
  const files = foldFiles(fold.calls);
  return (
    <div className="min-w-0" data-chat-fold={fold.calls.length}>
      <StepLine
        verb={CHAT.fold.calls(fold.calls.length)}
        what={files && `· ${files}`}
        label={CHAT.fold.label(fold.calls.length, foldWords(fold.calls))}
        mark={<StateMark state="done" />}
        trailing={foldTook(fold.calls)}
        open={fold.open}
        onToggle={onToggle}
      />
    </div>
  );
}

export function CallRow({
  item,
  sessionId,
  cwd,
  now,
  nested = false,
  open: openProp,
  onToggle,
}: {
  item: ChatCallItem;
  sessionId: string;
  cwd: string | null;
  now: number;
  nested?: boolean;
  open?: boolean;
  onToggle?: (open: boolean) => void;
}) {
  // Until its line is pressed a call is as it starts: a diff opens as the edit's result comes.
  const [ownOpen, setOwnOpen] = useState<boolean | null>(null);
  const open = openProp ?? ownOpen ?? startsOpen(item, nested);
  const toggle = () => (onToggle ? onToggle(!open) : setOwnOpen(!open));
  const line = callLine(asToolCall(item), cwd);
  const time = callTook(item, now);
  const fact = callFact(item);
  const full = [line.verb, line.what].filter(Boolean).join(' ');
  // Opened, a command is said again only when its line cut it or it has several lines; else the
  // line has its Copy beside it.
  const words = useRef<HTMLDivElement>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const said = open && words.current?.querySelector('[data-step-words]');
    if (said) setCut(said.scrollWidth > said.clientWidth);
  }, [open]);
  const target = item.tool === 'bash' ? item.target : null;
  const command = target !== null && (cut || target.includes('\n'));
  return (
    <div className="min-w-0" data-chat-call={item.id} data-tool={item.tool}>
      <div ref={words} className="flex items-center gap-1">
        <div className="min-w-0 flex-1">
          <StepLine
            verb={line.verb}
            what={line.what || null}
            code={line.code}
            failed={item.state === 'failed'}
            mark={<StateMark state={item.state} />}
            nested={nested}
            open={open}
            onToggle={toggle}
            label={CHAT.call.open(full)}
            trailing={
              <>
                {item.tool === 'edit' && item.added !== null && (
                  <span
                    className="shrink-0"
                    title={CHAT.call.changes(item.added, item.removed ?? 0)}
                  >
                    <span className="text-(--code-inserted)">{CHAT.call.added(item.added)}</span>{' '}
                    <span className="text-(--code-deleted)">
                      {CHAT.call.removed(item.removed ?? 0)}
                    </span>
                  </span>
                )}
                {item.background && (
                  <span className="shrink-0 font-sans">{CHAT.call.background}</span>
                )}
                {(fact || time) && (
                  <span className="shrink-0">{[fact, time].filter(Boolean).join(' · ')}</span>
                )}
              </>
            }
          />
        </div>
        {open && ownOpen !== null && target && !command && (
          <span data-copy-beside="" className="flex shrink-0">
            <CopyButton text={target} copies={CHAT.call.copies.command} />
          </span>
        )}
      </div>
      {open && <CallDetails item={item} sessionId={sessionId} cwd={cwd} command={command} />}
    </div>
  );
}

/** One item of the transcript. */
export function ItemRow({
  item,
  sessionId,
  cwd,
  now,
  open,
  onToggle,
  more = null,
  last = false,
}: {
  item: ChatItem;
  sessionId: string;
  cwd: string | null;
  now: number;
  /** A prompt's or a reply's menu button. */
  more?: ReactNode;
  /** The conversation's last reply: on a touch screen its button has a row of its own. */
  last?: boolean;
  open?: boolean;
  onToggle?: (open: boolean) => void;
}) {
  switch (item.kind) {
    case 'prompt':
      return <PromptBubble item={item} sessionId={sessionId} more={more} />;
    case 'text':
      return (
        <>
          <ReplyBlock text={item.text} speaker={CHAT.claude} data-chat-text="">
            {item.cut && <EndNote text={CHAT.cut} className="mt-1" />}
          </ReplyBlock>
          {more && (
            // At a desk beside the first line, where the prose ends (as chat-measure). On a
            // touch screen the button is always there: under the last line, as a prompt's, so the
            // text keeps the whole width; its dots stand in the gap to the next message, which the
            // row holds for it (gapHolds), and it reaches up over the text's end for a finger.
            <span
              className={cn(
                'absolute -top-0.5 left-[min(calc(100%-1.75rem),calc(var(--chat-gutter)+var(--chat-prose)+0.25rem))] flex',
                last
                  ? 'pointer-coarse:static pointer-coarse:-mt-2 pointer-coarse:justify-end'
                  : 'pointer-coarse:top-auto pointer-coarse:right-0 pointer-coarse:bottom-0 pointer-coarse:left-auto pointer-coarse:[&>button]:items-end pointer-coarse:[&>button]:pb-0.5',
              )}
            >
              {more}
            </span>
          )}
        </>
      );
    case 'call':
      return (
        <CallRow
          item={item}
          sessionId={sessionId}
          cwd={cwd}
          now={now}
          open={open}
          onToggle={onToggle}
        />
      );
    case 'note':
      return <NoteLine item={item} />;
    default:
      return null;
  }
}
