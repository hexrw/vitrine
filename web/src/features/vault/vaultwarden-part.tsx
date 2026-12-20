// The vault page's Vaultwarden part (docs/vault.md, "Vaultwarden"): the accesses with Test, Sync
// now and Remove, Add Vaultwarden access, and each access's entries, names only and read-only
// ("Kept in Vaultwarden": no reveal, no edit). Shown only while the vault is unlocked; the API key
// and master password typed in the form live in its state until it is sent or closed.
import type { VaultwardenAccess } from '@shared/types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Plus, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import { type FormEvent, useEffect, useId, useState } from 'react';
import {
  closedVault,
  refreshOpenVault,
  vaultCalls,
  vaultwardenEntriesQuery,
  vaultwardenQuery,
} from '@/api/vault';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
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
import { whenLabel } from '@/lib/format-when';
import { VAULTWARDEN } from '@/lib/glossary-vault';
import {
  type AccessForm,
  accessInput,
  accessProblem,
  accessScope,
  bwNotice,
  countsText,
  EMPTY_ACCESS,
  failureText,
} from '@/lib/vaultwarden';
import { vaultToast } from './vault-toast';

const EVERY = '*';

export function VaultwardenPart({
  projects,
  onClosed,
}: {
  projects: readonly { id: string; name: string }[];
  onClosed: () => void;
}) {
  const queryClient = useQueryClient();
  const answer = useQuery(vaultwardenQuery);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<VaultwardenAccess | null>(null);
  const [shownId, setShownId] = useState<string | null>(null);
  const [working, setWorking] = useState<string | null>(null);
  const [said, setSaid] = useState<Record<string, string>>({});
  const projectName = (id: string) => projects.find((p) => p.id === id)?.name ?? id;
  const accesses = answer.data?.accesses ?? [];
  const notice = bwNotice(answer.data?.bw);
  const refresh = () => void refreshOpenVault(queryClient);

  const check = async (access: VaultwardenAccess, what: 'test' | 'sync') => {
    setWorking(`${what}:${access.id}`);
    try {
      const result = await vaultCalls.checkAccess(access.id, what);
      setSaid((s) => ({
        ...s,
        [access.id]: result.ok
          ? VAULTWARDEN.tested(result.items ?? 0, result.withCode ?? 0)
          : (failureText(result.failure, result.message) ?? VAULTWARDEN.failure.other),
      }));
      refresh();
    } catch (error) {
      if (closedVault(error)) onClosed();
      else toastFailure(VAULTWARDEN.failed.check, error);
    } finally {
      setWorking(null);
    }
  };

  const remove = async (access: VaultwardenAccess) => {
    setWorking(`remove:${access.id}`);
    try {
      await vaultCalls.removeAccess(access.id);
      vaultToast(VAULTWARDEN.removed(access.name));
      if (shownId === access.id) setShownId(null);
      refresh();
    } catch (error) {
      if (closedVault(error)) onClosed();
      else toastFailure(VAULTWARDEN.failed.remove, error);
    } finally {
      setWorking(null);
      setRemoving(null);
    }
  };

  return (
    <section className="mt-10 max-w-[70ch]" aria-labelledby="vaultwarden-title" data-vaultwarden="">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="vaultwarden-title" className="font-semibold text-base">
          {VAULTWARDEN.title}
        </h2>
        <Button size="sm" variant="outline" onClick={() => setAdding(true)} data-vaultwarden-add="">
          <Plus aria-hidden="true" />
          {VAULTWARDEN.add}
        </Button>
      </div>
      <p className="mt-1 text-muted-foreground text-sm">{VAULTWARDEN.intro}</p>
      {notice && (
        <p
          className="mt-2 rounded-md border border-waiting-ink/40 bg-tint/30 px-3 py-2 text-sm"
          data-vaultwarden-bw=""
        >
          {notice}
        </p>
      )}
      {answer.data?.bw.found && !notice && answer.data.bw.path && (
        <p className="mt-1 text-muted-foreground text-xs">
          {VAULTWARDEN.bwFound(answer.data.bw.path, answer.data.bw.version ?? '?')}
        </p>
      )}
      {answer.error && !closedVault(answer.error) ? (
        <p className="mt-3 text-destructive text-sm" role="alert">
          {VAULTWARDEN.failed.check}: {answer.error.message}
        </p>
      ) : accesses.length === 0 && !answer.isPending ? (
        <p className="mt-3 text-muted-foreground text-sm">{VAULTWARDEN.none}</p>
      ) : (
        <ul className="mt-3 grid gap-2" aria-label={VAULTWARDEN.title}>
          {accesses.map((a) => {
            const failed = failureText(a.failure, a.message);
            const counts = countsText(a);
            return (
              <li
                key={a.id}
                className="rounded-lg border bg-card px-3 py-2.5 sm:px-4"
                data-vaultwarden-access={a.name}
              >
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <div className="min-w-0 grow basis-64">
                    <p className="flex items-center gap-2 font-medium">
                      <KeyRound aria-hidden="true" className="size-4" />
                      {a.name}
                    </p>
                    <p className="flex flex-wrap gap-x-2 text-muted-foreground text-sm">
                      <span className="break-all">{a.url}</span>
                      <span aria-hidden="true">·</span>
                      <span>{accessScope(a, projectName)}</span>
                    </p>
                    <p className="text-muted-foreground text-xs" data-vaultwarden-sync="">
                      {a.lastSyncAt
                        ? VAULTWARDEN.lastSync(whenLabel(a.lastSyncAt, Date.now()))
                        : VAULTWARDEN.neverSynced}
                      {counts ? ` · ${counts}` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={working !== null}
                      onClick={() => check(a, 'test')}
                      data-vaultwarden-test=""
                    >
                      <ShieldCheck aria-hidden="true" />
                      {VAULTWARDEN.test}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={working !== null}
                      onClick={() => check(a, 'sync')}
                    >
                      <RefreshCw aria-hidden="true" />
                      {VAULTWARDEN.sync}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setShownId(shownId === a.id ? null : a.id)}
                      aria-expanded={shownId === a.id}
                      data-vaultwarden-show=""
                    >
                      {shownId === a.id ? VAULTWARDEN.hideEntries : VAULTWARDEN.entries}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={working !== null}
                      onClick={() => setRemoving(a)}
                    >
                      <Trash2 aria-hidden="true" />
                      {VAULTWARDEN.remove}
                    </Button>
                  </div>
                </div>
                {(said[a.id] ?? failed) && (
                  <p className="mt-2 text-sm" role="status" data-vaultwarden-said="">
                    {said[a.id] ?? failed}
                  </p>
                )}
                {shownId === a.id && <AccessEntries accessId={a.id} onClosed={onClosed} />}
              </li>
            );
          })}
        </ul>
      )}
      <AddAccessDialog
        open={adding}
        projects={projects}
        onOpenChange={setAdding}
        onAdded={(access) => {
          vaultToast(VAULTWARDEN.added(access.name));
          refresh();
          void check(access, 'test');
        }}
        onClosed={onClosed}
      />
      <AlertDialog open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{VAULTWARDEN.removeTitle(removing?.name ?? '')}</AlertDialogTitle>
            <AlertDialogDescription>{VAULTWARDEN.removeBody}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{VAULTWARDEN.cancel}</AlertDialogCancel>
            <AlertDialogAction onClick={() => removing && void remove(removing)}>
              {VAULTWARDEN.removeConfirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

/** An access's entries: names, sites and user names, marked as kept in Vaultwarden; no value. */
function AccessEntries({ accessId, onClosed }: { accessId: string; onClosed: () => void }) {
  const answer = useQuery(vaultwardenEntriesQuery(accessId));
  const closed = answer.error !== null && closedVault(answer.error);
  useEffect(() => {
    if (closed) onClosed();
  }, [closed, onClosed]);
  if (answer.error) {
    return (
      <p className="mt-2 text-destructive text-sm" role="alert">
        {answer.error.message}
      </p>
    );
  }
  const entries = answer.data?.entries ?? [];
  if (answer.isPending) return null;
  if (entries.length === 0) {
    return <p className="mt-2 text-muted-foreground text-sm">{VAULTWARDEN.noEntries}</p>;
  }
  return (
    <>
      <p className="mt-2 text-muted-foreground text-xs">{VAULTWARDEN.readOnly}</p>
      <ul className="mt-1 grid gap-1" data-vaultwarden-entries="">
        {entries.map((e) => (
          <li
            key={e.id}
            className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border px-3 py-2"
            data-vaultwarden-entry={e.name}
          >
            <div className="min-w-0 flex-1">
              <p className="font-medium text-sm">{e.name}</p>
              {(e.site || e.username) && (
                <p className="flex flex-wrap gap-x-2 text-muted-foreground text-xs">
                  {e.site && <span className="break-all">{e.site}</span>}
                  {e.site && e.username && <span aria-hidden="true">·</span>}
                  {e.username && <span className="break-all">{e.username}</span>}
                </p>
              )}
            </div>
            {e.totp && <Badge variant="secondary">{VAULTWARDEN.has2fa}</Badge>}
            <Badge variant="outline" data-vault-store="vaultwarden">
              {VAULTWARDEN.kept}
            </Badge>
          </li>
        ))}
      </ul>
    </>
  );
}

function AddAccessDialog({
  open,
  projects,
  onOpenChange,
  onAdded,
  onClosed,
}: {
  open: boolean;
  projects: readonly { id: string; name: string }[];
  onOpenChange: (open: boolean) => void;
  onAdded: (access: VaultwardenAccess) => void;
  onClosed: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" data-vaultwarden-dialog="">
        <DialogHeader>
          <DialogTitle>{VAULTWARDEN.addTitle}</DialogTitle>
          <DialogDescription>{VAULTWARDEN.addBody}</DialogDescription>
        </DialogHeader>
        {open && (
          <AddAccessForm
            projects={projects}
            onOpenChange={onOpenChange}
            onAdded={onAdded}
            onClosed={onClosed}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function AddAccessForm({
  projects,
  onOpenChange,
  onAdded,
  onClosed,
}: {
  projects: readonly { id: string; name: string }[];
  onOpenChange: (open: boolean) => void;
  onAdded: (access: VaultwardenAccess) => void;
  onClosed: () => void;
}) {
  const id = useId();
  const [form, setForm] = useState<AccessForm>(EMPTY_ACCESS);
  const [tried, setTried] = useState(false);
  const [working, setWorking] = useState(false);
  const problem = accessProblem(form);
  const set = (key: keyof AccessForm) => (value: string) =>
    setForm((f) => ({ ...f, [key]: value }));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (problem || working) return;
    setWorking(true);
    try {
      const answer = await vaultCalls.addAccess(accessInput(form));
      setForm(EMPTY_ACCESS);
      onOpenChange(false);
      onAdded(answer.access);
    } catch (error) {
      if (closedVault(error)) onClosed();
      else toastFailure(VAULTWARDEN.failed.add, error);
    } finally {
      setWorking(false);
    }
  };

  const field = (
    key: Exclude<keyof AccessForm, 'projectId'>,
    label: string,
    type: 'text' | 'password' | 'url',
    placeholder?: string,
  ) => (
    <div className="grid gap-1.5">
      <Label htmlFor={`${id}-${key}`}>{label}</Label>
      <Input
        id={`${id}-${key}`}
        type={type}
        value={form[key]}
        placeholder={placeholder}
        onChange={(e) => set(key)(e.target.value)}
        autoComplete={type === 'password' ? 'new-password' : 'off'}
        spellCheck={false}
        data-vaultwarden-field={key}
      />
    </div>
  );

  return (
    <form className="grid gap-4" onSubmit={submit}>
      {field('name', VAULTWARDEN.name, 'text', VAULTWARDEN.namePlaceholder)}
      {field('url', VAULTWARDEN.url, 'url', VAULTWARDEN.urlPlaceholder)}
      {field('clientId', VAULTWARDEN.clientId, 'text', 'user.…')}
      {field('clientSecret', VAULTWARDEN.clientSecret, 'password')}
      {field('password', VAULTWARDEN.password, 'password')}
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-scope`}>{VAULTWARDEN.scope}</Label>
        <Select
          value={form.projectId === '' ? EVERY : form.projectId}
          onValueChange={(v) => set('projectId')(v === EVERY ? '' : v)}
        >
          <SelectTrigger id={`${id}-scope`} className="w-full" data-vaultwarden-scope="">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={EVERY}>{VAULTWARDEN.everySession}</SelectItem>
            {projects.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {VAULTWARDEN.projectScope(p.name)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {tried && problem && (
        <p className="text-destructive text-sm" role="alert">
          {problem}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
          {VAULTWARDEN.cancel}
        </Button>
        <Button type="submit" disabled={working} data-vaultwarden-save="">
          {VAULTWARDEN.save}
        </Button>
      </DialogFooter>
    </form>
  );
}
