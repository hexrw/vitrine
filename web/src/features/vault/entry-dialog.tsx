// New entry and Edit (docs/vault.md, "The page"): name, site, user name, a password with
// Generate, a 2FA secret as a setup key or an otpauth:// address (checked as the server checks it),
// notes and the vault. On an edit no value is shown or sent unless a new one is typed. The form's
// state lives in EntryFormBody, which mounts only while the dialog is open, so what was typed goes
// when it closes.
import type { VaultEntrySummary } from '@shared/types';
import { Eye, EyeOff, Wand2 } from 'lucide-react';
import { type FormEvent, useId, useState } from 'react';
import { closedVault, vaultCalls } from '@/api/vault';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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
import { Textarea } from '@/components/ui/textarea';
import { toastFailure } from '@/features/errors/toast-failure';
import { VAULT } from '@/lib/glossary-vault';
import {
  type EntryForm,
  emptyEntryForm,
  entryFormOf,
  entryFormProblems,
  entryInput,
  generatePassword,
  otpauthLabel,
} from '@/lib/vault';

export interface EntryDialogProps {
  open: boolean;
  /** The entry to edit; null for New entry. */
  editing: VaultEntrySummary | null;
  vaults: readonly { id: string; label: string }[];
  /** Where a new entry goes unless the owner picks another vault. */
  vaultId: string;
  onOpenChange: (open: boolean) => void;
  onSaved: (entry: VaultEntrySummary, added: boolean) => void;
  onClosed: () => void;
}

export function EntryDialog(props: EntryDialogProps) {
  const { open, editing, onOpenChange } = props;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto sm:max-w-lg"
        data-vault-entry-dialog=""
      >
        <DialogHeader>
          <DialogTitle>
            {editing ? VAULT.form.titleEdit(editing.name) : VAULT.form.titleNew}
          </DialogTitle>
          <DialogDescription className="sr-only">{VAULT.description}</DialogDescription>
        </DialogHeader>
        {open && <EntryFormBody {...props} />}
      </DialogContent>
    </Dialog>
  );
}

function EntryFormBody({
  editing,
  vaults,
  vaultId,
  onOpenChange,
  onSaved,
  onClosed,
}: EntryDialogProps) {
  const id = useId();
  const [form, setForm] = useState<EntryForm>(() =>
    editing ? entryFormOf(editing) : emptyEntryForm(vaultId),
  );
  const [showPassword, setShowPassword] = useState(false);
  const [tried, setTried] = useState(false);
  const [working, setWorking] = useState(false);
  const set = (patch: Partial<EntryForm>) => setForm((prev) => ({ ...prev, ...patch }));
  const problems = entryFormProblems(form);

  const setTotp = (totp: string) => {
    const label = otpauthLabel(totp);
    setForm((prev) => ({
      ...prev,
      totp,
      name: prev.name || label?.issuer || '',
      username: prev.username || label?.account || '',
    }));
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (problems.name || problems.totp || working) return;
    setWorking(true);
    try {
      const input = entryInput(form, editing);
      const answer = editing
        ? await vaultCalls.changeEntry(editing.id, input)
        : await vaultCalls.addEntry(input);
      setForm(emptyEntryForm(vaultId));
      onSaved(answer.entry, editing === null);
      onOpenChange(false);
    } catch (error) {
      if (closedVault(error)) onClosed();
      else toastFailure(VAULT.failed.save, error);
    } finally {
      setWorking(false);
    }
  };

  const field = (name: string) => `${id}-${name}`;

  return (
    <form className="grid gap-4" onSubmit={submit} noValidate data-vault-entry-form="">
      <div className="grid gap-1.5">
        <Label htmlFor={field('name')}>{VAULT.form.name}</Label>
        <Input
          id={field('name')}
          value={form.name}
          onChange={(e) => set({ name: e.target.value })}
          autoComplete="off"
          aria-invalid={(tried && problems.name !== undefined) || undefined}
        />
        {tried && problems.name && <p className="text-destructive text-xs">{problems.name}</p>}
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={field('site')}>{VAULT.form.site}</Label>
        <Input
          id={field('site')}
          value={form.site}
          placeholder={VAULT.form.sitePlaceholder}
          onChange={(e) => set({ site: e.target.value })}
          autoComplete="off"
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={field('username')}>{VAULT.form.username}</Label>
        <Input
          id={field('username')}
          value={form.username}
          onChange={(e) => set({ username: e.target.value })}
          autoComplete="off"
          spellCheck={false}
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={field('password')}>{VAULT.form.password}</Label>
        <div className="flex gap-2">
          <Input
            id={field('password')}
            type={showPassword ? 'text' : 'password'}
            value={form.password}
            placeholder={editing?.hasPassword ? VAULT.form.keep : undefined}
            disabled={form.removePassword}
            onChange={(e) => set({ password: e.target.value })}
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
          />
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={() => setShowPassword((v) => !v)}
            aria-label={showPassword ? VAULT.entry.hide : VAULT.entry.reveal}
            aria-pressed={showPassword}
          >
            {showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={form.removePassword}
            onClick={() => {
              set({ password: generatePassword((bytes) => crypto.getRandomValues(bytes)) });
              setShowPassword(true);
            }}
          >
            <Wand2 aria-hidden="true" />
            {VAULT.form.generate}
          </Button>
        </div>
        {editing?.hasPassword && (
          <Remove
            id={field('remove-password')}
            label={VAULT.form.removePassword}
            checked={form.removePassword}
            onChange={(removePassword) => set({ removePassword, password: '' })}
          />
        )}
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={field('totp')}>{VAULT.form.totp}</Label>
        <Input
          id={field('totp')}
          value={form.totp}
          placeholder={editing?.totp ? VAULT.form.keep : undefined}
          disabled={form.removeTotp}
          onChange={(e) => setTotp(e.target.value)}
          autoComplete="off"
          spellCheck={false}
          className="font-mono"
          aria-invalid={(tried && problems.totp !== undefined) || undefined}
          aria-describedby={field('totp-hint')}
        />
        <p id={field('totp-hint')} className="text-muted-foreground text-xs">
          {VAULT.form.totpHint}
        </p>
        {form.totp.trim() && problems.totp && (
          <p className="text-destructive text-xs" data-vault-totp-problem="">
            {problems.totp}
          </p>
        )}
        {editing?.totp && (
          <Remove
            id={field('remove-totp')}
            label={VAULT.form.removeTotp}
            checked={form.removeTotp}
            onChange={(removeTotp) => set({ removeTotp, totp: '' })}
          />
        )}
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={field('notes')}>{VAULT.form.notes}</Label>
        <Textarea
          id={field('notes')}
          value={form.notes}
          placeholder={editing?.hasNotes ? VAULT.form.notesKeep : undefined}
          disabled={form.removeNotes}
          onChange={(e) => set({ notes: e.target.value })}
          rows={3}
        />
        {editing?.hasNotes && (
          <Remove
            id={field('remove-notes')}
            label={VAULT.form.removeNotes}
            checked={form.removeNotes}
            onChange={(removeNotes) => set({ removeNotes, notes: '' })}
          />
        )}
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={field('vault')}>{VAULT.form.vault}</Label>
        <Select value={form.vaultId} onValueChange={(v) => set({ vaultId: v })}>
          <SelectTrigger id={field('vault')} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {vaults.map((v) => (
              <SelectItem key={v.id} value={v.id}>
                {v.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
          {VAULT.form.cancel}
        </Button>
        <Button type="submit" disabled={working}>
          {working ? VAULT.form.working : editing ? VAULT.form.save : VAULT.form.add}
        </Button>
      </DialogFooter>
    </form>
  );
}

function Remove({
  id,
  label,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <Checkbox id={id} checked={checked} onCheckedChange={(v) => onChange(v === true)} />
      <Label htmlFor={id} className="font-normal text-sm">
        {label}
      </Label>
    </div>
  );
}
