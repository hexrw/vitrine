// The Memory block of a long-living session's page (docs/long-living.md): its charter, its playbook
// and its state, a tab each. The owner writes the charter and decides on what the session proposed;
// edits, pins and drops its lessons; and reads its handoffs. Over it stands what is left to do
// (long-next.tsx). Loaded when a session has a memory.

import { LESSON_LINE_MAX, MOMENT_CHOICES } from '@shared/long';
import type {
  LongCharterPart,
  LongLesson,
  LongMemory,
  LongSharedLesson,
  LongText,
} from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ChevronRight, Download } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import { lessonVersionsQuery, longExportUrl, longQuery, useLongWrite } from '@/api/long';
import { GROUP, GROUP_HEADING, GROUP_NOTE } from '@/components/page-group';
import { MenuEntries, MoreButton, RowMenu, useRowMenu } from '@/components/row-menu';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { InlineError } from '@/features/errors/error-box';
import { toastFailure } from '@/features/errors/toast-failure';
import { useNow } from '@/hooks/use-now';
import { modEnter } from '@/lib/composing';
import { ago, stamp } from '@/lib/format';
import { LONG_SHARED, LONG_MEMORY as WORDS } from '@/lib/glossary-long';
import { ROW_MENU } from '@/lib/glossary-menus';
import {
  isRoutineId,
  type LessonAction,
  lessonFacts,
  lessonMenu,
  returnLine,
  sharedFacts,
} from '@/lib/long';
import { cn } from '@/lib/utils';
import { LongNext } from './long-next';
import { LongScoreBlock } from './long-score';

/** A row of a group: words, and what can be done with them under or beside them. */
const ITEM = 'grid min-w-0 gap-1 px-3 py-2.5';
const NAME = 'text-muted-foreground text-xs';
const TEXT = 'whitespace-pre-wrap break-words text-sm';
const ACTS = 'flex flex-wrap items-center gap-2 pt-1';
/** A small button, 44 px to a finger. */
const TOUCH = 'pointer-coarse:min-h-11';

type Write = ReturnType<typeof useWrite>;
export type LongBlockWrite = Write;

/** The block's writes: a refusal is a toast, and what was typed stays. `sessionId`: or a routine's. */
export function useWrite(sessionId: string) {
  const { mutate, isPending } = useLongWrite();
  return {
    busy: isPending,
    run: (write: Parameters<typeof mutate>[0]['write'], done?: () => void) =>
      mutate(
        { id: sessionId, write },
        { onSuccess: () => done?.(), onError: (error) => toastFailure(WORDS.failed, error) },
      ),
  };
}

export function LongBlock({ sessionId }: { sessionId: string }) {
  const id = useId();
  const { data, error, refetch, isFetching } = useQuery(longQuery(sessionId));
  const write = useWrite(sessionId);
  const memory = data?.memory;
  if (error && !memory) {
    return (
      <InlineError
        className="mt-4"
        error={error}
        title={WORDS.notRead}
        retrying={isFetching}
        onTryAgain={() => void refetch()}
      />
    );
  }
  if (data && !memory) return null;
  return (
    <>
      {memory?.mode === 'long' && memory.keeping && (
        <LongNext keeping={memory.keeping} write={write} />
      )}
      <section aria-labelledby={id} data-long-memory={memory?.mode ?? ''} className="mt-4 min-w-0">
        <div className="flex items-center gap-2">
          <h2 id={id} className={cn(GROUP_HEADING, 'flex-1')} title={WORDS.about}>
            {WORDS.title}
          </h2>
          {memory && (
            <Button asChild variant="ghost" size="icon-sm" className="pointer-coarse:size-11">
              <a
                href={longExportUrl(sessionId)}
                download=""
                aria-label={WORDS.export}
                title={WORDS.export}
              >
                <Download aria-hidden="true" />
              </a>
            </Button>
          )}
        </div>
        {memory?.mode === 'normal' && <p className={cn(GROUP_NOTE, 'pb-2')}>{WORDS.off}</p>}
        {memory ? (
          <Tabs defaultValue="charter" className="min-w-0 gap-2">
            <TabsList className="mx-3 h-8 w-auto max-w-sm bg-fill pointer-coarse:h-11!">
              <Tab value="charter" count={memory.charter.proposed.length} waits />
              <Tab value="playbook" count={memory.playbook.kept} />
              <Tab value="state" />
            </TabsList>
            <TabsContent value="charter" className="min-w-0">
              <CharterTab memory={memory} write={write} />
            </TabsContent>
            <TabsContent value="playbook" className="min-w-0">
              <PlaybookTab sessionId={sessionId} memory={memory} write={write} />
            </TabsContent>
            <TabsContent value="state" className="min-w-0">
              <StateTab memory={memory} />
            </TabsContent>
          </Tabs>
        ) : (
          <Skeleton role="status" aria-label={WORDS.reading} className="h-28 rounded-lg" />
        )}
      </section>
      {memory && <LongScoreBlock sessionId={sessionId} />}
    </>
  );
}

export function Tab({
  value,
  count = 0,
  waits = false,
}: {
  value: keyof typeof WORDS.tabs;
  count?: number;
  /** The count is of what waits for the owner. */
  waits?: boolean;
}) {
  return (
    <TabsTrigger value={value} className="gap-1.5 px-3 text-xs">
      {WORDS.tabs[value]}
      {count > 0 && (
        <span className={cn('tabular-nums', waits ? 'text-waiting-ink' : 'text-muted-foreground')}>
          {count}
          {waits && <span className="sr-only"> {WORDS.waits}</span>}
        </span>
      )}
    </TabsTrigger>
  );
}

// ------------------------------------------------------------------ the charter

function CharterTab({ memory, write }: { memory: LongMemory; write: Write }) {
  const now = useNow();
  const { charter } = memory;
  return (
    <div className="grid min-w-0 gap-3">
      {charter.proposed.length > 0 && (
        <section aria-label={WORDS.proposed} className="min-w-0">
          <h3 className={GROUP_HEADING}>{WORDS.proposed}</h3>
          <ul className={GROUP}>
            {charter.proposed.map((text) => (
              <li key={text.id} data-long-proposal={text.id} className={ITEM}>
                <p className={NAME}>
                  {WORDS.parts[text.part]}
                  {text.saidAt !== null && ` · ${WORDS.said(stamp(text.saidAt, now))}`}
                </p>
                <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
                  <p className={cn(TEXT, 'min-w-0 flex-1 basis-60')}>{shown(text)}</p>
                  <div className="flex shrink-0 items-center gap-2">
                    {(['keep', 'drop'] as const).map((act) => (
                      <Button
                        key={act}
                        size="sm"
                        variant={act === 'keep' ? 'default' : 'outline'}
                        disabled={write.busy}
                        className={TOUCH}
                        onClick={() => write.run({ to: 'charter', body: { act, id: text.id } })}
                      >
                        {WORDS[act]}
                      </Button>
                    ))}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      <ul className={GROUP}>
        <PartRow part="purpose" text={charter.purpose} write={write} />
        <li className={ITEM}>
          <Editor part="words" label={WORDS.addWords} text="" write={write}>
            {charter.words.length > 0 && (
              <ul className="grid min-w-0 gap-1">
                {charter.words.map((text) => (
                  <li key={text.id} className="flex min-w-0 items-center gap-2">
                    <p className={cn(TEXT, 'min-w-0 flex-1')}>
                      {shown(text)}{' '}
                      <span className="text-muted-foreground text-xs">
                        {stamp(text.saidAt ?? text.at, now)}
                      </span>
                    </p>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`${WORDS.takeOut}: ${text.text}`}
                      disabled={write.busy}
                      className={cn('-my-1 -mr-2.5 shrink-0 text-muted-foreground', TOUCH)}
                      onClick={() =>
                        write.run({ to: 'charter', body: { act: 'drop', id: text.id } })
                      }
                    >
                      {WORDS.takeOut}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </Editor>
        </li>
        <PartRow part="bounds" text={charter.bounds} write={write} />
        <PartRow part="idle" text={charter.idle} write={write} />
      </ul>
      <p className={GROUP_NOTE}>
        {WORDS.charterNote} {WORDS.room(charter.chars, charter.max)}.
      </p>
    </div>
  );
}

const shown = (text: LongText): string => (text.part === 'words' ? `“${text.text}”` : text.text);

function PartRow({
  part,
  text,
  write,
}: {
  part: LongCharterPart;
  text: LongText | null;
  write: Write;
}) {
  return (
    <li data-long-part={part} className={ITEM}>
      <Editor part={part} label={WORDS.edit} text={text?.text ?? ''} write={write}>
        <p className={cn(TEXT, !text && 'text-muted-foreground')}>{text?.text ?? WORDS.empty}</p>
      </Editor>
    </li>
  );
}

/**
 * A part of the charter in place: its name with a button at the end of its line, its text under
 * them; or, once pressed, the field it is written in.
 */
function Editor({
  part,
  label,
  text,
  write,
  children,
}: {
  part: LongCharterPart;
  label: string;
  text: string;
  write: Write;
  children?: ReactNode;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const name = WORDS.parts[part];
  const heading = (
    <div className="flex min-w-0 items-center justify-between gap-2">
      <p className={NAME}>{name}</p>
      {typed === null && (
        <Button
          size="sm"
          variant="ghost"
          aria-label={`${label}: ${name}`}
          className={cn('-my-1.5 -mr-2.5 shrink-0 text-muted-foreground', TOUCH)}
          onClick={() => setTyped(text)}
        >
          {label}
        </Button>
      )}
    </div>
  );
  if (typed === null) {
    return (
      <>
        {heading}
        {children}
      </>
    );
  }
  const save = () => {
    if (write.busy) return;
    write.run({ to: 'charter', body: { act: 'set', part, text: typed } }, () => setTyped(null));
  };
  return (
    <form
      className="grid gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      {heading}
      {/* The sentences there are stay in sight while one is added. */}
      {part === 'words' && children}
      <Textarea
        autoFocus
        aria-label={name}
        rows={3}
        value={typed}
        placeholder={WORDS.placeholders[part]}
        onChange={(event) => setTyped(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setTyped(null);
          if (!modEnter(event.nativeEvent)) return;
          event.preventDefault();
          save();
        }}
      />
      <SaveCancel
        // An empty part is taken out; an empty sentence is nothing to add.
        disabled={write.busy || (part === 'words' && !typed.trim())}
        onCancel={() => setTyped(null)}
      />
    </form>
  );
}

function SaveCancel({ disabled, onCancel }: { disabled: boolean; onCancel: () => void }) {
  return (
    <div className={ACTS}>
      <Button type="submit" size="sm" disabled={disabled} className={TOUCH}>
        {WORDS.save}
      </Button>
      <Button type="button" size="sm" variant="ghost" className={TOUCH} onClick={onCancel}>
        {WORDS.cancel}
      </Button>
    </div>
  );
}

// ------------------------------------------------------------------ the playbook

const AWAY = (l: LongLesson) => l.state === 'dropped' || l.state === 'merged';

/** `sessionId`: whose it is, a session's or a routine's id. `note`: what stands under the list. */
export function PlaybookTab({
  sessionId,
  memory,
  write,
  note = WORDS.playbookNote,
}: {
  sessionId: string;
  memory: LongMemory;
  write: Write;
  note?: string;
}) {
  const now = useNow();
  const menu = useRowMenu<LongLesson>((a, b) => a.id === b.id);
  const [open, setOpen] = useState<{ id: string; as: 'edit' | 'versions' } | null>(null);
  const [adding, setAdding] = useState(false);
  const [all, setAll] = useState(false);
  const away = memory.lessons.filter(AWAY);
  const lessons = all ? memory.lessons : memory.lessons.filter((l) => !AWAY(l));
  const run = (lesson: LongLesson, act: LessonAction) => {
    if (act === 'edit' || act === 'versions') {
      setOpen(open?.id === lesson.id && open.as === act ? null : { id: lesson.id, as: act });
    } else write.run({ to: 'lesson', lesson: lesson.id, body: { act } });
  };
  return (
    <div className="grid min-w-0 gap-3">
      <ul className={GROUP}>
        {lessons.length === 0 && !adding && (
          <li className={cn(ITEM, 'text-muted-foreground text-sm')}>{WORDS.noLessons}</li>
        )}
        {lessons.map((lesson) => (
          <li
            key={lesson.id}
            data-long-lesson={lesson.ref}
            data-state={lesson.state}
            className="group/row min-w-0"
            {...menu.triggers(lesson)}
          >
            <div className="flex min-w-0 items-start gap-2 px-3 py-2.5">
              <span
                className="min-w-7 text-right text-muted-foreground text-xs tabular-nums leading-5"
                title={WORDS.seen(lesson.count)}
              >
                {/* Once is what every lesson starts with: only more says something. */}
                {lesson.count > 1 && <span aria-hidden="true">×{lesson.count}</span>}
                <span className="sr-only">{WORDS.seen(lesson.count)}</span>
              </span>
              <div className="min-w-0 flex-1">
                <p className={cn(TEXT, AWAY(lesson) && 'text-muted-foreground line-through')}>
                  {lesson.rule}
                </p>
                {lesson.happened && (
                  <p className="break-words text-muted-foreground text-xs">{lesson.happened}</p>
                )}
                <p
                  className={cn(
                    'break-words text-xs',
                    lesson.state === 'candidate' ? 'text-waiting-ink' : 'text-muted-foreground',
                  )}
                >
                  {lessonFacts(lesson, now)}
                </p>
                {(lesson.back ?? []).map((said) => (
                  <p
                    key={`${said.at}:${said.from}`}
                    data-long-return={said.change}
                    className="break-words text-muted-foreground text-xs"
                  >
                    {returnLine(said, now)}
                  </p>
                ))}
                {lesson.state === 'kept' && lesson.sharing === 'proposed' && (
                  <div data-long-share="" className="grid gap-1 pt-1">
                    <p className="break-words text-waiting-ink text-xs">{LONG_SHARED.proposed}</p>
                    {lesson.shareWhy && (
                      <p className="break-words text-muted-foreground text-xs">{lesson.shareWhy}</p>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      {(['share', 'unshare'] as const).map((act) => (
                        <Button
                          key={act}
                          size="sm"
                          variant={act === 'share' ? 'default' : 'outline'}
                          disabled={write.busy}
                          aria-label={`${act === 'share' ? LONG_SHARED.share : LONG_SHARED.notNow}: ${lesson.ref}`}
                          className={TOUCH}
                          onClick={() => run(lesson, act)}
                        >
                          {act === 'share' ? LONG_SHARED.share : LONG_SHARED.notNow}
                        </Button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
              <MoreButton
                name={lesson.ref}
                expanded={menu.isOpenFor(lesson)}
                onOpen={(button) => menu.openAt(lesson, button, 'button')}
                className="shrink-0 pointer-coarse:size-11"
              />
            </div>
            {open?.id === lesson.id && open.as === 'edit' && (
              <LessonForm
                lesson={lesson}
                busy={write.busy}
                onCancel={() => setOpen(null)}
                onSave={(body) =>
                  write.run(
                    { to: 'lesson', lesson: lesson.id, body: { act: 'edit', ...body } },
                    () => setOpen(null),
                  )
                }
              />
            )}
            {open?.id === lesson.id && open.as === 'versions' && (
              <Versions sessionId={sessionId} lesson={lesson} now={now} />
            )}
          </li>
        ))}
        {adding && (
          <li>
            <LessonForm
              lesson={null}
              busy={write.busy}
              onCancel={() => setAdding(false)}
              onSave={(body) => write.run({ to: 'lessons', body }, () => setAdding(false))}
            />
          </li>
        )}
      </ul>
      <div className="flex flex-wrap items-center gap-2 px-3">
        {!adding && (
          <Button size="sm" variant="outline" className={TOUCH} onClick={() => setAdding(true)}>
            {WORDS.addLesson}
          </Button>
        )}
        {away.length > 0 && (
          <Button
            size="sm"
            variant="ghost"
            aria-pressed={all}
            className={TOUCH}
            onClick={() => setAll(!all)}
          >
            {all ? WORDS.hideDropped : WORDS.showDropped(away.length)}
          </Button>
        )}
      </div>
      <p className={GROUP_NOTE}>
        {note} {WORDS.room(memory.playbook.chars, memory.playbook.max)}.
        {memory.lookedAt ? ` ${WORDS.looked(ago(memory.lookedAt, now))}` : ''}
      </p>
      {memory.shared && memory.shared.length > 0 && <SharedLessons lessons={memory.shared} />}
      <RowMenu menu={menu} label={(l) => ROW_MENU.menuFor(l.ref)}>
        {(l) => (
          <MenuEntries<LessonAction>
            entries={lessonMenu(l, memory.project === true)}
            run={(act) => run(l, act)}
          />
        )}
      </RowMenu>
    </div>
  );
}

/** What the project's other sessions shared: theirs to change, on the page each name leads to. */
function SharedLessons({ lessons }: { lessons: readonly LongSharedLesson[] }) {
  return (
    <section aria-label={LONG_SHARED.title} data-long-shared="" className="min-w-0">
      <h3 className={GROUP_HEADING}>{LONG_SHARED.title}</h3>
      <ul className={GROUP}>
        {lessons.map((lesson) => (
          <li key={lesson.id} data-long-lesson={lesson.ref} className={ITEM}>
            <p className={cn(TEXT, !lesson.loaded && 'text-muted-foreground')}>{lesson.rule}</p>
            {lesson.happened && (
              <p className="break-words text-muted-foreground text-xs">{lesson.happened}</p>
            )}
            <p className="break-words text-muted-foreground text-xs">
              {sharedFacts(lesson)}
              {lesson.owner && (
                <>
                  {' · '}
                  {isRoutineId(lesson.owner) ? (
                    <Link
                      to="/routines"
                      search={{ runs: lesson.owner }}
                      data-touch=""
                      className="text-link"
                    >
                      {LONG_SHARED.openRoutine}
                    </Link>
                  ) : (
                    <Link
                      to="/s/$id"
                      params={{ id: lesson.owner }}
                      data-touch=""
                      className="text-link"
                    >
                      {LONG_SHARED.openSession}
                    </Link>
                  )}
                </>
              )}
            </p>
          </li>
        ))}
      </ul>
      <p className={GROUP_NOTE}>{LONG_SHARED.about}</p>
    </section>
  );
}

const ALWAYS = 'always';

function LessonForm({
  lesson,
  busy,
  onSave,
  onCancel,
}: {
  lesson: LongLesson | null;
  busy: boolean;
  onSave: (body: { rule: string; happened: string; when: string | null }) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [rule, setRule] = useState(lesson?.rule ?? '');
  const [happened, setHappened] = useState(lesson?.happened ?? '');
  const [when, setWhen] = useState(lesson?.when ?? ALWAYS);
  // A moment that names a command or files is the session's to write; it stays as it is.
  const named = lesson?.when && !MOMENT_CHOICES.some(([value]) => value === lesson.when);
  return (
    <form
      className="grid gap-3 px-3 pt-1 pb-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (rule.trim() && !busy) onSave({ rule, happened, when: when === ALWAYS ? null : when });
      }}
    >
      {(
        [
          ['rule', WORDS.rule, rule, setRule],
          ['happened', WORDS.happened, happened, setHappened],
        ] as const
      ).map(([key, label, value, set]) => (
        <div key={key} className="grid gap-1.5">
          <Label htmlFor={`${id}-${key}`}>{label}</Label>
          <Input
            id={`${id}-${key}`}
            autoFocus={key === 'rule'}
            autoComplete="off"
            maxLength={LESSON_LINE_MAX}
            value={value}
            onChange={(event) => set(event.target.value)}
          />
        </div>
      ))}
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-when`}>{WORDS.when}</Label>
        <Select value={when} onValueChange={setWhen}>
          <SelectTrigger id={`${id}-when`} className={cn('w-full max-w-72', TOUCH)}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALWAYS}>{WORDS.always}</SelectItem>
            {named && lesson?.when && <SelectItem value={lesson.when}>{lesson.when}</SelectItem>}
            {MOMENT_CHOICES.map(([value, words]) => (
              <SelectItem key={value} value={value}>
                {words}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <SaveCancel disabled={busy || !rule.trim()} onCancel={onCancel} />
    </form>
  );
}

function Versions({
  sessionId,
  lesson,
  now,
}: {
  sessionId: string;
  lesson: LongLesson;
  now: number;
}) {
  const { data, error } = useQuery(lessonVersionsQuery(sessionId, lesson.id));
  if (error) return <InlineError className="mx-3 mb-3" error={error} title={WORDS.notRead} />;
  if (!data) return <Skeleton className="mx-3 mb-3 h-10 rounded-md" />;
  return (
    <ol aria-label={WORDS.versionsOf(lesson.ref)} className="grid gap-1.5 px-3 pb-3 pl-12">
      {data.versions.map((v) => (
        <li key={v.n} className="min-w-0 text-xs">
          <p className="text-muted-foreground">
            {WORDS.changes[v.change]} {WORDS.by[v.by]} · {stamp(v.at, now)}
            {v.why && ` · ${v.why}`}
          </p>
          <p className="break-words">{v.rule}</p>
        </li>
      ))}
    </ol>
  );
}

// ------------------------------------------------------------------ the state

export function StateTab({ memory, none = WORDS.noState }: { memory: LongMemory; none?: string }) {
  const now = useNow();
  const [newest, ...earlier] = memory.states;
  if (!newest) {
    return (
      <div className={GROUP}>
        <p className={cn(ITEM, 'text-muted-foreground text-sm')}>{none}</p>
      </div>
    );
  }
  const text = 'max-h-96 overflow-auto whitespace-pre-wrap break-words text-sm';
  return (
    <div className="grid min-w-0 gap-3">
      <div className={GROUP}>
        <div data-long-state="" className={ITEM}>
          <p className={NAME} title={stamp(newest.at, now)}>
            {WORDS.written(ago(newest.at, now))}
          </p>
          <div className={text}>{newest.text}</div>
        </div>
      </div>
      {earlier.length > 0 && (
        <section aria-label={WORDS.earlier} className="min-w-0">
          <h3 className={GROUP_HEADING}>{WORDS.earlier}</h3>
          <div className={GROUP}>
            {earlier.map((state) => (
              <details key={state.id} className="group/state min-w-0">
                <summary className="flex min-h-(--group-row-h) cursor-pointer list-none items-center gap-2 px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
                  <ChevronRight
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-muted-foreground group-open/state:rotate-90"
                  />
                  {WORDS.written(stamp(state.at, now))}
                </summary>
                <div className={cn(text, 'px-3 pb-3')}>{state.text}</div>
              </details>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
