// The Vault page (docs/vault.md, "The page"; docs/web.md, routes): off, first time, locked, or
// open. Open: the vaults as tabs (Global first, then each project's), the entries with search, an
// entry's sheet, New entry and Edit in a dialog, Lock now, Change master password, the record,
// Import entries, Export the vault and New recovery key (vault-move.tsx); Add mailbox, a
// mailbox's Edit and Test (mailbox-dialog.tsx, docs/mail.md "The owner's side").
//
// What a secret may live in: a revealed value and a 2FA code in the entry sheet's state, what is
// typed in each form's state, the recovery key in this page's state until "I have stored it". The
// query cache holds only what has no value (the status; under VAULT_OPEN_KEY the vaults, the
// entries' summaries and the record), and VAULT_OPEN_KEY is removed on lock, on an idle lock or a
// 403/423 noticed, and on leaving the page. Nothing goes in the address but `new` (New entry open)
// and `open` (which of Import, Export, New recovery key and Add mailbox is open).
import { clockText } from '@shared/time-format';
import type { VaultEntrySummary, VaultStatus, VaultStatusResponse } from '@shared/types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import {
  ArrowDownToLine,
  Copy,
  History,
  KeyRound,
  Lock,
  Mail,
  MoreHorizontal,
  PlugZap,
  Plus,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { projectsQuery, settingsQuery } from '@/api/queries';
import {
  closedVault,
  forgetOpenVault,
  refreshOpenVault,
  VAULT_STATUS_KEY,
  vaultCalls,
  vaultEntriesQuery,
  vaultStatusQuery,
  vaultsQuery,
} from '@/api/vault';
import { EmptyLine } from '@/components/empty-state';
import { PageFrame, PageTitle } from '@/components/page-frame';
import { GROUP, GROUP_NOTE } from '@/components/page-group';
import { MenuEntries, MoreButton, RowMenu, useRowMenu } from '@/components/row-menu';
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toastFailure } from '@/features/errors/toast-failure';
import { isPairedDevice } from '@/features/remote/caller';
import { useShortcuts } from '@/features/shortcuts/registry';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { language, timePrefsNow } from '@/lib/format';
import { whenLabel } from '@/lib/format-when';
import { ROW_MENU } from '@/lib/glossary-menus';
import { REMOTE } from '@/lib/glossary-remote';
import {
  ADD_MAILBOX,
  ENTRY_ACTIONS,
  NEW_ENTRY,
  VAULT,
  VAULT_PAGE,
  type VaultEntryAction,
} from '@/lib/glossary-vault';
import { mailboxScope, testText } from '@/lib/mailbox';
import type { VaultDialog } from '@/lib/route-search';
import { cn } from '@/lib/utils';
import {
  entryButtons,
  entryMenu,
  type ProjectName,
  type RevealKey,
  revealRequest,
  searchEntries,
  sortEntries,
  sortVaults,
  vaultLabel,
  vaultRow,
  vaultScope,
} from '@/lib/vault';
import { EntryDialog } from './entry-dialog';
import { EntrySheet } from './entry-sheet';
import { MailboxDialog, MailboxesOff } from './mailbox-dialog';
import { ChangePasswordDialog, NewVaultDialog } from './vault-dialogs';
import { VaultLocked, VaultOff, VaultRecovery, VaultSetup } from './vault-gate';
import { ExportDialog, ImportDialog, RecoveryKeyDialog } from './vault-move';
import { dismissVaultToasts, vaultToast } from './vault-toast';
import { VaultUsesSheet } from './vault-uses';
import { VaultwardenPart } from './vaultwarden-part';

const ICONS = {
  open: KeyRound,
  copyUsername: Copy,
  copyPassword: Copy,
  copyCode: Copy,
  uses: History,
  test: PlugZap,
  delete: Trash2,
} satisfies Partial<Record<VaultEntryAction, unknown>>;

function Frame({
  about = true,
  actions,
  children,
}: {
  /** What the vault is, said until it is open. */
  about?: boolean;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <PageFrame crumb={VAULT_PAGE} underBoard={false} ground="grouped" actions={actions}>
      <PageTitle>{VAULT_PAGE}</PageTitle>
      {about && <p className="max-w-[70ch] px-3 text-muted-foreground">{VAULT.description}</p>}
      {children}
    </PageFrame>
  );
}

export function VaultPage() {
  useDocumentTitle(VAULT_PAGE);
  const queryClient = useQueryClient();
  const settings = useQuery(settingsQuery);
  const on = settings.data?.settings.vault === true;
  const status = useQuery({ ...vaultStatusQuery, enabled: on && !isPairedDevice() });
  const [recoveryKey, setRecoveryKey] = useState<string | null>(null);
  const [lockedItself, setLockedItself] = useState(false);
  const unlocked = status.data?.status.unlocked === true;
  const wasUnlocked = useRef(false);

  const setStatus = useCallback(
    (next: VaultStatus) =>
      queryClient.setQueryData<VaultStatusResponse>(VAULT_STATUS_KEY, { status: next }),
    [queryClient],
  );

  // Locked by anything but Lock now (idle, sleep, the setting, another tab): say so. Locked for
  // any reason: forget what the open vault answered.
  useEffect(() => {
    if (unlocked) {
      wasUnlocked.current = true;
      setLockedItself(false);
      return;
    }
    if (wasUnlocked.current) setLockedItself(true);
    wasUnlocked.current = false;
    forgetOpenVault(queryClient);
    dismissVaultToasts();
  }, [unlocked, queryClient]);

  // Leaving the page forgets it too; every component's state goes with it.
  useEffect(() => () => forgetOpenVault(queryClient), [queryClient]);

  /** A call was refused as locked (423) or off (403): the page drops to Locked and asks again. */
  const closed = useCallback(() => {
    const was = queryClient.getQueryData<VaultStatusResponse>(VAULT_STATUS_KEY)?.status;
    forgetOpenVault(
      queryClient,
      was ? { ...was, unlocked: false, unlockedBy: null, lockAt: null } : undefined,
    );
    void queryClient.invalidateQueries({ queryKey: VAULT_STATUS_KEY });
    void queryClient.invalidateQueries({ queryKey: settingsQuery.queryKey });
  }, [queryClient]);

  // The status itself refused (the setting went off under the page): read the settings again.
  useEffect(() => {
    if (closedVault(status.error))
      void queryClient.invalidateQueries({ queryKey: settingsQuery.queryKey });
  }, [status.error, queryClient]);

  const lockNow = useCallback(async () => {
    wasUnlocked.current = false;
    try {
      const answer = await vaultCalls.lock();
      forgetOpenVault(queryClient, answer.status);
      toast.success(VAULT.toast.locked);
    } catch (error) {
      if (closedVault(error)) closed();
      else toastFailure(VAULT.failed.lock, error);
    }
  }, [queryClient, closed]);

  if (isPairedDevice())
    return (
      <Frame>
        <p className="mt-3 px-3 text-muted-foreground text-sm">{REMOTE.vaultOnMac}</p>
      </Frame>
    );
  if (settings.isPending) return <Frame>{null}</Frame>;
  if (!on)
    return (
      <Frame>
        <VaultOff />
      </Frame>
    );
  if (recoveryKey)
    return (
      <Frame>
        <VaultRecovery recoveryKey={recoveryKey} onGo={() => setRecoveryKey(null)} />
      </Frame>
    );
  if (status.error)
    return (
      <Frame>
        <p className="mt-3 px-3 text-destructive text-sm" role="alert">
          {VAULT.failed.load}: {status.error.message}
        </p>
      </Frame>
    );
  if (!status.data) return <Frame>{null}</Frame>;
  const s = status.data.status;
  if (!s.setUp)
    return (
      <Frame>
        <VaultSetup
          onDone={(key, next) => {
            setRecoveryKey(key);
            setStatus(next);
          }}
        />
      </Frame>
    );
  if (!s.unlocked)
    return (
      <Frame>
        <VaultLocked
          lockedItself={lockedItself}
          changedOnDisk={s.changedOnDisk === true}
          onUnlocked={setStatus}
        />
      </Frame>
    );
  return (
    <VaultOpen
      status={s}
      onStatus={setStatus}
      onLockNow={lockNow}
      onClosed={closed}
      onRecoveryKey={(key, next) => {
        setRecoveryKey(key);
        setStatus(next);
      }}
    />
  );
}

const copyToClipboard = (text: string, what: string) =>
  navigator.clipboard.writeText(text).then(
    () => toast.success(VAULT.entry.copied(what)),
    (error: unknown) => toastFailure(VAULT.failed.copy, error),
  );

function VaultOpen({
  status,
  onStatus,
  onLockNow,
  onClosed,
  onRecoveryKey,
}: {
  status: VaultStatus;
  onStatus: (status: VaultStatus) => void;
  onLockNow: () => Promise<void>;
  onClosed: () => void;
  /** A new recovery key, shown once by the page as after setup. */
  onRecoveryKey: (recoveryKey: string, status: VaultStatus) => void;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate({ from: '/vault' });
  const search = useSearch({ from: '/vault' });
  const vaultsAnswer = useQuery(vaultsQuery);
  const entriesAnswer = useQuery(vaultEntriesQuery);
  const projects = useQuery(projectsQuery).data?.projects;
  const projectName: ProjectName = useCallback(
    (id) => projects?.find((p) => p.id === id)?.name ?? null,
    [projects],
  );

  const vaults = sortVaults(vaultsAnswer.data?.vaults ?? [], projectName);
  const labels = vaults.map((v) => ({ id: v.id, label: vaultLabel(v, projectName) }));
  const labelOf = (id: string) => labels.find((v) => v.id === id)?.label ?? '';
  const [vaultId, setVaultId] = useState<string | null>(null);
  const current = vaults.find((v) => v.id === vaultId) ?? vaults[0];
  const [q, setQ] = useState('');
  const all = entriesAnswer.data?.entries ?? [];
  const inVault = sortEntries(all.filter((e) => e.vaultId === current?.id));
  const shown = searchEntries(inVault, q);

  const [openId, setOpenId] = useState<string | null>(null);
  const opened = all.find((e) => e.id === openId) ?? null;
  const [editing, setEditing] = useState<VaultEntrySummary | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [deleting, setDeleting] = useState<VaultEntrySummary | null>(null);
  /** The mailbox whose Edit is open; Add mailbox opens through `dialog`. */
  const [mailboxEditing, setMailboxEditing] = useState<VaultEntrySummary | null>(null);
  const [deletingVault, setDeletingVault] = useState(false);
  const [usesOpen, setUsesOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [newVaultOpen, setNewVaultOpen] = useState(false);
  /** Import, Export or New recovery key: opened here, or by the address (the palette's). */
  const [dialog, setDialog] = useState<VaultDialog | null>(null);
  const shownDialog = dialog ?? search.open ?? null;
  const openDialog = (d: VaultDialog) => setDialog(d);
  const dialogChange = (d: VaultDialog) => (open: boolean) => {
    if (open) {
      setDialog(d);
      return;
    }
    setDialog(null);
    if (search.open)
      void navigate({ search: (prev) => ({ ...prev, open: undefined }), replace: true });
  };
  const menu = useRowMenu<VaultEntrySummary>((a, b) => a.id === b.id);

  useEffect(() => {
    if (closedVault(vaultsAnswer.error) || closedVault(entriesAnswer.error)) onClosed();
  }, [vaultsAnswer.error, entriesAnswer.error, onClosed]);

  const formShown = formOpen || search.new === true;
  const openNew = () => {
    setEditing(null);
    void navigate({ search: (prev) => ({ ...prev, new: true }) });
  };
  const closeForm = () => {
    setFormOpen(false);
    if (search.new)
      void navigate({ search: (prev) => ({ ...prev, new: undefined }), replace: true });
  };

  useShortcuts('vault', {
    'vault.new': openNew,
    'vault.newMailbox': () => openDialog('mailbox'),
    'vault.lock': () => void onLockNow(),
    'vault.import': () => openDialog('import'),
    'vault.export': () => openDialog('export'),
  });

  const refresh = () => void refreshOpenVault(queryClient);
  const fail = (what: string, error: unknown) => {
    if (closedVault(error)) onClosed();
    else toastFailure(what, error);
  };

  /** A value copied without showing it: asked once, written to the clipboard, not kept. */
  const copySecret = async (e: VaultEntrySummary, key: RevealKey, what: string) => {
    try {
      const answer = await vaultCalls.reveal(e.id, revealRequest(key));
      await copyToClipboard(answer.value, what);
    } catch (error) {
      fail(VAULT.failed.reveal, error);
    }
  };
  const copyCode = async (e: VaultEntrySummary) => {
    try {
      const answer = await vaultCalls.code(e.id);
      await copyToClipboard(answer.code, VAULT.entry.code);
    } catch (error) {
      fail(VAULT.failed.code, error);
    }
  };
  const move = async (e: VaultEntrySummary, to: string) => {
    try {
      await vaultCalls.changeEntry(e.id, { vaultId: to });
      vaultToast(VAULT.toast.moved(e.name, labelOf(to)));
      refresh();
    } catch (error) {
      fail(VAULT.failed.move, error);
    }
  };
  const remove = async (e: VaultEntrySummary) => {
    try {
      await vaultCalls.deleteEntry(e.id);
      vaultToast(VAULT.toast.deleted(e.name));
      if (openId === e.id) setOpenId(null);
      refresh();
    } catch (error) {
      fail(VAULT.failed.remove, error);
    }
  };
  /** A row's Test: its answer in a toast, the record of the sheet asked again. */
  const testMailbox = async (e: VaultEntrySummary) => {
    try {
      const answer = await vaultCalls.testEntry(e.id);
      const server = e.mailbox ?? null;
      const text = `${e.name}: ${testText(answer, server, (ms) => whenLabel(ms, Date.now()))}`;
      if (answer.reached) vaultToast(text);
      else toast.error(text);
    } catch (error) {
      fail(VAULT.failed.test, error);
    }
  };
  const removeVault = async () => {
    if (!current || current.global) return;
    try {
      await vaultCalls.deleteVault(current.id);
      vaultToast(VAULT.toast.vaultDeleted(labelOf(current.id)));
      setVaultId(null);
      refresh();
    } catch (error) {
      fail(VAULT.failed.vault, error);
    }
  };

  /** Every action on an entry: its row's buttons and menu, its sheet's buttons. */
  const act = (e: VaultEntrySummary, action: VaultEntryAction, arg?: string) => {
    switch (action) {
      case 'open':
      case 'uses':
        setOpenId(e.id);
        return;
      case 'copyUsername':
        if (e.username) void copyToClipboard(e.username, VAULT.entry.username);
        return;
      case 'copyPassword':
        void copySecret(e, 'password', VAULT.entry.password);
        return;
      case 'copyCode':
        void copyCode(e);
        return;
      case 'edit':
        setOpenId(null);
        if (e.kind === 'mailbox') {
          setMailboxEditing(e);
          return;
        }
        setEditing(e);
        setFormOpen(true);
        return;
      case 'test':
        void testMailbox(e);
        return;
      case 'move':
        if (arg) void move(e, arg);
        return;
      case 'delete':
        setOpenId(null);
        setDeleting(e);
        return;
    }
  };

  const lockAt = status.lockAt ? clockText(status.lockAt, timePrefsNow(), language()) : null;
  const emptyVault = current !== undefined && !current.global && inVault.length === 0;

  return (
    <Frame
      about={false}
      actions={
        <div className="flex items-center gap-1.5">
          <Button size="sm" variant="outline" onClick={openNew}>
            <Plus aria-hidden="true" />
            {NEW_ENTRY}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="max-sm:hidden"
            onClick={() => openDialog('mailbox')}
          >
            <Mail aria-hidden="true" />
            {ADD_MAILBOX}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="max-sm:hidden"
            onClick={() => openDialog('import')}
          >
            <Upload aria-hidden="true" />
            {VAULT.header.import}
          </Button>
          <Button size="sm" variant="outline" onClick={() => void onLockNow()}>
            <Lock aria-hidden="true" />
            {VAULT.header.lock}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" variant="outline" aria-label={ROW_MENU.menuFor(VAULT_PAGE)}>
                <MoreHorizontal aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => openDialog('mailbox')}>
                <Mail aria-hidden="true" />
                {ADD_MAILBOX}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setUsesOpen(true)}>
                <History aria-hidden="true" />
                {VAULT.uses.ofVault}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setPasswordOpen(true)}>
                <KeyRound aria-hidden="true" />
                {VAULT.header.changePassword}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => openDialog('import')}>
                <Upload aria-hidden="true" />
                {VAULT.header.import}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => openDialog('export')}>
                <ArrowDownToLine aria-hidden="true" />
                {VAULT.header.export}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => openDialog('recovery')}>
                <KeyRound aria-hidden="true" />
                {VAULT.header.recoveryKey}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      }
    >
      {lockAt && (
        <p className={GROUP_NOTE} data-vault-locks-at="">
          {VAULT.header.locksAt(lockAt)}
        </p>
      )}
      {status.unlockedBy === 'recovery' && (
        <p className="card mt-2 flex max-w-[70ch] flex-wrap items-center gap-2 px-3 py-2 text-sm text-waiting-ink">
          {VAULT.header.byRecovery}
          <Button size="sm" variant="outline" onClick={() => setPasswordOpen(true)}>
            {VAULT.header.changePassword}
          </Button>
        </p>
      )}
      {all.some((e) => e.kind === 'mailbox') && (
        <div className="mt-3 max-w-[70ch]">
          <MailboxesOff />
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Tabs
          value={current?.id ?? ''}
          onValueChange={(v) => {
            setVaultId(v);
            setQ('');
          }}
        >
          <TabsList aria-label={VAULT.vaults.title} className="h-auto flex-wrap" data-vault-tabs="">
            {vaults.map((v) => (
              <TabsTrigger key={v.id} value={v.id} data-vault-tab={v.global ? 'global' : v.id}>
                {vaultLabel(v, projectName)}
                <span className="fact">{v.entries ?? 0}</span>
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <Button size="sm" variant="ghost" onClick={() => setNewVaultOpen(true)}>
          <Plus aria-hidden="true" />
          {VAULT.vaults.newVault}
        </Button>
      </div>
      {current && (
        <p className="mt-1 flex flex-wrap items-center gap-2 px-3 text-muted-foreground text-xs">
          {vaultScope(current, projectName)}
          {emptyVault && (
            <Button
              size="sm"
              variant="link"
              className="h-auto p-0"
              onClick={() => setDeletingVault(true)}
            >
              {VAULT.vaults.deleteVault}
            </Button>
          )}
        </p>
      )}
      <div className="relative mt-2 max-w-md">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={VAULT.list.search}
          aria-label={VAULT.list.search}
          className="pl-8"
          data-vault-search=""
        />
      </div>
      {entriesAnswer.error && !closedVault(entriesAnswer.error) ? (
        <p className="mt-3 px-3 text-destructive text-sm" role="alert">
          {VAULT.failed.load}: {entriesAnswer.error.message}
        </p>
      ) : entriesAnswer.isPending ? null : inVault.length === 0 ? (
        <EmptyLine className="mt-2">{VAULT.list.empty}</EmptyLine>
      ) : shown.length === 0 ? (
        <EmptyLine className="mt-2">{VAULT.list.noMatch(q.trim())}</EmptyLine>
      ) : (
        <>
          <p className={cn(GROUP_NOTE, 'mt-3')} data-vault-count="">
            {VAULT.list.count(shown.length, inVault.length)}
          </p>
          <ul
            className={cn(GROUP, 'mt-1')}
            aria-label={labelOf(current?.id ?? '')}
            data-vault-entries=""
          >
            {shown.map((e) => {
              const row = vaultRow(e, vaults, projectName);
              return (
                <li
                  key={e.id}
                  data-vault-row={e.id}
                  className="group/row flex min-h-(--row-two-h) flex-wrap items-center gap-x-3 gap-y-1 rounded-sm px-2 py-1 hover:bg-fill"
                  {...menu.triggers(e)}
                >
                  <div className="min-w-0 flex-1">
                    <Button
                      variant="link"
                      className="h-auto p-0 font-normal text-foreground text-sm"
                      onClick={() => act(e, 'open')}
                    >
                      {row.name}
                    </Button>
                    {(row.site || row.username) && (
                      <p className="flex flex-wrap gap-x-2 text-muted-foreground text-xs">
                        {row.site && <span className="break-all">{row.site}</span>}
                        {row.site && row.username && <span aria-hidden="true">·</span>}
                        {row.username && <span className="break-all">{row.username}</span>}
                      </p>
                    )}
                  </div>
                  {row.mailbox && (
                    <span
                      className="inline-flex items-center gap-1 text-muted-foreground text-xs"
                      data-vault-kind="mailbox"
                    >
                      <Mail aria-hidden="true" className="size-3.5" />
                      {VAULT.mailbox.kind}
                    </span>
                  )}
                  {row.has2fa && (
                    <span className="text-muted-foreground text-xs" data-vault-has-2fa="">
                      {VAULT.list.has2fa}
                    </span>
                  )}
                  <div className="flex items-center gap-1">
                    {entryButtons(e).map((action) => (
                      <Button
                        key={action}
                        size="sm"
                        variant="outline"
                        onClick={(event) => {
                          event.stopPropagation();
                          act(e, action);
                        }}
                      >
                        {action === 'test' ? (
                          <PlugZap aria-hidden="true" />
                        ) : (
                          <Copy aria-hidden="true" />
                        )}
                        {ENTRY_ACTIONS[action]}
                      </Button>
                    ))}
                    <MoreButton
                      name={e.name}
                      expanded={menu.isOpenFor(e)}
                      onOpen={(button) => menu.openAt(e, button, 'button')}
                      className="pointer-coarse:size-11"
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
      <VaultwardenPart projects={projects ?? []} onClosed={onClosed} />
      <RowMenu menu={menu} label={(e) => ROW_MENU.menuFor(e.name)}>
        {(e) => (
          <MenuEntries<VaultEntryAction>
            entries={entryMenu(e, labels)}
            run={(action, arg) => act(e, action, arg)}
            icons={ICONS}
          />
        )}
      </RowMenu>
      <EntrySheet
        entry={opened}
        vaultName={opened ? labelOf(opened.vaultId) : ''}
        others={labels.filter((v) => v.id !== opened?.vaultId)}
        act={act}
        onClosed={onClosed}
        onOpenChange={(open) => !open && setOpenId(null)}
      />
      <EntryDialog
        open={formShown}
        editing={formOpen ? editing : null}
        vaults={labels}
        vaultId={current?.id ?? ''}
        onOpenChange={(open) => (open ? undefined : closeForm())}
        onSaved={(entry, added) => {
          vaultToast(added ? VAULT.toast.added(entry.name) : VAULT.toast.saved(entry.name));
          refresh();
        }}
        onClosed={onClosed}
      />
      <MailboxDialog
        open={shownDialog === 'mailbox' || mailboxEditing !== null}
        editing={mailboxEditing}
        vaults={vaults.map((v) => ({
          id: v.id,
          label: vaultLabel(v, projectName),
          scope: mailboxScope(v, projectName),
        }))}
        vaultId={current?.id ?? ''}
        onOpenChange={(open) => {
          if (open) return;
          setMailboxEditing(null);
          dialogChange('mailbox')(false);
        }}
        onSaved={(entry, added) => {
          vaultToast(added ? VAULT.toast.added(entry.name) : VAULT.toast.saved(entry.name));
          refresh();
        }}
        onClosed={onClosed}
      />
      <ChangePasswordDialog
        open={passwordOpen}
        onOpenChange={setPasswordOpen}
        onStatus={onStatus}
        onClosed={onClosed}
      />
      <NewVaultDialog
        open={newVaultOpen}
        onOpenChange={setNewVaultOpen}
        onMade={(v) => {
          setVaultId(v.id);
          refresh();
        }}
        onClosed={onClosed}
      />
      <VaultUsesSheet open={usesOpen} onOpenChange={setUsesOpen} onClosed={onClosed} />
      <ImportDialog
        open={shownDialog === 'import'}
        onOpenChange={dialogChange('import')}
        vaults={labels}
        vaultId={current?.id ?? ''}
        entries={all}
        onImported={refresh}
        onClosed={onClosed}
      />
      <ExportDialog
        open={shownDialog === 'export'}
        onOpenChange={dialogChange('export')}
        onClosed={onClosed}
      />
      <RecoveryKeyDialog
        open={shownDialog === 'recovery'}
        onOpenChange={dialogChange('recovery')}
        onMade={onRecoveryKey}
        onClosed={onClosed}
      />
      <AlertDialog open={deleting !== null} onOpenChange={(open) => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{VAULT.remove.title(deleting?.name ?? '')}</AlertDialogTitle>
            <AlertDialogDescription>{VAULT.remove.body}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{VAULT.remove.cancel}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (deleting) void remove(deleting);
                setDeleting(null);
              }}
            >
              {VAULT.remove.confirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={deletingVault} onOpenChange={setDeletingVault}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {VAULT.vaults.deleteTitle(labelOf(current?.id ?? ''))}
            </AlertDialogTitle>
            <AlertDialogDescription>{VAULT.vaults.deleteBody}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{VAULT.remove.cancel}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                void removeVault();
                setDeletingVault(false);
              }}
            >
              {VAULT.vaults.deleteConfirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Frame>
  );
}
