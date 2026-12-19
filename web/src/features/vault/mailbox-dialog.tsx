// Add mailbox and a mailbox's Edit (docs/mail.md, "The owner's side"): the address first; its
// domain's preset fills the server and says which password it needs with the provider's help
// link; any other domain shows the server and port; a provider not supported yet is said so and
// cannot be saved. The user name and name default to the address; the vault picker says who may
// read the mail. Test signs in once and answers only reached or not, the folders' count and the
// newest mail's time. The form's state lives in MailboxFormBody, mounted only while the dialog is
// open, so what was typed goes when it closes.
import type { VaultEntrySummary, VaultMailboxTestResponse } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { ExternalLink, PlugZap } from 'lucide-react';
import { type FormEvent, useId, useState } from 'react';
import { toast } from 'sonner';
import { composioAppsQuery } from '@/api/composio';
import { usePatchSettings } from '@/api/mutations';
import { settingsQuery } from '@/api/queries';
import { closedVault, vaultCalls } from '@/api/vault';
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
import { Switch } from '@/components/ui/switch';
import { toastFailure } from '@/features/errors/toast-failure';
import { whenLabel } from '@/lib/format-when';
import { VAULT } from '@/lib/glossary-vault';
import {
  canSaveMailbox,
  composioAccount,
  composioChoice,
  emptyMailboxForm,
  type MailboxForm,
  mailboxFormOf,
  mailboxInput,
  mailboxProblems,
  mailboxServer,
  mailboxTestCall,
  serverChoice,
  testText,
  throughComposio,
  typesServer,
} from '@/lib/mailbox';
import { cn } from '@/lib/utils';

export interface MailboxVault {
  id: string;
  label: string;
  /** Who may read a mailbox kept there (mailboxScope). */
  scope: string;
}

export interface MailboxDialogProps {
  open: boolean;
  /** The mailbox to edit; null for Add mailbox. */
  editing: VaultEntrySummary | null;
  vaults: readonly MailboxVault[];
  /** Where a new mailbox goes unless the owner picks another vault. */
  vaultId: string;
  onOpenChange: (open: boolean) => void;
  onSaved: (entry: VaultEntrySummary, added: boolean) => void;
  onClosed: () => void;
}

export function MailboxDialog(props: MailboxDialogProps) {
  const { open, editing, onOpenChange } = props;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto sm:max-w-lg"
        data-vault-mailbox-dialog=""
      >
        <DialogHeader>
          <DialogTitle>
            {editing ? VAULT.mailbox.titleEdit(editing.name) : VAULT.mailbox.titleNew}
          </DialogTitle>
          <DialogDescription>{VAULT.mailbox.body}</DialogDescription>
        </DialogHeader>
        {open && <MailboxFormBody {...props} />}
      </DialogContent>
    </Dialog>
  );
}

/** A Test's answer as the dialog and the sheet show it. */
export function TestAnswer({
  answer,
  server,
}: {
  answer: VaultMailboxTestResponse;
  server: { host: string; port: number } | null;
}) {
  const now = Date.now();
  return (
    <p
      className={cn('text-sm', answer.reached ? 'text-foreground' : 'text-destructive')}
      role="status"
      data-vault-test={answer.reached ? 'reached' : (answer.reason ?? 'other')}
    >
      {testText(answer, server, (ms) => whenLabel(ms, now))}
    </p>
  );
}

/**
 * While the `mailboxes` setting is off: mailboxes can be added, sessions cannot read them yet, and
 * the switch is right here (the owner's click; Settings, Vault holds the same setting).
 */
export function MailboxesOff() {
  const settings = useQuery(settingsQuery);
  const patch = usePatchSettings();
  const id = useId();
  if (!settings.data || settings.data.settings.mailboxes === true) return null;
  const turnOn = (on: boolean) =>
    patch.mutate(
      { mailboxes: on },
      {
        onSuccess: () =>
          toast.success(on ? VAULT.mailbox.settingOn : VAULT.mailbox.settingOffSaved),
        onError: (error) => toastFailure(VAULT.failed.setting, error),
      },
    );
  return (
    <div
      className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border bg-muted/40 px-3 py-2 text-sm"
      data-vault-mailboxes-off=""
    >
      <p className="min-w-56 flex-1">{VAULT.mailbox.settingOff}</p>
      <div className="flex items-center gap-2">
        <Switch id={id} checked={false} disabled={patch.isPending} onCheckedChange={turnOn} />
        <Label htmlFor={id} className="font-normal">
          {VAULT.mailbox.settingSwitch}
        </Label>
      </div>
    </div>
  );
}

function MailboxFormBody({
  editing,
  vaults,
  vaultId,
  onOpenChange,
  onSaved,
  onClosed,
}: MailboxDialogProps) {
  const id = useId();
  const [form, setForm] = useState<MailboxForm>(() =>
    editing ? mailboxFormOf(editing) : emptyMailboxForm(vaultId),
  );
  const [tried, setTried] = useState(false);
  const [working, setWorking] = useState(false);
  const [testing, setTesting] = useState(false);
  const [answer, setAnswer] = useState<VaultMailboxTestResponse | null>(null);
  /** A change takes the last Test's answer away: it was about other values. */
  const set = (patch: Partial<MailboxForm>) => {
    setForm((prev) => ({ ...prev, ...patch }));
    setAnswer(null);
  };
  const settings = useQuery(settingsQuery);
  const composioOn = settings.data?.settings.composio === true;
  const choice = serverChoice(form.address);
  const mailApp =
    (choice.kind === 'preset' || choice.kind === 'not-yet') &&
    ['Gmail', 'Outlook.com'].includes(choice.preset.provider);
  // The connected apps are read only for a Gmail or Outlook address while Composio is on.
  const apps = useQuery({ ...composioAppsQuery, enabled: composioOn && mailApp });
  const composio = composioChoice(form.address, composioOn ? (apps.data?.apps ?? []) : null);
  const through = throughComposio(form) && composio.kind !== 'none';
  const shownForm: MailboxForm = through ? form : { ...form, through: 'imap' };
  const problems = mailboxProblems(shownForm, editing, composio);
  const typed = !through && typesServer(form, choice);
  const server = through ? null : mailboxServer(form);
  const testCall = mailboxTestCall(shownForm, editing, composio);
  const account = composioAccount(form, composio);
  const address = form.address.trim();
  const field = (name: string) => `${id}-${name}`;
  const shownProblem = (key: keyof typeof problems) =>
    (tried || key === 'notYet') && problems[key] ? (
      <p className="text-destructive text-xs" data-vault-mailbox-problem={key}>
        {problems[key]}
      </p>
    ) : null;

  const fail = (what: string, error: unknown) => {
    if (closedVault(error)) onClosed();
    else toastFailure(what, error);
  };

  const test = async () => {
    if (!testCall || testing) return;
    setTesting(true);
    setAnswer(null);
    try {
      setAnswer(
        testCall.route === 'typed'
          ? await vaultCalls.testMailbox(testCall.request)
          : await vaultCalls.testEntry(testCall.id, testCall.request),
      );
    } catch (error) {
      fail(VAULT.failed.test, error);
    } finally {
      setTesting(false);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (!canSaveMailbox(problems) || working) return;
    setWorking(true);
    try {
      const input = mailboxInput(shownForm, composio);
      const saved = editing
        ? await vaultCalls.changeEntry(editing.id, input)
        : await vaultCalls.addEntry(input);
      setForm(emptyMailboxForm(vaultId));
      onSaved(saved.entry, editing === null);
      onOpenChange(false);
    } catch (error) {
      fail(VAULT.failed.save, error);
    } finally {
      setWorking(false);
    }
  };

  const preset = choice.kind === 'preset' || choice.kind === 'not-yet' ? choice.preset : null;
  const scope = vaults.find((v) => v.id === form.vaultId)?.scope ?? '';

  return (
    <form className="grid gap-4" onSubmit={submit} noValidate data-vault-mailbox-form="">
      <div className="grid gap-1.5">
        <Label htmlFor={field('address')}>{VAULT.mailbox.address}</Label>
        <Input
          id={field('address')}
          type="email"
          value={form.address}
          placeholder={VAULT.mailbox.addressPlaceholder}
          onChange={(e) => set({ address: e.target.value })}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={(tried && problems.address !== undefined) || undefined}
          data-vault-mailbox-address=""
        />
        {shownProblem('address')}
      </div>

      {composio.kind !== 'none' && (
        <div className="grid gap-1.5 text-sm" data-vault-mailbox-through="">
          <p>{VAULT.mailbox.through}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant={through ? 'outline' : 'secondary'}
              aria-pressed={!through}
              onClick={() => set({ through: 'imap' })}
            >
              {VAULT.mailbox.throughImap}
            </Button>
            <Button
              type="button"
              variant={through ? 'secondary' : 'outline'}
              aria-pressed={through}
              disabled={composio.kind !== 'offer'}
              onClick={() => set({ through: 'composio' })}
              data-vault-mailbox-composio=""
            >
              {VAULT.mailbox.throughComposio}
            </Button>
          </div>
          {composio.kind === 'first' ? (
            <p className="text-muted-foreground" data-vault-mailbox-composio-first="">
              {composio.text}
            </p>
          ) : through ? (
            <p className="text-muted-foreground">{VAULT.mailbox.throughHint}</p>
          ) : null}
          {through && composio.kind === 'offer' && composio.accounts.length > 1 && (
            <div className="grid gap-1.5">
              <Label htmlFor={field('account')}>{VAULT.mailbox.account}</Label>
              <Select value={account ?? ''} onValueChange={(v) => set({ accountId: v })}>
                <SelectTrigger id={field('account')} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {composio.accounts.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {shownProblem('composio')}
        </div>
      )}

      {preset && !through && (
        <div className="grid gap-1 text-sm" data-vault-mailbox-preset={preset.provider}>
          {choice.kind === 'not-yet' ? (
            shownProblem('notYet')
          ) : (
            <>
              {!typed && (
                <p data-vault-mailbox-server="">
                  {VAULT.mailbox.presetServer(preset.provider, preset.host, preset.port)}
                </p>
              )}
              <p className="text-muted-foreground">{preset.password}</p>
            </>
          )}
          <div className="flex flex-wrap items-center gap-x-3">
            <a
              href={preset.help}
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex items-center gap-1 underline underline-offset-2"
            >
              {VAULT.mailbox.help(preset.provider)}
              <ExternalLink aria-hidden="true" className="size-3.5" />
            </a>
            {choice.kind === 'preset' && (
              <Button
                type="button"
                variant="link"
                className="h-auto p-0"
                onClick={() => set({ otherServer: !form.otherServer })}
              >
                {form.otherServer
                  ? VAULT.mailbox.presetAgain(preset.provider)
                  : VAULT.mailbox.otherServer}
              </Button>
            )}
          </div>
        </div>
      )}

      {typed && (
        <div className="grid gap-1.5">
          {choice.kind === 'other' && (
            <p className="text-muted-foreground text-sm">{VAULT.mailbox.unknownServer}</p>
          )}
          <div className="grid grid-cols-[1fr_6rem] gap-2">
            <div className="grid gap-1.5">
              <Label htmlFor={field('host')}>{VAULT.mailbox.server}</Label>
              <Input
                id={field('host')}
                value={form.host}
                placeholder={VAULT.mailbox.serverPlaceholder}
                onChange={(e) => set({ host: e.target.value })}
                autoComplete="off"
                spellCheck={false}
                aria-invalid={(tried && problems.host !== undefined) || undefined}
                data-vault-mailbox-host=""
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor={field('port')}>{VAULT.mailbox.port}</Label>
              <Input
                id={field('port')}
                inputMode="numeric"
                value={form.port}
                onChange={(e) => set({ port: e.target.value })}
                autoComplete="off"
                aria-invalid={(tried && problems.port !== undefined) || undefined}
                data-vault-mailbox-port=""
              />
            </div>
          </div>
          {shownProblem('host')}
          {shownProblem('port')}
        </div>
      )}

      {!through && (
        <>
          <div className="grid gap-1.5">
            <Label htmlFor={field('username')}>{VAULT.mailbox.username}</Label>
            <Input
              id={field('username')}
              value={form.username}
              placeholder={address || undefined}
              onChange={(e) => set({ username: e.target.value })}
              autoComplete="off"
              spellCheck={false}
              aria-describedby={field('username-hint')}
            />
            <p id={field('username-hint')} className="text-muted-foreground text-xs">
              {VAULT.mailbox.usernameHint}
            </p>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor={field('password')}>{VAULT.mailbox.password}</Label>
            <Input
              id={field('password')}
              type="password"
              value={form.password}
              placeholder={editing?.hasPassword ? VAULT.form.keep : undefined}
              onChange={(e) => set({ password: e.target.value })}
              autoComplete="off"
              spellCheck={false}
              aria-invalid={(tried && problems.password !== undefined) || undefined}
              aria-describedby={field('password-hint')}
              data-vault-mailbox-password=""
            />
            <p id={field('password-hint')} className="text-muted-foreground text-xs">
              {VAULT.mailbox.passwordHint}
            </p>
            {shownProblem('password')}
          </div>
        </>
      )}

      <div className="grid gap-1.5">
        <Label htmlFor={field('name')}>{VAULT.mailbox.name}</Label>
        <Input
          id={field('name')}
          value={form.name}
          placeholder={address || undefined}
          onChange={(e) => set({ name: e.target.value })}
          autoComplete="off"
        />
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor={field('vault')}>{VAULT.mailbox.vault}</Label>
        <Select value={form.vaultId} onValueChange={(v) => set({ vaultId: v })}>
          <SelectTrigger id={field('vault')} className="w-full" aria-describedby={field('scope')}>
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
        <p id={field('scope')} className="text-sm" data-vault-mailbox-scope="">
          {scope}
        </p>
      </div>

      <div className="grid gap-2">
        <div>
          <Button
            type="button"
            variant="outline"
            disabled={!testCall || testing}
            onClick={() => void test()}
            data-vault-mailbox-test=""
          >
            <PlugZap aria-hidden="true" />
            {testing ? VAULT.mailbox.testing : VAULT.mailbox.test}
          </Button>
        </div>
        {answer && <TestAnswer answer={answer} server={server} />}
      </div>

      <MailboxesOff />

      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
          {VAULT.mailbox.cancel}
        </Button>
        <Button
          type="submit"
          disabled={working || (!through && problems.notYet !== undefined)}
          data-vault-mailbox-save=""
        >
          {working ? VAULT.mailbox.working : editing ? VAULT.mailbox.save : VAULT.mailbox.add}
        </Button>
      </DialogFooter>
    </form>
  );
}
