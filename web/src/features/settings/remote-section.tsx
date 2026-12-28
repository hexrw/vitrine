// Settings: Remote access (docs/remote.md). On the Mac: the switch with its state, address and the
// way in's line (or its refusal and what to do), the certificate logs' warning before the first
// On, Pair a device with its code and countdown, and the paired devices with Revoke and what each
// changed. On a paired device: This device, and Forget this device. Remote access, pairing and the
// devices change only on the Mac (the server refuses a device; this page does not offer it).
import type { RemoteDevice, RemotePairCodeResponse, RemoteStatusResponse } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { lazy, type ReactNode, Suspense, useEffect, useId, useState } from 'react';
import { toast } from 'sonner';
import {
  remoteCodeQuery,
  remoteDevicesQuery,
  remoteQuery,
  useForgetDevice,
  usePairCode,
  useRemoteSwitch,
  useRevokeDevice,
} from '@/api/remote';
import { keepAwakeQuery } from '@/api/settings';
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
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { toastFailure } from '@/features/errors/toast-failure';
import { isPairedDevice, pairedDevice } from '@/features/remote/caller';
import { loadRemoteAddress } from '@/lazy';
import { whenLabel } from '@/lib/format-when';
import { REMOTE } from '@/lib/glossary-remote';
import { codeParts } from '@/lib/inline-code';
import { KEEP_MAC_AWAKE_LABEL, remoteMacSleeps } from '@/lib/keep-awake';
import {
  codeTries,
  countdown,
  deviceLine,
  needsWarning,
  openedLine,
  setupSteps,
  shownCode,
  statusEvery,
  switchLine,
  wayLine,
} from '@/lib/remote';
import { matchesText } from '@/lib/settings-page';
import { cn } from '@/lib/utils';
import { Group, Row } from './settings-group';

const RemoteAddress = lazy(loadRemoteAddress);

/** `query`: the Settings page's search; the rows it finds are marked. */
export function RemoteSection({ anchor, query = '' }: { anchor?: string; query?: string }) {
  if (isPairedDevice()) return <ThisDevice anchor={anchor} query={query} />;
  return <OnTheMac anchor={anchor} query={query} />;
}

function OnTheMac({ anchor, query }: { anchor?: string; query: string }) {
  const found = (...words: string[]) => query !== '' && matchesText(words.join(' '), query);
  const status = useQuery({
    ...remoteQuery,
    refetchInterval: (query) => statusEvery(query.state.data),
  }).data;
  return (
    <Group title={REMOTE.title} description={REMOTE.about} anchor={anchor}>
      {!status ? (
        <div className="p-5">
          <Skeleton className="h-5 w-48" />
        </div>
      ) : (
        <>
          <SwitchRow status={status} match={found(REMOTE.switch)} query={query} />
          <SetupSteps steps={setupSteps(status)} />
          <MacSleepsLine on={status.on} />
          {status.on && status.address && (
            <Suspense
              fallback={
                <Row title={REMOTE.address} description={status.login ?? ''}>
                  <code className="select-all font-mono text-sm" data-remote-address>
                    {status.address}
                  </code>
                </Row>
              }
            >
              <RemoteAddress address={status.address} login={status.login ?? ''} />
            </Suspense>
          )}
          <PairRow on={status.on} match={found(REMOTE.pair, REMOTE.pairHint)} query={query} />
          <Devices match={found(REMOTE.devices, REMOTE.devicesHint)} query={query} />
          <Row
            title={REMOTE.offByHand}
            description={REMOTE.offByHandHint}
            match={found(REMOTE.offByHand)}
            query={query}
          >
            <code className="select-all font-mono text-sm">{status.offByHand}</code>
          </Row>
        </>
      )}
    </Group>
  );
}

/**
 * Remote access on while nothing keeps this Mac awake: one quiet line, linking to Keep this Mac
 * awake in the Sessions group (docs/remote.md, "While the Mac sleeps").
 */
function MacSleepsLine({ on }: { on: boolean }) {
  const state = useQuery(keepAwakeQuery).data?.keepAwake;
  if (!remoteMacSleeps(on, state)) return null;
  return (
    <p className="px-5 py-3 text-muted-foreground text-sm" data-mac-sleeps>
      {REMOTE.macWillSleep}{' '}
      <Button asChild variant="link" size="sm" className="h-auto p-0 text-link text-sm">
        <Link to="/settings" search={{ q: KEEP_MAC_AWAKE_LABEL }}>
          {KEEP_MAC_AWAKE_LABEL}
        </Link>
      </Button>
    </p>
  );
}

/** While Tailscale is not here: every step from nothing to a phone, and the guide's page. */
function SetupSteps({ steps }: { steps: readonly string[] }) {
  if (steps.length === 0) return null;
  return (
    <div className="grid gap-2 px-5 py-4 text-sm" data-remote-setup>
      <ol className="grid list-decimal gap-1.5 pl-5" aria-label={REMOTE.setupLabel}>
        {steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <Button
        asChild
        variant="link"
        size="sm"
        className="h-auto justify-self-start p-0 text-link text-sm phone:min-h-11"
      >
        <Link to="/guide" search={{ page: 'remote/turn-on-remote-access' }}>
          {REMOTE.setupGuide}
        </Link>
      </Button>
    </div>
  );
}

function SwitchRow({
  status,
  match,
  query,
}: {
  status: RemoteStatusResponse;
  match: boolean;
  query: string;
}) {
  const id = useId();
  const turn = useRemoteSwitch();
  const [warn, setWarn] = useState(false);
  const run = (on: boolean, acknowledged = false) =>
    turn.mutate(
      { on, acknowledged },
      {
        onSuccess: (next) => {
          if (next.on === on) {
            toast.success(on ? REMOTE.turnedOn : REMOTE.turnedOff, { id: 'remote-switch' });
          } else if (on && next.refusal && next.refusal.code !== 'certificates') {
            toast.error(REMOTE.couldNotTurnOn, {
              id: 'remote-switch',
              description: next.refusal.words,
            });
          }
        },
        onError: (error) => toastFailure(REMOTE.couldNotTurnOn, error, { id: 'remote-switch' }),
      },
    );
  const way = wayLine(status);
  const problem = !status.on && status.refusal && status.refusal.code !== 'certificates';
  return (
    <>
      <Row
        title={REMOTE.switch}
        htmlFor={id}
        match={match}
        query={query}
        description={
          <>
            {turn.isPending
              ? turn.variables?.on
                ? REMOTE.turningOn
                : REMOTE.turningOff
              : switchLine(status)}
            {way && (
              <span
                className={problem ? 'block font-medium text-waiting-ink' : 'block'}
                data-remote-way={problem ? status.refusal?.code : 'ready'}
              >
                <Words text={way} />
              </span>
            )}
            {status.offReason && !status.on && (
              <span className="block" data-remote-off-reason>
                {REMOTE.wentOff}: <Words text={status.offReason} />
              </span>
            )}
          </>
        }
      >
        <Switch
          id={id}
          checked={status.on}
          disabled={turn.isPending || (!status.on && !status.ready)}
          onCheckedChange={(on) => {
            if (on && needsWarning(status)) setWarn(true);
            else run(on);
          }}
        />
      </Row>
      <AlertDialog open={warn} onOpenChange={setWarn}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{REMOTE.certificatesTitle}</AlertDialogTitle>
            <AlertDialogDescription>{REMOTE.certificatesBody}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{REMOTE.cancel}</AlertDialogCancel>
            <AlertDialogAction onClick={() => run(true, true)}>
              {REMOTE.certificatesConfirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** Ticks once a second while a code is shown. */
export function useNow(running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);
  return now;
}

function PairRow({ on, match, query }: { on: boolean; match: boolean; query: string }) {
  const pair = usePairCode();
  const [code, setCode] = useState<RemotePairCodeResponse | null>(null);
  // The server's clock against this one's: the countdown is the server's 5 minutes.
  const [skew, setSkew] = useState(0);
  const now = useNow(code !== null);
  const left = code ? countdown(code.expiresAt, now + skew) : null;
  const state = useQuery({ ...remoteCodeQuery, enabled: code !== null && left !== null }).data;
  const tries = code ? codeTries(state?.code, code) : null;
  useEffect(() => {
    if (!on) setCode(null);
  }, [on]);
  const issue = () =>
    pair.mutate(undefined, {
      onSuccess: (next) => {
        setSkew(next.now - Date.now());
        setCode(next);
      },
      onError: (error) => toastFailure(REMOTE.pair, error),
    });
  return (
    <Row
      title={REMOTE.pair}
      description={on ? REMOTE.pairHint : REMOTE.pairNeedsOn}
      match={match}
      query={query}
    >
      {code && left ? (
        <div className="flex items-center gap-3" data-pair-code>
          <code className="font-mono text-lg tracking-widest">{shownCode(code.code)}</code>
          <span className="text-muted-foreground text-sm tabular-nums">{REMOTE.left(left)}</span>
          {tries && (
            <span className="text-sm text-waiting-ink" data-pair-tries>
              {tries}
            </span>
          )}
        </div>
      ) : (
        <div className="flex items-center gap-3">
          {code && <span className="text-muted-foreground text-sm">{REMOTE.codeOver}</span>}
          <Button size="sm" disabled={!on || pair.isPending} onClick={issue}>
            {code ? REMOTE.newCode : REMOTE.pair}
          </Button>
        </div>
      )}
    </Row>
  );
}

function Devices({ match, query }: { match: boolean; query: string }) {
  const list = useQuery(remoteDevicesQuery).data;
  const now = list?.now ?? Date.now();
  const when = (ms: number) => whenLabel(ms, now);
  return (
    <Row title={REMOTE.devices} description={REMOTE.devicesHint} match={match} query={query} wide>
      {!list ? (
        <Skeleton className="h-5 w-48" />
      ) : list.devices.length === 0 ? (
        <p className="text-muted-foreground text-sm">{REMOTE.noDevices}</p>
      ) : (
        <ul className="card divide-y overflow-hidden" data-remote-devices>
          {list.devices.map((device) => (
            <DeviceItem key={device.id} device={device} now={now} when={when} />
          ))}
        </ul>
      )}
    </Row>
  );
}

function DeviceItem({
  device,
  now,
  when,
}: {
  device: RemoteDevice;
  now: number;
  when: (ms: number) => string;
}) {
  const revoke = useRevokeDevice();
  const last = openedLine(device, when);
  return (
    <li className="px-4 py-3" data-device={device.id}>
      {/* On a phone each part has 44 px of its own: Revoke's area ends above the records' rows. */}
      <div className="flex flex-wrap items-center justify-between gap-2 phone:pb-1.5">
        <div className="min-w-0">
          <p className="font-medium text-sm">{device.name}</p>
          <p className="text-muted-foreground text-sm">{deviceLine(device, now, when)}</p>
          {last && (
            <p className="truncate text-muted-foreground text-sm" data-device-opened>
              {last}
            </p>
          )}
        </div>
        {device.revokedAt === null && (
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="outline" size="sm" disabled={revoke.isPending}>
                {REMOTE.revoke}
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{REMOTE.revokeTitle(device.name)}</AlertDialogTitle>
                <AlertDialogDescription>{REMOTE.revokeBody}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{REMOTE.cancel}</AlertDialogCancel>
                <AlertDialogAction
                  onClick={() =>
                    revoke.mutate(device.id, {
                      onSuccess: () => toast.success(REMOTE.revokedDone(device.name)),
                      onError: (error) => toastFailure(REMOTE.revoke, error),
                    })
                  }
                >
                  {REMOTE.revoke}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
      </div>
      <Records title={REMOTE.opened} none={REMOTE.noOpened}>
        {(device.opened ?? []).map((o) => (
          <li key={`${o.at}-${o.view}-${o.sessionId}`}>
            {when(o.at)} {o.title} ({REMOTE.openedView[o.view]})
          </li>
        ))}
      </Records>
      <Records title={REMOTE.records} none={REMOTE.noRecords} mono>
        {device.actions.map((a) => (
          <li key={`${a.at}-${a.method}-${a.path}`}>
            {when(a.at)} {a.method} {a.path} {a.status ?? ''}
          </li>
        ))}
      </Records>
    </li>
  );
}

/** One of a device's records, folded under its name. */
export function Records({
  title,
  none,
  mono = false,
  children,
}: {
  title: string;
  none: string;
  mono?: boolean;
  children: ReactNode[];
}) {
  return (
    <Collapsible>
      <CollapsibleTrigger asChild>
        <Button
          variant="link"
          size="sm"
          data-device-records=""
          className="h-auto p-0 text-link text-sm phone:min-h-11 phone:w-full phone:justify-start"
        >
          {title}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        {children.length === 0 ? (
          <p className="text-muted-foreground text-sm">{none}</p>
        ) : (
          <ul className={cn('mt-1 grid gap-0.5 text-xs', mono && 'font-mono')}>{children}</ul>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}

function ThisDevice({ anchor, query }: { anchor?: string; query: string }) {
  const device = pairedDevice();
  const forget = useForgetDevice();
  return (
    <Group title={REMOTE.thisDevice} description={REMOTE.thisDeviceHint} anchor={anchor}>
      <Row
        title={device?.name ?? REMOTE.thisDevice}
        description={device ? REMOTE.pairedOn(whenLabel(device.pairedAt, Date.now())) : ''}
        // The section's one row: a search that finds the section found it.
        match={query !== ''}
      >
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="outline" size="sm" disabled={forget.isPending}>
              {REMOTE.forget}
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{REMOTE.forgetTitle}</AlertDialogTitle>
              <AlertDialogDescription>{REMOTE.forgetBody}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{REMOTE.cancel}</AlertDialogCancel>
              <AlertDialogAction
                onClick={() =>
                  forget.mutate(undefined, {
                    onSuccess: () => window.location.replace('/'),
                    onError: (error) => toastFailure(REMOTE.forget, error),
                  })
                }
              >
                {REMOTE.forget}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </Row>
    </Group>
  );
}

/** The server's words, a backticked command in them drawn as code (lib/inline-code.ts). */
function Words({ text }: { text: string }) {
  return codeParts(text).map((part, i) =>
    part.code ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one fixed text, in order
      <code key={i} className="font-mono text-[0.95em]" data-remote-code="">
        {part.text}
      </code>
    ) : (
      // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one fixed text, in order
      <span key={i}>{part.text}</span>
    ),
  );
}
