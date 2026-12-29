// Settings: Computers (docs/computers.md). On the Mac: what the others see of it, Let another
// computer in with its code and countdown, Link a computer by the other one's address and code, and
// the linked ones, each with its state, what it may do here, its sessions, what crossed the link and
// End the link. On a paired device the linked ones alone: trust is given on the Mac, and a link may be ended
// from anywhere, as when the laptop is gone.
import type {
  ComputerCodeResponse,
  ComputerLevel,
  ComputersResponse,
  LinkedComputer,
  LinkedComputerState,
  MachineKind,
} from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  computersCodeQuery,
  computersQuery,
  useComputerCode,
  useComputerLevel,
  useEndLink,
  useLinkComputer,
} from '@/api/computers';
import { machineQuery } from '@/api/settings';
import { CopyButton } from '@/components/copy-button';
import { type Shape, StateShape } from '@/components/state-shape';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { ComputerSessions } from '@/features/computers/computer-sessions';
import { toastFailure } from '@/features/errors/toast-failure';
import { errorView } from '@/features/errors/view';
import { isPairedDevice } from '@/features/remote/caller';
import { useReturnFocus } from '@/hooks/use-return-focus';
import {
  codeNow,
  computerLabel,
  endBody,
  LEVELS,
  levelLine,
  linkedLine,
  mayLine,
  raiseLine,
  recordLine,
  refusalWords,
  stateLine,
  stateWord,
} from '@/lib/computers';
import { whenLabel } from '@/lib/format-when';
import { COMPUTERS, COMPUTERS_ROWS } from '@/lib/glossary-computers';
import { REMOTE } from '@/lib/glossary-remote';
import { codeTries, shownCode, typedCode } from '@/lib/remote';
import { matchesText } from '@/lib/settings-page';
import { Segmented } from './controls';
import { Records, useNow } from './remote-section';
import { Group, Row } from './settings-group';

/** `query`: the Settings page's search; the rows it finds are marked. */
export function ComputersSection({ anchor, query = '' }: { anchor?: string; query?: string }) {
  const found = (words: string) => query !== '' && matchesText(words, query);
  const device = isPairedDevice();
  const { data: list, isError } = useQuery(computersQuery);
  // Settings asks it for This computer already; it is the Mac's own page's.
  const machine = useQuery({ ...machineQuery, enabled: !device }).data?.machine;
  return (
    <Group
      title={COMPUTERS.title}
      description={device ? COMPUTERS.aboutDevice : COMPUTERS.about}
      anchor={anchor}
    >
      {!list ? (
        <div className="p-5">
          {isError ? (
            <p className="text-muted-foreground text-sm">{COMPUTERS.notRead}</p>
          ) : (
            <Skeleton className="h-5 w-48" />
          )}
        </div>
      ) : (
        <>
          {!device && (
            <>
              <SelfRow
                self={list.self}
                kind={machine?.kind ?? null}
                match={found(COMPUTERS_ROWS.self)}
                query={query}
              />
              <LetInRow list={list} match={found(COMPUTERS_ROWS.letIn)} query={query} />
              <LinkRow match={found(COMPUTERS_ROWS.link)} query={query} />
            </>
          )}
          <LinkedRow
            list={list}
            // On a device the section's one row: a search that finds the section found it.
            match={device ? query !== '' : found(COMPUTERS_ROWS.linked)}
            query={query}
          />
        </>
      )}
    </Group>
  );
}

function SelfRow({
  self,
  kind,
  match,
  query,
}: {
  self: ComputersResponse['self'];
  kind: MachineKind | null;
  match: boolean;
  query: string;
}) {
  return (
    <Row
      title={COMPUTERS.self}
      description={
        <>
          {COMPUTERS.seenAs(self.name, kind)}
          {self.url === null && <span className="block">{COMPUTERS.notReached}</span>}
        </>
      }
      match={match}
      query={query}
    >
      {self.url === null ? (
        <Button asChild variant="outline" size="sm">
          <Link to="/settings" search={{ q: REMOTE.title }}>
            {COMPUTERS.openRemote}
          </Link>
        </Button>
      ) : (
        <code className="select-all break-all font-mono text-sm" data-computer-address>
          {self.url}
        </code>
      )}
    </Row>
  );
}

function LetInRow({
  list,
  match,
  query,
}: {
  list: ComputersResponse;
  match: boolean;
  query: string;
}) {
  const make = useComputerCode();
  const [shown, setShown] = useState<ComputerCodeResponse | null>(null);
  // The server's clock against this one's: the countdown is the server's 5 minutes.
  const [skew, setSkew] = useState(0);
  const now = useNow(shown !== null);
  const reachable = list.self.url !== null;
  const code = shown ? codeNow(shown, list, now + skew) : null;
  // Its wrong tries come by no event; the same list, so what it brings is `list` above.
  useQuery({ ...computersCodeQuery, enabled: code?.is === 'live' });
  useEffect(() => {
    if (!reachable) setShown(null);
  }, [reachable]);
  const issue = () =>
    make.mutate(undefined, {
      onSuccess: (next) => {
        setSkew(next.now - Date.now());
        setShown(next);
      },
      onError: (error) => {
        const said = refusalWords(error);
        if (said) toast.error(COMPUTERS.letIn, { description: said });
        else toastFailure(COMPUTERS.letIn, error);
      },
    });
  const live = shown !== null && code?.is === 'live';
  const tries = shown ? codeTries(list.code, shown) : null;
  return (
    <Row
      title={COMPUTERS.letIn}
      description={reachable ? COMPUTERS.letInHint : COMPUTERS.letInNeedsOn}
      match={match}
      query={query}
      wide={live}
    >
      {live ? (
        <div className="grid gap-2 text-sm" data-computer-code>
          <p>{COMPUTERS.typeCode}</p>
          <div className="flex flex-wrap items-center gap-3">
            <code className="font-mono text-lg tracking-widest">{shownCode(shown.code)}</code>
            <span className="text-muted-foreground tabular-nums">{COMPUTERS.left(code.left)}</span>
            {tries && (
              <span className="text-waiting-ink" data-computer-tries>
                {tries}
              </span>
            )}
          </div>
          {shown.url && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>{COMPUTERS.typeAddress}</span>
              <code className="select-all break-all font-mono">{shown.url}</code>
              <CopyButton text={shown.url} what={REMOTE.copiedWhat} />
            </div>
          )}
          <p className="text-muted-foreground">{COMPUTERS.mayLook}</p>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <span role="status" className="text-muted-foreground text-sm">
            {code?.is === 'used' && COMPUTERS.codeUsed(code.by)}
            {code?.is === 'over' && COMPUTERS.codeOver}
          </span>
          <Button size="sm" disabled={!reachable || make.isPending} onClick={issue}>
            {shown ? COMPUTERS.newCode : COMPUTERS.makeCode}
          </Button>
        </div>
      )}
    </Row>
  );
}

function LinkRow({ match, query }: { match: boolean; query: string }) {
  const ids = { address: useId(), code: useId(), problem: useId() };
  const link = useLinkComputer();
  const [address, setAddress] = useState('');
  const [code, setCode] = useState('');
  const ready = address.trim() !== '' && code.replace('-', '').length === 8;
  const problem = link.error
    ? (refusalWords(link.error) ??
      errorView(link.error, { surface: 'action', name: COMPUTERS.linkFailed }).hint)
    : null;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready || link.isPending) return;
    link.mutate(
      { url: address.trim(), code },
      {
        onSuccess: (answer) => {
          setAddress('');
          setCode('');
          const made = answer.computers.find((c) => c.id === answer.id);
          toast.success(COMPUTERS.linked(made?.name ?? address.trim()), {
            description: linkedLine(answer),
          });
        },
      },
    );
  };
  return (
    <Row
      title={COMPUTERS.link}
      description={
        <>
          {COMPUTERS.linkHint}
          <span className="block">{COMPUTERS.linkTagged}</span>
        </>
      }
      match={match}
      query={query}
      wide
    >
      <form className="grid gap-3" aria-label={COMPUTERS.link} onSubmit={submit}>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid min-w-0 gap-1.5">
            <Label htmlFor={ids.address}>{COMPUTERS.address}</Label>
            <Input
              id={ids.address}
              value={address}
              onChange={(e) => {
                setAddress(e.target.value);
                if (link.error) link.reset();
              }}
              placeholder={COMPUTERS.addressPlaceholder}
              inputMode="url"
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              aria-describedby={problem ? ids.problem : undefined}
            />
          </div>
          <div className="grid min-w-0 gap-1.5">
            <Label htmlFor={ids.code}>{COMPUTERS.code}</Label>
            <Input
              id={ids.code}
              value={code}
              onChange={(e) => {
                setCode(typedCode(e.target.value));
                if (link.error) link.reset();
              }}
              placeholder={COMPUTERS.codePlaceholder}
              autoComplete="off"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              aria-describedby={problem ? ids.problem : undefined}
              className="font-mono tracking-widest"
            />
          </div>
        </div>
        {problem && (
          <p
            id={ids.problem}
            role="alert"
            className="text-destructive text-sm"
            data-computer-problem
          >
            {problem}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" size="sm" disabled={!ready || link.isPending}>
            {link.isPending ? COMPUTERS.linking : COMPUTERS.linkButton}
          </Button>
          <span role="status" className="text-muted-foreground text-sm">
            {link.isPending && COMPUTERS.linkingHint}
          </span>
        </div>
      </form>
    </Row>
  );
}

function LinkedRow({
  list,
  match,
  query,
}: {
  list: ComputersResponse;
  match: boolean;
  query: string;
}) {
  // Here and not in the item, which goes with its link: the toast and the focus outlive it.
  const end = useEndLink();
  const place = useRef<HTMLDivElement>(null);
  const when = (ms: number) => whenLabel(ms, list.now);
  const endLink = (computer: LinkedComputer, name: string) =>
    end.mutate(computer.id, {
      onSuccess: ({ told }) => {
        place.current?.focus();
        if (told) toast.success(COMPUTERS.ended(name));
        else {
          toast.warning(COMPUTERS.ended(name), {
            description: COMPUTERS.notTold,
            duration: 10_000,
          });
        }
      },
      onError: (error) => toastFailure(COMPUTERS.end, error),
    });
  return (
    <Row
      title={COMPUTERS.linkedOnes}
      description={COMPUTERS.linkedOnesHint}
      match={match}
      query={query}
      wide
    >
      <div ref={place} tabIndex={-1} className="outline-none">
        {list.computers.length === 0 ? (
          <p className="text-muted-foreground text-sm">{COMPUTERS.none}</p>
        ) : (
          <ul className="divide-y border-y" data-linked-computers>
            {list.computers.map((computer) => (
              <ComputerItem
                key={computer.id}
                computer={computer}
                list={list}
                name={computerLabel(computer, list)}
                when={when}
                ending={end.isPending}
                onEnd={endLink}
              />
            ))}
          </ul>
        )}
      </div>
    </Row>
  );
}

/** Its state as a mark; the word stands beside it. */
const STATE: Record<LinkedComputerState, Shape> = {
  live: 'working',
  connecting: 'idle',
  away: 'asleep',
  refused: 'failed',
  inward: 'elsewhere',
};

function ComputerItem({
  computer,
  list,
  name,
  when,
  ending,
  onEnd,
}: {
  computer: LinkedComputer;
  list: ComputersResponse;
  name: string;
  when: (ms: number) => string;
  ending: boolean;
  onEnd: (computer: LinkedComputer, name: string) => void;
}) {
  // Set on this computer alone, for one that is let in here.
  const sets = !isPairedDevice() && computer.callsHere;
  return (
    <li
      className="grid grid-cols-[var(--gutter-w)_minmax(0,1fr)] gap-x-1 py-3 pr-1"
      data-computer={computer.id}
      data-computer-state={computer.state}
    >
      <span className="grid h-5 place-items-center">
        <StateShape shape={STATE[computer.state]} label={stateWord(computer)} />
      </span>
      <div className="grid min-w-0 gap-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-[1_1_18rem]">
            <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
              <span className="min-w-0 break-words font-semibold">{name}</span>
              <span className="text-muted-foreground text-xs">{stateWord(computer)}</span>
            </p>
            <p className="text-muted-foreground text-xs">
              {COMPUTERS.linkedOn(computer.kind, when(computer.pairedAt))}
            </p>
            <p className="text-muted-foreground text-xs" data-computer-line>
              {stateLine(computer, when)}
            </p>
            {!sets && <p className="text-muted-foreground text-xs">{mayLine(computer, when)}</p>}
          </div>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="outline" size="sm" disabled={ending}>
                {COMPUTERS.end}
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{COMPUTERS.endTitle(name)}</AlertDialogTitle>
                <AlertDialogDescription>{endBody(computer)}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{COMPUTERS.cancel}</AlertDialogCancel>
                <AlertDialogAction onClick={() => onEnd(computer, name)}>
                  {COMPUTERS.end}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
        {sets && <LevelRow computer={computer} name={name} when={when} />}
        <ComputerSessions computer={computer} list={list} when={when} />
        {/* The record is told on the Mac alone. */}
        {!isPairedDevice() && (
          <Records title={COMPUTERS.records} none={COMPUTERS.noRecords} mono>
            {computer.actions.map((action) => (
              <li key={`${action.at}-${action.direction}-${action.method}-${action.path}`}>
                {recordLine(action, when)}
              </li>
            ))}
          </Records>
        )}
      </div>
    </li>
  );
}

const LEVEL_CHOICES = LEVELS.map((value) => ({ value, label: COMPUTERS.levels[value].name }));

/** What it may do here: one of three, each more than the one before; more is asked about first. */
function LevelRow({
  computer,
  name,
  when,
}: {
  computer: LinkedComputer;
  name: string;
  when: (ms: number) => string;
}) {
  const change = useComputerLevel();
  const [asked, setAsked] = useState<ComputerLevel | null>(null);
  const set = (level: ComputerLevel) =>
    change.mutate(
      { id: computer.id, level },
      {
        onError: (error) => {
          const said = refusalWords(error);
          if (said) toast.error(COMPUTERS.levelFailed, { description: said });
          else toastFailure(COMPUTERS.level, error);
        },
      },
    );
  return (
    <div
      className="flex min-h-11 flex-wrap items-center justify-between gap-x-8 gap-y-2 py-1"
      data-computer-level={computer.level}
    >
      <div className="min-w-0 flex-[1_1_18rem]">
        <p className="text-sm leading-5">{COMPUTERS.level}</p>
        <p className="text-muted-foreground text-xs" role="status">
          {levelLine(computer.level)}
        </p>
        {computer.keyUntil !== null && (
          <p className="text-muted-foreground text-xs">
            {COMPUTERS.letInUntil(when(computer.keyUntil))}
          </p>
        )}
      </div>
      <Segmented
        label={`${COMPUTERS.level}: ${name}`}
        value={computer.level}
        options={LEVEL_CHOICES}
        onChange={(level) => {
          if (change.isPending || level === computer.level) return;
          if (raiseLine(computer.level, level)) setAsked(level);
          else set(level);
        }}
      />
      {asked && (
        <RaiseDialog
          name={name}
          from={computer.level}
          to={asked}
          onClose={() => setAsked(null)}
          onRaise={() => set(asked)}
        />
      )}
    </div>
  );
}

/** Drawn while it asks. */
function RaiseDialog({
  name,
  from,
  to,
  onClose,
  onRaise,
}: {
  name: string;
  from: ComputerLevel;
  to: ComputerLevel;
  onClose: () => void;
  onRaise: () => void;
}) {
  const returnFocus = useReturnFocus();
  const level = COMPUTERS.levels[to].name;
  return (
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent onCloseAutoFocus={returnFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle>{COMPUTERS.raiseTitle(name, level)}</AlertDialogTitle>
          <AlertDialogDescription>{raiseLine(from, to)}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{COMPUTERS.cancel}</AlertDialogCancel>
          <AlertDialogAction onClick={onRaise}>{COMPUTERS.raise(level)}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
