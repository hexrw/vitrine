// What a long-living session has left to do and how it goes on by itself (docs/long-living.md, "Next"),
// over its memory on its page: how it stands and why, what it used today, its steps in order, and what
// it may do with nobody there. Loaded with the Memory block (long-block.tsx).

import { LONG_MAY, STEP_MAX } from '@shared/long-keep';
import type { LongItem, LongKeeping, LongMay } from '@shared/types';
import { ChevronRight } from 'lucide-react';
import { type FormEvent, type ReactNode, useId, useState } from 'react';
import { GROUP, GROUP_HEADING, GROUP_NOTE } from '@/components/page-group';
import { MenuEntries, MoreButton, RowMenu, useRowMenu } from '@/components/row-menu';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { isPairedDevice } from '@/features/remote/caller';
import { useNow } from '@/hooks/use-now';
import { LONG_MEMORY, MAY_WORDS, LONG_NEXT as WORDS } from '@/lib/glossary-long';
import { ROW_MENU } from '@/lib/glossary-menus';
import { keepingLine, type StepAction, stepFacts, stepMenu, todayLine } from '@/lib/long';
import { cn } from '@/lib/utils';
import type { LongBlockWrite } from './long-block';

const ITEM = 'grid min-w-0 gap-1 px-3 py-2.5';
const QUIET = 'text-muted-foreground';
const NOTE = `${QUIET} text-xs`;
/** A small button, 44 px to a finger. */
const TOUCH = 'pointer-coarse:min-h-11';

export function LongNext({ keeping, write }: { keeping: LongKeeping; write: LongBlockWrite }) {
  const id = useId();
  const [closed, setClosed] = useState(false);
  const held = keeping.state === 'paused' || keeping.state === 'stopped';
  return (
    <section
      aria-labelledby={id}
      data-long-next={keeping.state ?? ''}
      className="mt-4 grid min-w-0 gap-2"
    >
      <div className="flex items-center gap-2">
        <h2 id={id} className={cn(GROUP_HEADING, 'flex-1')} title={WORDS.about}>
          {WORDS.title}
        </h2>
        <Button
          size="sm"
          variant="outline"
          disabled={write.busy}
          className={cn('mr-3', TOUCH)}
          onClick={() => write.run({ to: 'pause', body: { paused: !held } })}
        >
          {held ? WORDS.goOn : WORDS.pause}
        </Button>
      </div>
      <div className={GROUP}>
        <div className={ITEM} data-long-today="">
          <p
            className={cn('text-sm', keeping.state === 'stopped' && 'font-medium text-waiting-ink')}
          >
            {keepingLine(keeping)}
          </p>
          <p className={cn(NOTE, 'tabular-nums')}>{todayLine(keeping)}</p>
        </div>
        {keeping.needsTick && <Unwatched write={write} />}
        {/* Not where the line above says the same already. */}
        {!keeping.guarded && keeping.why !== 'unguarded' && (
          <p className={cn(ITEM, 'text-sm')}>
            <span>
              {WORDS.unguarded} <code className="break-words">{WORDS.install}</code>
            </span>
          </p>
        )}
      </div>
      <Steps keeping={keeping} write={write} />
      {closed && (
        <ul className={GROUP}>
          {keeping.closed.map((item) => (
            <Closed key={item.id} item={item} />
          ))}
        </ul>
      )}
      {keeping.closed.length > 0 && (
        <div className="px-1">
          <Button
            size="sm"
            variant="ghost"
            aria-expanded={closed}
            className={cn('px-2 text-muted-foreground', TOUCH)}
            onClick={() => setClosed(!closed)}
          >
            {closed ? WORDS.hideClosed : WORDS.showClosed(keeping.closed.length)}
          </Button>
        </div>
      )}
      <Alone keeping={keeping} write={write} />
    </section>
  );
}

// ------------------------------------------------------------------ a step

/** The steps left, one menu for them all, and the row that adds one. */
function Steps({ keeping, write }: { keeping: LongKeeping; write: LongBlockWrite }) {
  const now = useNow();
  const [open, setOpen] = useState<'add' | string | null>(null);
  const menu = useRowMenu<LongItem>((a, b) => a.id === b.id);
  const { next } = keeping;
  const run = (item: LongItem, act: StepAction) => {
    const step = item.id;
    const place = next.findIndex((i) => i.id === step) + 1;
    if (act === 'edit') setOpen(step);
    else if (act === 'first') write.run({ to: 'step', step, body: { act: 'move', place: 1 } });
    else if (act === 'later')
      write.run({ to: 'step', step, body: { act: 'move', place: place + 1 } });
    else write.run({ to: 'step', step, body: { act } });
  };
  return (
    <>
      <ul aria-label={WORDS.stepsOf} className={GROUP}>
        {next.map((item) =>
          open === item.id ? (
            <li key={item.id} className={ITEM}>
              <StepForm
                label={WORDS.step}
                action={LONG_MEMORY.save}
                text={item.text}
                busy={write.busy}
                onCancel={() => setOpen(null)}
                onSave={(text) =>
                  write.run({ to: 'step', step: item.id, body: { act: 'edit', text } }, () =>
                    setOpen(null),
                  )
                }
              />
            </li>
          ) : (
            <li
              key={item.id}
              data-long-step={item.ref}
              className="flex min-w-0 items-start gap-2 px-3 py-2.5"
              {...menu.triggers(item)}
            >
              <div className="grid min-w-0 flex-1 gap-1">
                <p className="break-words text-sm">{item.text}</p>
                <p className={cn('text-xs', item.held === 'owner' ? 'text-waiting-ink' : QUIET)}>
                  {stepFacts(item, now)}
                </p>
              </div>
              <MoreButton
                name={item.ref}
                expanded={menu.isOpenFor(item)}
                onOpen={(button) => menu.openAt(item, button, 'button')}
                className="shrink-0 pointer-coarse:size-11"
              />
            </li>
          ),
        )}
        {next.length === 0 && (
          <li className={cn(ITEM, 'text-muted-foreground text-sm')}>{WORDS.empty}</li>
        )}
        <li className={cn(ITEM, open !== 'add' && 'py-1.5')}>
          {open === 'add' ? (
            <StepForm
              label={WORDS.step}
              action={WORDS.adding}
              busy={write.busy}
              onCancel={() => setOpen(null)}
              onSave={(text) => write.run({ to: 'next', body: { text } }, () => setOpen(null))}
            />
          ) : (
            <div>
              <Button
                size="sm"
                variant="ghost"
                className={cn('-ml-2 px-2 text-muted-foreground', TOUCH)}
                onClick={() => setOpen('add')}
              >
                {WORDS.add}
              </Button>
            </div>
          )}
        </li>
      </ul>
      <RowMenu menu={menu} label={(item) => ROW_MENU.menuFor(item.ref)}>
        {(item) => (
          <MenuEntries<StepAction>
            entries={stepMenu(next.findIndex((i) => i.id === item.id) + 1, next.length)}
            run={(act) => run(item, act)}
          />
        )}
      </RowMenu>
    </>
  );
}

function Closed({ item }: { item: LongItem }) {
  const now = useNow();
  return (
    <li data-long-closed={item.ref} className={cn(ITEM, 'text-muted-foreground')}>
      <p className="break-words text-sm">{item.text}</p>
      <p className={NOTE}>{stepFacts(item, now)}</p>
    </li>
  );
}

function StepForm({
  label,
  action,
  text = '',
  busy,
  onSave,
  onCancel,
}: {
  label: string;
  action: string;
  text?: string;
  busy: boolean;
  onSave: (text: string) => void;
  onCancel: () => void;
}) {
  const [typed, setTyped] = useState(text);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (typed.trim() && !busy) onSave(typed.trim());
  };
  return (
    <form className="grid gap-2" onSubmit={submit}>
      <Input
        autoFocus
        aria-label={label}
        autoComplete="off"
        maxLength={STEP_MAX}
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onCancel();
        }}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" disabled={busy || !typed.trim()} className={TOUCH}>
          {action}
        </Button>
        <Button type="button" size="sm" variant="ghost" className={TOUCH} onClick={onCancel}>
          {LONG_MEMORY.cancel}
        </Button>
      </div>
    </form>
  );
}

// ------------------------------------------------------------------ what it may do alone

function Tick({
  label,
  about,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  about?: ReactNode;
  checked: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex min-h-(--group-row-h) min-w-0 items-center gap-3 px-3 py-1.5">
      <div className="grid min-w-0 flex-1 gap-0.5">
        <Label htmlFor={id} className="font-normal text-sm">
          {label}
        </Label>
        {about && (
          <p id={`${id}-about`} className={NOTE}>
            {about}
          </p>
        )}
      </div>
      <Switch
        id={id}
        checked={checked}
        disabled={disabled}
        aria-describedby={about ? `${id}-about` : undefined}
        onCheckedChange={onChange}
      />
    </div>
  );
}

function Unwatched({ write, on = false }: { write: LongBlockWrite; on?: boolean }) {
  return (
    <Tick
      label={WORDS.unwatched}
      about={WORDS.unwatchedAbout}
      checked={on}
      disabled={write.busy || isPairedDevice()}
      onChange={(unwatched) => write.run({ to: 'bounds', body: { unwatched } })}
    />
  );
}

function Alone({ keeping, write }: { keeping: LongKeeping; write: LongBlockWrite }) {
  const { bounds, today } = keeping;
  const away = isPairedDevice();
  const tick = (what: LongMay, on: boolean) =>
    write.run({
      to: 'bounds',
      body: { may: on ? [...bounds.may, what] : bounds.may.filter((m) => m !== what) },
    });
  return (
    <details className="group/alone min-w-0" data-long-alone="">
      <summary
        className={cn(
          GROUP_HEADING,
          'cursor-pointer list-none rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11',
        )}
      >
        <ChevronRight aria-hidden="true" className="size-3.5 group-open/alone:rotate-90" />
        {WORDS.alone}
      </summary>
      <div className={GROUP}>
        {LONG_MAY.map((what) => (
          <Tick
            key={what}
            label={MAY_WORDS[what]}
            checked={bounds.may.includes(what)}
            disabled={write.busy || away}
            onChange={(on) => tick(what, on)}
          />
        ))}
        {bounds.unwatched && <Unwatched write={write} on />}
        <Field
          label={WORDS.deploy}
          about={WORDS.deployAbout}
          value={bounds.deploy.join('\n')}
          lines
          disabled={write.busy || away}
          onSave={(text) =>
            write.run({
              to: 'bounds',
              body: { deploy: text.split('\n').filter((line) => line.trim()) },
            })
          }
        />
        <Field
          label={WORDS.budget}
          about={WORDS.budgetAbout(`$${today.dayUsd}`)}
          value={bounds.dayUsd === null ? '' : String(bounds.dayUsd)}
          disabled={write.busy || away}
          onSave={(text) => {
            const dayUsd = text.trim() === '' ? null : Number(text);
            if (dayUsd === null || Number.isFinite(dayUsd))
              write.run({ to: 'bounds', body: { dayUsd } });
          }}
        />
      </div>
      <p className={cn(GROUP_NOTE, 'pt-2')}>
        {WORDS.aloneAbout}
        {away && ` ${WORDS.atComputer}`}
      </p>
    </details>
  );
}

/** A value written in place: saved on leaving it, or with Enter where it is one line. */
function Field({
  label,
  about,
  value,
  lines = false,
  disabled,
  onSave,
}: {
  label: string;
  about: string;
  value: string;
  lines?: boolean;
  disabled: boolean;
  onSave: (text: string) => void;
}) {
  const id = useId();
  const [typed, setTyped] = useState<string | null>(null);
  const save = () => {
    if (typed !== null && typed.trim() !== value) onSave(typed);
    setTyped(null);
  };
  const shared = {
    id,
    disabled,
    value: typed ?? value,
    'aria-describedby': `${id}-about`,
    onBlur: save,
  };
  return (
    <div className={ITEM}>
      <Label htmlFor={id} className="font-normal text-sm">
        {label}
      </Label>
      {lines ? (
        <Textarea {...shared} rows={2} onChange={(event) => setTyped(event.target.value)} />
      ) : (
        <Input
          {...shared}
          inputMode="decimal"
          autoComplete="off"
          className="max-w-32"
          onChange={(event) => setTyped(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') save();
          }}
        />
      )}
      <p id={`${id}-about`} className={NOTE}>
        {about}
      </p>
    </div>
  );
}
