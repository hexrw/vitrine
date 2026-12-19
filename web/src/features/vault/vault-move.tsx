// Moving entries in and out (docs/vault.md, "Import and export"): Import entries (a file read in
// this page, its preview, then the entries route in batches), Export the vault (the master password
// again; an encrypted file, or a plain CSV behind a second confirmation) and New recovery key. What
// a file holds and what an export answers live only in each form's state, mounted while its dialog
// is open, and nothing of them is logged or kept.
import type { VaultEntrySummary, VaultStatus } from '@shared/types';
import { type FormEvent, useId, useState } from 'react';
import { toast } from 'sonner';
import { closedVault, vaultCalls, waitSaid, wrongKey } from '@/api/vault';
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
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { toastFailure } from '@/features/errors/toast-failure';
import { VAULT } from '@/lib/glossary-vault';
import { newPasswordProblem } from '@/lib/vault';
import {
  exportCsv,
  exportFileName,
  importBatches,
  importInput,
  importList,
  importPreview,
  isVaultFile,
  type ParsedImport,
  parseExportEntries,
  parseImportCsv,
} from '@/lib/vault-import';
import { NewPasswordFields } from './vault-gate';
import { vaultToast } from './vault-toast';

/** What a refused proof says under its field: a wrong password, or the wait before the next try. */
function proofProblem(error: unknown): string | null {
  if (wrongKey(error)) return VAULT.locked.wrong;
  return waitSaid(error);
}

function MasterField({
  id,
  label,
  value,
  onChange,
  problem,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  problem: string | null;
}) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="password"
        autoComplete="current-password"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={problem !== null || undefined}
      />
      {problem && (
        <p className="text-destructive text-xs" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------- import

const PROBLEMS_SHOWN = 50;

export function ImportDialog({
  open,
  onOpenChange,
  vaults,
  vaultId,
  entries,
  onImported,
  onClosed,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  vaults: readonly { id: string; label: string }[];
  vaultId: string;
  entries: readonly VaultEntrySummary[];
  onImported: () => void;
  onClosed: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg" data-vault-import-dialog="">
        <DialogHeader>
          <DialogTitle>{VAULT.importing.title}</DialogTitle>
          <DialogDescription>{VAULT.importing.body}</DialogDescription>
        </DialogHeader>
        {open && (
          <ImportForm
            vaults={vaults}
            vaultId={vaultId}
            entries={entries}
            onOpenChange={onOpenChange}
            onImported={onImported}
            onClosed={onClosed}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ImportForm({
  vaults,
  vaultId,
  entries,
  onOpenChange,
  onImported,
  onClosed,
}: {
  vaults: readonly { id: string; label: string }[];
  vaultId: string;
  entries: readonly VaultEntrySummary[];
  onOpenChange: (open: boolean) => void;
  onImported: () => void;
  onClosed: () => void;
}) {
  const id = useId();
  const [parsed, setParsed] = useState<ParsedImport | null>(null);
  /** A vault file waiting for its password; its text stays here until opened or closed. */
  const [sealed, setSealed] = useState<string | null>(null);
  const [filePassword, setFilePassword] = useState('');
  const [fileProblem, setFileProblem] = useState<string | null>(null);
  const [target, setTarget] = useState(vaultId);
  const [addDuplicates, setAddDuplicates] = useState(false);
  const [working, setWorking] = useState<{ done: number; all: number } | null>(null);
  const [opening, setOpening] = useState(false);

  const inTarget = entries.filter((e) => e.vaultId === target);
  const preview = parsed ? importPreview(parsed.rows, inTarget, addDuplicates) : null;
  const listed = preview ? importList(preview) : [];
  const labelOf = (v: string) => vaults.find((x) => x.id === v)?.label ?? '';

  const choose = async (file: File | undefined) => {
    setParsed(null);
    setSealed(null);
    setFileProblem(null);
    if (!file) return;
    try {
      const text = await file.text();
      if (isVaultFile(text)) setSealed(text);
      else setParsed(parseImportCsv(text));
    } catch (error) {
      toastFailure(VAULT.failed.open, error);
    }
  };

  const openSealed = async (event: FormEvent) => {
    event.preventDefault();
    if (!sealed || !filePassword || opening) return;
    setOpening(true);
    setFileProblem(null);
    try {
      const answer = await vaultCalls.openExport({ file: sealed, password: filePassword });
      setParsed(parseExportEntries(answer.entries));
      setSealed(null);
      setFilePassword('');
    } catch (error) {
      if (closedVault(error)) onClosed();
      else if (wrongKey(error)) setFileProblem(VAULT.locked.wrong);
      else toastFailure(VAULT.failed.open, error);
    } finally {
      setOpening(false);
    }
  };

  const run = async () => {
    if (!preview || preview.add.length === 0 || working) return;
    const batches = importBatches(preview.add.map((r) => importInput(r, target)));
    const all = preview.add.length;
    let done = 0;
    setWorking({ done, all });
    try {
      for (const batch of batches) {
        await vaultCalls.addEntries(batch);
        done += batch.length;
        setWorking({ done, all });
      }
      vaultToast(VAULT.importing.done(done, labelOf(target)));
      setParsed(null);
      onImported();
      onOpenChange(false);
    } catch (error) {
      if (done > 0) onImported();
      if (closedVault(error)) onClosed();
      else toastFailure(done > 0 ? VAULT.importing.partly(done) : VAULT.failed.import, error);
    } finally {
      setWorking(null);
    }
  };

  const entriesLines = parsed?.format === 'vitrine';
  return (
    <div className="grid gap-4">
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-file`}>{VAULT.importing.file}</Label>
        <Input
          id={`${id}-file`}
          type="file"
          accept=".csv,.json,text/csv,application/json"
          onChange={(e) => void choose(e.target.files?.[0])}
          data-vault-import-file=""
        />
      </div>

      {sealed !== null && (
        <form className="grid gap-3" onSubmit={openSealed}>
          <MasterField
            id={`${id}-file-password`}
            label={VAULT.importing.filePassword}
            value={filePassword}
            onChange={(v) => {
              setFilePassword(v);
              setFileProblem(null);
            }}
            problem={fileProblem}
          />
          <div>
            <Button type="submit" variant="outline" disabled={!filePassword || opening}>
              {opening ? VAULT.importing.opening : VAULT.importing.open}
            </Button>
          </div>
        </form>
      )}

      {parsed && preview && (
        <div className="grid gap-3 text-sm" data-vault-import-preview="">
          {parsed.format && (
            <p className="text-muted-foreground">{VAULT.importing.format[parsed.format]}</p>
          )}
          <ul className="grid gap-1">
            <li data-vault-import-count={preview.add.length}>
              {VAULT.importing.found(preview.add.length)}
              {preview.withTotp > 0 && `, ${VAULT.importing.withTotp(preview.withTotp)}`}
            </li>
            {preview.duplicates.length > 0 && (
              <li className="flex flex-wrap items-center gap-2">
                {addDuplicates
                  ? VAULT.importing.duplicatesAdded(preview.duplicates.length)
                  : VAULT.importing.duplicates(preview.duplicates.length)}
                <span className="flex items-center gap-1.5">
                  <Checkbox
                    id={`${id}-dupes`}
                    checked={addDuplicates}
                    onCheckedChange={(v) => setAddDuplicates(v === true)}
                  />
                  <Label htmlFor={`${id}-dupes`}>{VAULT.importing.addDuplicates}</Label>
                </span>
              </li>
            )}
            {parsed.notesSkipped > 0 && (
              <li>{VAULT.importing.notesSkipped(parsed.notesSkipped)}</li>
            )}
          </ul>
          {listed.length > 0 && (
            <ScrollArea className="rounded-md border *:data-[slot=scroll-area-viewport]:max-h-48">
              <ul aria-label={VAULT.importing.list} className="grid gap-0.5 p-2 text-xs">
                {listed.map((item) => (
                  <li
                    key={item.line}
                    data-vault-import-item=""
                    className="flex min-w-0 items-baseline gap-2"
                  >
                    <span className="min-w-0 truncate font-medium">{item.name}</span>
                    {item.site && (
                      <span className="min-w-0 truncate text-muted-foreground">{item.site}</span>
                    )}
                    {item.duplicate && (
                      <span className="ml-auto shrink-0 text-muted-foreground">
                        {VAULT.importing.duplicate}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </ScrollArea>
          )}
          {parsed.problems.length > 0 && (
            <div className="grid gap-1">
              <p className="text-destructive">{VAULT.importing.problems(parsed.problems.length)}</p>
              <ul className="grid max-h-40 gap-0.5 overflow-auto text-muted-foreground text-xs">
                {parsed.problems.slice(0, PROBLEMS_SHOWN).map((p) => (
                  <li key={`${p.line}-${p.reason}`}>
                    {VAULT.importing.at(p.line, entriesLines)}: {p.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-target`}>{VAULT.importing.target}</Label>
            <Select value={target} onValueChange={setTarget}>
              <SelectTrigger id={`${id}-target`}>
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
        </div>
      )}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
          {VAULT.importing.cancel}
        </Button>
        <Button
          type="button"
          disabled={!preview || preview.add.length === 0 || working !== null}
          onClick={() => void run()}
          data-vault-import-submit=""
        >
          {working
            ? VAULT.importing.working(working.done, working.all)
            : VAULT.importing.submit(preview?.add.length ?? 0)}
        </Button>
      </DialogFooter>
    </div>
  );
}

// ------------------------------------------------------------------------------- export

/** Hands a text to the browser as a download, and lets go of it soon after. */
function download(name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function ExportDialog({
  open,
  onOpenChange,
  onClosed,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onClosed: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" data-vault-export-dialog="">
        <DialogHeader>
          <DialogTitle>{VAULT.exporting.title}</DialogTitle>
          <DialogDescription>{VAULT.exporting.body}</DialogDescription>
        </DialogHeader>
        {open && <ExportForm onOpenChange={onOpenChange} onClosed={onClosed} />}
      </DialogContent>
    </Dialog>
  );
}

function ExportForm({
  onOpenChange,
  onClosed,
}: {
  onOpenChange: (open: boolean) => void;
  onClosed: () => void;
}) {
  const id = useId();
  const [kind, setKind] = useState<'vitrine' | 'csv'>('vitrine');
  const [master, setMaster] = useState('');
  const [filePassword, setFilePassword] = useState('');
  const [again, setAgain] = useState('');
  const [masterProblem, setMasterProblem] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [working, setWorking] = useState(false);
  const problem = !master
    ? VAULT.exporting.master
    : kind === 'vitrine'
      ? newPasswordProblem(filePassword, again)
      : null;

  const run = async () => {
    setWorking(true);
    setMasterProblem(null);
    try {
      const answer = await vaultCalls.exportVault(
        kind === 'vitrine'
          ? { password: master, format: 'vitrine', filePassword }
          : { password: master, format: 'csv' },
      );
      const at = new Date();
      if (kind === 'vitrine') {
        download(exportFileName('vitrine', at), answer.file ?? '', 'application/json');
      } else {
        download(exportFileName('csv', at), exportCsv(answer.entries ?? []), 'text/csv');
      }
      setMaster('');
      setFilePassword('');
      setAgain('');
      toast.success(VAULT.exporting.done(answer.count));
      onOpenChange(false);
    } catch (error) {
      const said = proofProblem(error);
      if (said) setMasterProblem(said);
      else if (closedVault(error)) onClosed();
      else toastFailure(VAULT.failed.export, error);
    } finally {
      setWorking(false);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (problem || working) return;
    if (kind === 'csv') setConfirming(true);
    else void run();
  };

  return (
    <form className="grid gap-4" onSubmit={submit}>
      <div className="grid gap-1.5">
        <Label>{VAULT.exporting.kind}</Label>
        <ToggleGroup
          type="single"
          variant="outline"
          value={kind}
          onValueChange={(v) => {
            if (v === 'vitrine' || v === 'csv') setKind(v);
          }}
        >
          <ToggleGroupItem value="vitrine">{VAULT.exporting.vitrine}</ToggleGroupItem>
          <ToggleGroupItem value="csv">{VAULT.exporting.csv}</ToggleGroupItem>
        </ToggleGroup>
        <p className="text-muted-foreground text-xs">
          {kind === 'vitrine' ? VAULT.exporting.vitrineHint : VAULT.exporting.csvHint}
        </p>
      </div>
      <MasterField
        id={`${id}-master`}
        label={VAULT.exporting.master}
        value={master}
        onChange={(v) => {
          setMaster(v);
          setMasterProblem(null);
        }}
        problem={masterProblem}
      />
      {kind === 'vitrine' && (
        <NewPasswordFields
          password={filePassword}
          again={again}
          onPassword={setFilePassword}
          onAgain={setAgain}
          labels={{
            password: VAULT.exporting.filePassword,
            again: VAULT.exporting.filePasswordAgain,
          }}
        />
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
          {VAULT.exporting.cancel}
        </Button>
        <Button
          type="submit"
          variant={kind === 'csv' ? 'destructive' : 'default'}
          disabled={problem !== null || working}
        >
          {working ? VAULT.exporting.working : VAULT.exporting.submit}
        </Button>
      </DialogFooter>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{VAULT.exporting.plainTitle}</AlertDialogTitle>
            <AlertDialogDescription>{VAULT.exporting.plainBody}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{VAULT.exporting.cancel}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setConfirming(false);
                void run();
              }}
            >
              {VAULT.exporting.plainConfirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  );
}

// --------------------------------------------------------------------- a new recovery key

export function RecoveryKeyDialog({
  open,
  onOpenChange,
  onMade,
  onClosed,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The new key, to show once (the page's recovery key view), and the status. */
  onMade: (recoveryKey: string, status: VaultStatus) => void;
  onClosed: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" data-vault-recovery-dialog="">
        <DialogHeader>
          <DialogTitle>{VAULT.newKey.title}</DialogTitle>
          <DialogDescription>{VAULT.newKey.body}</DialogDescription>
        </DialogHeader>
        {open && <RecoveryForm onOpenChange={onOpenChange} onMade={onMade} onClosed={onClosed} />}
      </DialogContent>
    </Dialog>
  );
}

function RecoveryForm({
  onOpenChange,
  onMade,
  onClosed,
}: {
  onOpenChange: (open: boolean) => void;
  onMade: (recoveryKey: string, status: VaultStatus) => void;
  onClosed: () => void;
}) {
  const id = useId();
  const [master, setMaster] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [working, setWorking] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!master || working) return;
    setWorking(true);
    setProblem(null);
    try {
      const answer = await vaultCalls.newRecoveryKey(master);
      setMaster('');
      onOpenChange(false);
      onMade(answer.recoveryKey, answer.status);
    } catch (error) {
      const said = proofProblem(error);
      if (said) setProblem(said);
      else if (closedVault(error)) onClosed();
      else toastFailure(VAULT.failed.recoveryKey, error);
    } finally {
      setWorking(false);
    }
  };

  return (
    <form className="grid gap-4" onSubmit={submit}>
      <MasterField
        id={`${id}-master`}
        label={VAULT.newKey.master}
        value={master}
        onChange={(v) => {
          setMaster(v);
          setProblem(null);
        }}
        problem={problem}
      />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
          {VAULT.newKey.cancel}
        </Button>
        <Button type="submit" disabled={!master || working}>
          {working ? VAULT.newKey.working : VAULT.newKey.submit}
        </Button>
      </DialogFooter>
    </form>
  );
}
