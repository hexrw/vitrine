// The Vault page before it is open (docs/vault.md, "The page"): off, first time (a master
// password typed twice with its strength, then the recovery key shown once), and locked (one field,
// nothing else: no name, no count). What is typed lives in these components' state only and is
// emptied once sent; the recovery key lives in the page's state until "I have stored it".
import { settingOf } from '@shared/settings-registry';
import type { VaultStatus } from '@shared/types';
import { Link } from '@tanstack/react-router';
import { Copy, KeyRound, Lock, ShieldOff } from 'lucide-react';
import { type FormEvent, type ReactNode, useId, useState } from 'react';
import { toast } from 'sonner';
import { vaultCalls, waitSaid, wrongKey } from '@/api/vault';
import { EmptyState } from '@/components/empty-state';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { toastFailure } from '@/features/errors/toast-failure';
import { VAULT } from '@/lib/glossary-vault';
import {
  looksLikeRecoveryKey,
  newPasswordProblem,
  type Strength,
  strength,
  strengthText,
} from '@/lib/vault';

export function VaultOff() {
  const name = settingOf('vault')?.label ?? '';
  return (
    <EmptyState title={VAULT.off.title} icon={ShieldOff}>
      <p className="max-w-[60ch]" data-vault-off="">
        {VAULT.off.body}
      </p>
      <Link
        to="/settings"
        search={{ q: name }}
        className="mt-3 inline-block underline underline-offset-2"
      >
        {VAULT.off.open}
      </Link>
    </EmptyState>
  );
}

const STRENGTH_VALUE: Record<Strength, number> = {
  short: 10,
  long: 10,
  weak: 35,
  fair: 65,
  strong: 100,
};

/** A new master password, typed twice, with its strength under it. */
export function NewPasswordFields({
  password,
  again,
  onPassword,
  onAgain,
  labels,
}: {
  password: string;
  again: string;
  onPassword: (v: string) => void;
  onAgain: (v: string) => void;
  labels: { password: string; again: string };
}) {
  const id = useId();
  const s = strength(password);
  return (
    <>
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-new`}>{labels.password}</Label>
        <Input
          id={`${id}-new`}
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => onPassword(e.target.value)}
          aria-describedby={`${id}-strength`}
        />
        {password && (
          <div id={`${id}-strength`} className="grid gap-1" data-vault-strength={s}>
            <Progress value={STRENGTH_VALUE[s]} aria-label={VAULT.strength.label} />
            <p className="text-muted-foreground text-xs">{strengthText(s)}</p>
          </div>
        )}
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-again`}>{labels.again}</Label>
        <Input
          id={`${id}-again`}
          type="password"
          autoComplete="new-password"
          value={again}
          onChange={(e) => onAgain(e.target.value)}
        />
        {again && again !== password && (
          <p className="text-destructive text-xs">{VAULT.strength.mismatch}</p>
        )}
      </div>
    </>
  );
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-6 grid max-w-md gap-4 rounded-lg border bg-card p-4 sm:p-5">
      <h2 className="font-medium text-base">{title}</h2>
      {children}
    </section>
  );
}

/** First time: the master password; the recovery key goes up to the page, which shows it once. */
export function VaultSetup({
  onDone,
}: {
  onDone: (recoveryKey: string, status: VaultStatus) => void;
}) {
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [working, setWorking] = useState(false);
  const problem = newPasswordProblem(password, again);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (problem || working) return;
    setWorking(true);
    try {
      const answer = await vaultCalls.setup(password);
      setPassword('');
      setAgain('');
      onDone(answer.recoveryKey, answer.status);
    } catch (error) {
      toastFailure(VAULT.failed.setup, error);
    } finally {
      setWorking(false);
    }
  };

  return (
    <Panel title={VAULT.setup.title}>
      <p className="text-muted-foreground text-sm">{VAULT.setup.body}</p>
      <form className="grid gap-4" onSubmit={submit} data-vault-setup="">
        <NewPasswordFields
          password={password}
          again={again}
          onPassword={setPassword}
          onAgain={setAgain}
          labels={{ password: VAULT.setup.password, again: VAULT.setup.again }}
        />
        <Button type="submit" disabled={problem !== null || working}>
          <KeyRound aria-hidden="true" />
          {working ? VAULT.setup.working : VAULT.setup.submit}
        </Button>
      </form>
    </Panel>
  );
}

/** The recovery key, this once: Copy, and nothing goes on until "I have stored it" is ticked. */
export function VaultRecovery({ recoveryKey, onGo }: { recoveryKey: string; onGo: () => void }) {
  const [stored, setStored] = useState(false);
  const id = useId();
  const copy = () =>
    navigator.clipboard.writeText(recoveryKey).then(
      () => toast.success(VAULT.recovery.copied),
      (error: unknown) => toastFailure(VAULT.failed.copy, error),
    );
  return (
    <Panel title={VAULT.recovery.title}>
      <p className="text-muted-foreground text-sm">{VAULT.recovery.body}</p>
      <code
        className="select-all break-all rounded-md bg-muted px-3 py-2 font-mono text-sm"
        data-vault-recovery-key=""
      >
        {recoveryKey}
      </code>
      <div>
        <Button type="button" variant="outline" size="sm" onClick={copy}>
          <Copy aria-hidden="true" />
          {VAULT.recovery.copy}
        </Button>
      </div>
      <div className="flex items-center gap-2">
        <Checkbox
          id={`${id}-stored`}
          checked={stored}
          onCheckedChange={(v) => setStored(v === true)}
        />
        <Label htmlFor={`${id}-stored`}>{VAULT.recovery.stored}</Label>
      </div>
      <Button type="button" disabled={!stored} onClick={onGo}>
        {VAULT.recovery.go}
      </Button>
    </Panel>
  );
}

/**
 * Locked: one field for the master password or the recovery key, nothing else. A value shaped
 * like a recovery key is tried as one first, then as a password.
 */
export function VaultLocked({
  lockedItself,
  changedOnDisk = false,
  onUnlocked,
}: {
  lockedItself: boolean;
  /** It locked because its file changed on disk (a restore, a copy): said above the field. */
  changedOnDisk?: boolean;
  onUnlocked: (status: VaultStatus) => void;
}) {
  const [value, setValue] = useState('');
  const [working, setWorking] = useState(false);
  const [wrong, setWrong] = useState(false);
  /** The wait after wrong tries in a row, in the server's words (it says the seconds). */
  const [wait, setWait] = useState<string | null>(null);
  const id = useId();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!value || working) return;
    setWorking(true);
    setWrong(false);
    setWait(null);
    try {
      let answer: { status: VaultStatus };
      try {
        answer = looksLikeRecoveryKey(value)
          ? await vaultCalls.unlock({ recoveryKey: value })
          : await vaultCalls.unlock({ password: value });
      } catch (error) {
        if (!(wrongKey(error) && looksLikeRecoveryKey(value))) throw error;
        answer = await vaultCalls.unlock({ password: value });
      }
      setValue('');
      onUnlocked(answer.status);
    } catch (error) {
      const said = waitSaid(error);
      if (wrongKey(error)) setWrong(true);
      else if (said) setWait(said);
      else toastFailure(VAULT.failed.unlock, error);
    } finally {
      setWorking(false);
    }
  };

  return (
    <Panel title={VAULT.locked.title}>
      {changedOnDisk && (
        <p className="text-sm" role="status" data-vault-changed-on-disk="">
          {VAULT.locked.changedOnDisk}
        </p>
      )}
      {lockedItself && !changedOnDisk && (
        <p className="text-muted-foreground text-sm" data-vault-locked-itself="">
          {VAULT.locked.lockedItself}
        </p>
      )}
      <form className="grid gap-3" onSubmit={submit} data-vault-locked="">
        <Label htmlFor={`${id}-key`}>{VAULT.locked.field}</Label>
        <Input
          id={`${id}-key`}
          type="password"
          autoComplete="current-password"
          autoFocus
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setWrong(false);
          }}
          aria-invalid={wrong || undefined}
          aria-describedby={wrong ? `${id}-wrong` : undefined}
        />
        {wrong && (
          <p id={`${id}-wrong`} className="text-destructive text-sm" role="alert">
            {VAULT.locked.wrong}
          </p>
        )}
        {wait && (
          <p className="text-destructive text-sm" role="alert" data-vault-wait="">
            {wait}
          </p>
        )}
        <Button type="submit" disabled={!value || working}>
          <Lock aria-hidden="true" />
          {working ? VAULT.locked.working : VAULT.locked.submit}
        </Button>
      </form>
    </Panel>
  );
}
