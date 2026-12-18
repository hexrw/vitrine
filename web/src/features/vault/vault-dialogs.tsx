// The open vault's dialogs (docs/vault.md, "The page"): Change master password (the current one
// or the recovery key, then the new one twice) and New vault for a project. What is typed lives in
// each form's state, mounted only while its dialog is open.
import type { VaultInfo, VaultStatus } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useId, useState } from 'react';
import { toast } from 'sonner';
import { projectsQuery } from '@/api/queries';
import { closedVault, vaultCalls, wrongKey } from '@/api/vault';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { toastFailure } from '@/features/errors/toast-failure';
import { VAULT } from '@/lib/glossary-vault';
import { looksLikeRecoveryKey, newPasswordProblem } from '@/lib/vault';
import { NewPasswordFields } from './vault-gate';
import { vaultToast } from './vault-toast';

export function ChangePasswordDialog({
  open,
  onOpenChange,
  onStatus,
  onClosed,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onStatus: (status: VaultStatus) => void;
  onClosed: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" data-vault-password-dialog="">
        <DialogHeader>
          <DialogTitle>{VAULT.password.title}</DialogTitle>
          <DialogDescription>{VAULT.password.body}</DialogDescription>
        </DialogHeader>
        {open && (
          <PasswordForm onOpenChange={onOpenChange} onStatus={onStatus} onClosed={onClosed} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function PasswordForm({
  onOpenChange,
  onStatus,
  onClosed,
}: {
  onOpenChange: (open: boolean) => void;
  onStatus: (status: VaultStatus) => void;
  onClosed: () => void;
}) {
  const id = useId();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [wrong, setWrong] = useState(false);
  const [working, setWorking] = useState(false);
  const problem = current ? newPasswordProblem(next, again) : VAULT.locked.field;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (problem || working) return;
    setWorking(true);
    setWrong(false);
    try {
      let answer: { status: VaultStatus };
      try {
        answer = looksLikeRecoveryKey(current)
          ? await vaultCalls.changePassword({ recoveryKey: current, newPassword: next })
          : await vaultCalls.changePassword({ password: current, newPassword: next });
      } catch (error) {
        if (!(wrongKey(error) && looksLikeRecoveryKey(current))) throw error;
        answer = await vaultCalls.changePassword({ password: current, newPassword: next });
      }
      setCurrent('');
      setNext('');
      setAgain('');
      toast.success(VAULT.password.done);
      onStatus(answer.status);
      onOpenChange(false);
    } catch (error) {
      if (wrongKey(error)) setWrong(true);
      else if (closedVault(error)) onClosed();
      else toastFailure(VAULT.failed.password, error);
    } finally {
      setWorking(false);
    }
  };

  return (
    <form className="grid gap-4" onSubmit={submit}>
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-current`}>{VAULT.password.current}</Label>
        <Input
          id={`${id}-current`}
          type="password"
          autoComplete="current-password"
          value={current}
          onChange={(e) => {
            setCurrent(e.target.value);
            setWrong(false);
          }}
          aria-invalid={wrong || undefined}
        />
        {wrong && (
          <p className="text-destructive text-xs" role="alert">
            {VAULT.locked.wrong}
          </p>
        )}
      </div>
      <NewPasswordFields
        password={next}
        again={again}
        onPassword={setNext}
        onAgain={setAgain}
        labels={{ password: VAULT.password.next, again: VAULT.password.again }}
      />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
          {VAULT.form.cancel}
        </Button>
        <Button type="submit" disabled={problem !== null || working}>
          {VAULT.password.submit}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function NewVaultDialog({
  open,
  onOpenChange,
  onMade,
  onClosed,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMade: (vault: VaultInfo) => void;
  onClosed: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" data-vault-new-vault="">
        <DialogHeader>
          <DialogTitle>{VAULT.vaults.dialogTitle}</DialogTitle>
          <DialogDescription>{VAULT.vaults.dialogBody}</DialogDescription>
        </DialogHeader>
        {open && <NewVaultForm onOpenChange={onOpenChange} onMade={onMade} onClosed={onClosed} />}
      </DialogContent>
    </Dialog>
  );
}

function NewVaultForm({
  onOpenChange,
  onMade,
  onClosed,
}: {
  onOpenChange: (open: boolean) => void;
  onMade: (vault: VaultInfo) => void;
  onClosed: () => void;
}) {
  const id = useId();
  const projects = useQuery(projectsQuery).data?.projects ?? [];
  const [projectId, setProjectId] = useState('');
  const [name, setName] = useState('');
  const [working, setWorking] = useState(false);
  const ready = projectId !== '' && name.trim() !== '' && !working;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    setWorking(true);
    try {
      const answer = await vaultCalls.addVault({ name: name.trim(), projectId });
      vaultToast(VAULT.toast.vaultMade(answer.vault.name));
      onMade(answer.vault);
      onOpenChange(false);
    } catch (error) {
      if (closedVault(error)) onClosed();
      else toastFailure(VAULT.failed.vault, error);
    } finally {
      setWorking(false);
    }
  };

  if (projects.length === 0)
    return <p className="text-muted-foreground text-sm">{VAULT.vaults.noProjects}</p>;

  return (
    <form className="grid gap-4" onSubmit={submit}>
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-project`}>{VAULT.vaults.projectLabel}</Label>
        <Select
          value={projectId}
          onValueChange={(v) => {
            const before = projects.find((p) => p.id === projectId)?.name ?? '';
            setProjectId(v);
            if (!name || name === before) setName(projects.find((p) => p.id === v)?.name ?? '');
          }}
        >
          <SelectTrigger id={`${id}-project`} className="w-full">
            <SelectValue placeholder={VAULT.vaults.projectPick} />
          </SelectTrigger>
          <SelectContent>
            {projects.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-name`}>{VAULT.vaults.nameLabel}</Label>
        <Input
          id={`${id}-name`}
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoComplete="off"
        />
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
          {VAULT.form.cancel}
        </Button>
        <Button type="submit" disabled={!ready}>
          {VAULT.vaults.create}
        </Button>
      </DialogFooter>
    </form>
  );
}
