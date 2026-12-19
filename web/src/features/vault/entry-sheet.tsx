// An entry's sheet (docs/vault.md, "The page"): its site and user name, its values hidden as dots
// with Reveal and Copy, its 2FA code with a countdown ring, which vault holds it with Move, Edit,
// Delete and its record. A revealed value and the current code live in EntryDetails' state only:
// a value hides itself again after 30 seconds and when the tab is hidden, and all of them go when
// the sheet closes, another entry opens or the vault locks (the component unmounts). A mailbox's
// sheet (docs/mail.md, "The owner's side") shows its address, server and user name, that sessions
// never get its password, Test, and its record of mail reads instead of the values.
import type { VaultCodeResponse, VaultEntrySummary, VaultMailboxTestResponse } from '@shared/types';
import { useQueryClient } from '@tanstack/react-query';
import { Copy, Eye, EyeOff, FolderInput, Mail, Pencil, PlugZap, Trash2 } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { closedVault, vaultCalls, vaultUsesQuery } from '@/api/vault';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Separator } from '@/components/ui/separator';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { toastFailure } from '@/features/errors/toast-failure';
import { ENTRY_ACTIONS, VAULT, type VaultEntryAction } from '@/lib/glossary-vault';
import { cn } from '@/lib/utils';
import {
  codeClock,
  codeText,
  type RevealKey,
  revealLeft,
  revealRequest,
  siteHref,
} from '@/lib/vault';
import { TestAnswer } from './mailbox-dialog';
import { UsesList } from './vault-uses';

export interface EntrySheetProps {
  /** The entry shown; null closes the sheet. */
  entry: VaultEntrySummary | null;
  /** What its vault is called. */
  vaultName: string;
  /** The vaults it could move to. */
  others: readonly { id: string; label: string }[];
  /** An action of its menu, the one the row and the palette run too. */
  act: (entry: VaultEntrySummary, action: VaultEntryAction, arg?: string) => void;
  /** The vault locked or went off under the sheet. */
  onClosed: () => void;
  onOpenChange: (open: boolean) => void;
}

export function EntrySheet(props: EntrySheetProps) {
  const { entry, onOpenChange } = props;
  return (
    <Sheet open={entry !== null} onOpenChange={onOpenChange}>
      <SheetContent className="w-full gap-0 overflow-y-auto sm:max-w-lg" data-vault-entry-sheet="">
        {entry && <EntryDetails key={entry.id} {...props} entry={entry} />}
      </SheetContent>
    </Sheet>
  );
}

const copyToClipboard = (text: string, what: string) =>
  navigator.clipboard.writeText(text).then(
    () => toast.success(VAULT.entry.copied(what)),
    (error: unknown) => toastFailure(VAULT.failed.copy, error),
  );

interface Revealed {
  value: string;
  at: number;
}

interface CodeShown extends VaultCodeResponse {
  at: number;
}

function EntryDetails({
  entry,
  vaultName,
  others,
  act,
  onClosed,
}: EntrySheetProps & { entry: VaultEntrySummary }) {
  const [revealed, setRevealed] = useState<Partial<Record<RevealKey, Revealed>>>({});
  const [code, setCode] = useState<CodeShown | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const asking = useRef(false);

  const fail = useCallback(
    (what: string, error: unknown) => {
      if (closedVault(error)) onClosed();
      else toastFailure(what, error);
    },
    [onClosed],
  );

  // `refresh`: asked again by itself as a step ends; the server does not count it as a use, so an
  // open sheet never keeps the vault from locking when idle.
  const fetchCode = useCallback(
    async (refresh = false) => {
      if (asking.current) return;
      asking.current = true;
      try {
        const answer = await vaultCalls.code(entry.id, refresh);
        setCode({ ...answer, at: Date.now() });
      } catch (error) {
        setCode(null);
        fail(VAULT.failed.code, error);
      } finally {
        asking.current = false;
      }
    },
    [entry.id, fail],
  );

  // The code shows as the sheet opens and is asked again as each step ends, while it is open.
  // (On whether it has a 2FA secret, not its summary object, which a list refresh replaces.)
  const hasTotp = entry.totp != null;
  useEffect(() => {
    if (hasTotp) void fetchCode();
  }, [hasTotp, fetchCode]);

  // A clock while something shows: the countdowns, and what hides itself again.
  const showing = code !== null || Object.keys(revealed).length > 0;
  useEffect(() => {
    if (!showing) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [showing]);

  useEffect(() => {
    const expired = (Object.keys(revealed) as RevealKey[]).filter((key) => {
      const shown = revealed[key];
      return shown !== undefined && revealLeft(shown.at, now) === 0;
    });
    if (expired.length > 0)
      setRevealed((prev) => {
        const next = { ...prev };
        for (const key of expired) delete next[key];
        return next;
      });
    if (code && codeClock(code, code.at, now).over) void fetchCode(true);
  }, [now, revealed, code, fetchCode]);

  // A hidden tab hides every revealed value at once: timers there may run late.
  useEffect(() => {
    const hide = () => {
      if (document.visibilityState === 'hidden') setRevealed({});
    };
    document.addEventListener('visibilitychange', hide);
    return () => document.removeEventListener('visibilitychange', hide);
  }, []);

  const reveal = async (key: RevealKey) => {
    try {
      const answer = await vaultCalls.reveal(entry.id, revealRequest(key));
      setRevealed((prev) => ({ ...prev, [key]: { value: answer.value, at: Date.now() } }));
      setNow(Date.now());
    } catch (error) {
      fail(VAULT.failed.reveal, error);
    }
  };
  const hide = (key: RevealKey) =>
    setRevealed((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  /** Copies a value: the one showing, else asked once and not kept. */
  const copyValue = async (key: RevealKey, what: string) => {
    const shown = revealed[key];
    if (shown) return copyToClipboard(shown.value, what);
    try {
      const answer = await vaultCalls.reveal(entry.id, revealRequest(key));
      await copyToClipboard(answer.value, what);
    } catch (error) {
      fail(VAULT.failed.reveal, error);
    }
  };

  const site = siteHref(entry.site);
  const clock = code ? codeClock(code, code.at, now) : null;
  const queryClient = useQueryClient();
  const mailbox = entry.kind === 'mailbox' ? (entry.mailbox ?? null) : null;
  const [testing, setTesting] = useState(false);
  const [tested, setTested] = useState<VaultMailboxTestResponse | null>(null);
  const test = async () => {
    if (testing) return;
    setTesting(true);
    setTested(null);
    try {
      setTested(await vaultCalls.testEntry(entry.id));
    } catch (error) {
      fail(VAULT.failed.test, error);
    } finally {
      setTesting(false);
      void queryClient.invalidateQueries({ queryKey: vaultUsesQuery(entry.id).queryKey });
    }
  };

  if (mailbox) {
    return (
      <>
        <SheetHeader>
          <SheetTitle data-vault-entry-name="" className="flex items-center gap-2">
            {entry.name}
            <Badge variant="secondary" data-vault-kind="mailbox">
              <Mail aria-hidden="true" />
              {VAULT.mailbox.kind}
            </Badge>
          </SheetTitle>
          <SheetDescription>
            {VAULT.entry.vault}: {vaultName}
          </SheetDescription>
        </SheetHeader>
        <dl className="grid gap-4 px-4 pb-4" data-vault-entry={entry.id}>
          <Row label={VAULT.mailbox.address}>
            <span className="min-w-0 flex-1 break-all">{mailbox.address}</span>
          </Row>
          <Row label={VAULT.mailbox.server}>
            <span className="min-w-0 flex-1 break-all font-mono text-sm" data-vault-server="">
              {mailbox.host}:{mailbox.port}
            </span>
          </Row>
          {entry.username && (
            <Row label={VAULT.entry.username}>
              <span className="min-w-0 flex-1 break-all">{entry.username}</span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => act(entry, 'copyUsername')}
                aria-label={ENTRY_ACTIONS.copyUsername}
              >
                <Copy aria-hidden="true" />
              </Button>
            </Row>
          )}
        </dl>
        <p className="px-4 pb-4 text-muted-foreground text-sm" data-vault-password-stays="">
          {VAULT.mailbox.staysHere}
        </p>
        <div className="grid gap-2 px-4 pb-4">
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={testing}
              onClick={() => void test()}
              data-vault-entry-test=""
            >
              <PlugZap aria-hidden="true" />
              {testing ? VAULT.mailbox.testing : ENTRY_ACTIONS.test}
            </Button>
            <EntryButtons entry={entry} others={others} act={act} />
          </div>
          {tested && <TestAnswer answer={tested} server={mailbox} />}
        </div>
        <Separator />
        <section className="grid gap-2 p-4" aria-label={VAULT.mailbox.uses}>
          <h3 className="font-medium text-sm">{VAULT.mailbox.uses}</h3>
          <UsesList entryId={entry.id} acts={['mail']} onClosed={onClosed} />
        </section>
      </>
    );
  }

  return (
    <>
      <SheetHeader>
        <SheetTitle data-vault-entry-name="">{entry.name}</SheetTitle>
        <SheetDescription>
          {VAULT.entry.vault}: {vaultName}
        </SheetDescription>
      </SheetHeader>
      <dl className="grid gap-4 px-4 pb-4" data-vault-entry={entry.id}>
        {entry.site && (
          <Row label={VAULT.entry.site}>
            {site ? (
              <a
                href={site}
                target="_blank"
                rel="noreferrer noopener"
                className="break-all underline underline-offset-2"
              >
                {entry.site}
              </a>
            ) : (
              <span className="break-all">{entry.site}</span>
            )}
          </Row>
        )}
        {entry.username && (
          <Row label={VAULT.entry.username}>
            <span className="min-w-0 flex-1 break-all">{entry.username}</span>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => act(entry, 'copyUsername')}
              aria-label={ENTRY_ACTIONS.copyUsername}
            >
              <Copy aria-hidden="true" />
            </Button>
          </Row>
        )}
        {entry.hasPassword && (
          <SecretRow
            label={VAULT.entry.password}
            shown={revealed.password}
            now={now}
            onReveal={() => void reveal('password')}
            onHide={() => hide('password')}
            onCopy={() => void copyValue('password', VAULT.entry.password)}
            name="password"
          />
        )}
        {entry.totp && (
          <Row label={VAULT.entry.code}>
            <CodeRing fraction={clock?.fraction ?? 0} ending={clock?.ending ?? false} />
            <span
              className="min-w-0 flex-1 font-mono text-lg tabular-nums tracking-wider"
              data-vault-code=""
              aria-live="polite"
            >
              {code ? codeText(code.code) : VAULT.entry.hidden}
            </span>
            {clock && (
              <span className="text-muted-foreground text-xs" data-vault-code-left={clock.left}>
                {VAULT.entry.secondsLeft(clock.left)}
              </span>
            )}
            <Button
              variant="ghost"
              size="sm"
              disabled={!code}
              onClick={() => code && void copyToClipboard(code.code, VAULT.entry.code)}
              aria-label={ENTRY_ACTIONS.copyCode}
            >
              <Copy aria-hidden="true" />
            </Button>
          </Row>
        )}
        {entry.hasNotes && (
          <SecretRow
            label={VAULT.entry.notes}
            shown={revealed.notes}
            now={now}
            onReveal={() => void reveal('notes')}
            onHide={() => hide('notes')}
            onCopy={() => void copyValue('notes', VAULT.entry.notes)}
            name="notes"
            multiline
          />
        )}
        {(entry.fieldNames ?? []).map((name) => {
          const key: RevealKey = `field:${name}`;
          return (
            <SecretRow
              key={key}
              label={name}
              shown={revealed[key]}
              now={now}
              onReveal={() => void reveal(key)}
              onHide={() => hide(key)}
              onCopy={() => void copyValue(key, name)}
              name={key}
            />
          );
        })}
      </dl>
      <div className="flex flex-wrap gap-2 px-4 pb-4">
        <EntryButtons entry={entry} others={others} act={act} />
      </div>
      <Separator />
      <section className="grid gap-2 p-4" aria-label={VAULT.uses.title}>
        <h3 className="font-medium text-sm">{VAULT.uses.title}</h3>
        <UsesList entryId={entry.id} onClosed={onClosed} />
      </section>
    </>
  );
}

/** Edit, Move to and Delete, as every entry's sheet offers them. */
function EntryButtons({
  entry,
  others,
  act,
}: Pick<EntrySheetProps, 'others' | 'act'> & { entry: VaultEntrySummary }) {
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => act(entry, 'edit')}>
        <Pencil aria-hidden="true" />
        {ENTRY_ACTIONS.edit}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" disabled={others.length === 0}>
            <FolderInput aria-hidden="true" />
            {ENTRY_ACTIONS.move}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {others.map((v) => (
            <DropdownMenuItem key={v.id} onSelect={() => act(entry, 'move', v.id)}>
              {v.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <Button variant="outline" size="sm" onClick={() => act(entry, 'delete')}>
        <Trash2 aria-hidden="true" />
        {ENTRY_ACTIONS.delete}
      </Button>
    </>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="flex min-h-9 items-center gap-2">{children}</dd>
    </div>
  );
}

/** A value hidden as dots, with Reveal (or Hide, and when it hides by itself) and Copy. */
function SecretRow({
  label,
  name,
  shown,
  now,
  onReveal,
  onHide,
  onCopy,
  multiline = false,
}: {
  label: string;
  name: string;
  shown: Revealed | undefined;
  now: number;
  onReveal: () => void;
  onHide: () => void;
  onCopy: () => void;
  multiline?: boolean;
}) {
  return (
    <Row label={label}>
      <span
        className={cn(
          'min-w-0 flex-1 break-all font-mono text-sm',
          multiline && shown && 'whitespace-pre-wrap',
        )}
        data-vault-secret={name}
        data-revealed={shown ? '' : undefined}
      >
        {shown ? shown.value : VAULT.entry.hidden}
      </span>
      {shown && (
        <span className="shrink-0 text-muted-foreground text-xs" data-vault-hides-in="">
          {VAULT.entry.hidesIn(revealLeft(shown.at, now))}
        </span>
      )}
      <Button
        variant="ghost"
        size="sm"
        onClick={shown ? onHide : onReveal}
        aria-label={`${shown ? VAULT.entry.hide : VAULT.entry.reveal} ${label}`}
      >
        {shown ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
        {shown ? VAULT.entry.hide : VAULT.entry.reveal}
      </Button>
      <Button
        variant="ghost"
        size="sm"
        onClick={onCopy}
        aria-label={`${VAULT.entry.copy} ${label}`}
      >
        <Copy aria-hidden="true" />
      </Button>
    </Row>
  );
}

/** How much of the code's step is left, as a ring that empties. */
function CodeRing({ fraction, ending }: { fraction: number; ending: boolean }) {
  const r = 9;
  const length = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 24 24" className="size-6 shrink-0 -rotate-90" aria-hidden="true">
      <circle cx="12" cy="12" r={r} fill="none" strokeWidth="3" className="stroke-muted" />
      <circle
        cx="12"
        cy="12"
        r={r}
        fill="none"
        strokeWidth="3"
        strokeLinecap="round"
        strokeDasharray={`${fraction * length} ${length}`}
        className={cn(
          ending ? 'stroke-destructive' : 'stroke-primary',
          'transition-[stroke-dasharray]',
        )}
        data-vault-code-ring=""
      />
    </svg>
  );
}
