// One worktree (docs/worktrees.md): its word with the reason, what is known of it, and Remove. What
// goes with it is listed by name and ticked piece by piece; one that is in use, or could not be
// read, says so in place of Remove. The server reads it once more and refuses what is not as shown.
import { WORKTREE_LOSSES, type WorktreeLoss, type WorktreeRemoved } from '@shared/types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type ReactNode, useId, useState } from 'react';
import { toast } from 'sonner';
import { removeWorktree, undoRemoval, WORKTREES_KEY, worktreeSizeQuery } from '@/api/worktrees';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { toastFailure } from '@/features/errors/toast-failure';
import { onlyOnMac } from '@/features/remote/caller';
import { OnMac } from '@/features/remote/on-mac';
import { ago, bytes } from '@/lib/format';
import { WORKTREES } from '@/lib/glossary-worktrees';
import {
  branchMayGo,
  lossCount,
  lossList,
  mayRemove,
  type TreeLine,
  treeWords,
} from '@/lib/worktrees';

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 py-1">
      <dt className="text-muted-foreground">{name}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

/** A tick with its name, a line under it and, for a loss, everything that goes, by name. */
function Tick({
  checked,
  onChange,
  title,
  note,
  children,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  title: string;
  note: string;
  children?: ReactNode;
}) {
  const id = useId();
  return (
    <div className="grid grid-cols-[1rem_minmax(0,1fr)] gap-x-2.5 px-3 py-2.5">
      <Checkbox
        id={id}
        className="mt-0.5"
        checked={checked}
        onCheckedChange={(next) => onChange(next === true)}
        aria-describedby={`${id}-note`}
      />
      <div className="min-w-0">
        <Label htmlFor={id} className="font-normal text-sm leading-5">
          {title}
        </Label>
        <p id={`${id}-note`} className="text-muted-foreground text-xs">
          {note}
        </p>
        {children}
      </div>
    </div>
  );
}

export function WorktreeDialog({
  line: { checkout, tree },
  now,
  onClose,
}: {
  line: TreeLine;
  now: number;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const size = useQuery(worktreeSizeQuery(checkout.project.id, tree.path));
  const [ticked, setTicked] = useState<ReadonlySet<WorktreeLoss>>(new Set());
  const [branchToo, setBranchToo] = useState(false);
  const [busy, setBusy] = useState(false);
  const away = onlyOnMac();

  const again = () => queryClient.invalidateQueries({ queryKey: WORKTREES_KEY });
  const undo = async (row: WorktreeRemoved) => {
    try {
      await undoRemoval(row.id);
      toast.success(WORKTREES.undone(row.name), { description: WORKTREES.undoneNote });
    } catch (error) {
      toastFailure(WORKTREES.undoFailed, error);
    }
    void again();
  };
  const remove = async () => {
    setBusy(true);
    try {
      const done = await removeWorktree({
        project: checkout.project.id,
        path: tree.path,
        mark: tree.mark,
        giveUp: [...ticked],
        deleteBranch: branchToo,
      });
      const { undo: row } = done;
      toast.success(
        WORKTREES.removed(tree.name, done.freed === null ? null : bytes(done.freed)),
        row ? { action: { label: WORKTREES.undo, onClick: () => void undo(row) } } : {},
      );
      onClose();
    } catch (error) {
      toastFailure(WORKTREES.removeFailed, error);
    } finally {
      setBusy(false);
      void again();
    }
  };

  const counted = size.data;
  const losses = WORKTREE_LOSSES.filter((loss) => tree.losses.includes(loss));
  const removable = tree.held === null && away === null;
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader className="text-left">
          <DialogTitle className="break-words">{tree.name}</DialogTitle>
          <DialogDescription className="break-words" data-worktree-word={tree.verdict ?? ''}>
            {treeWords(tree)}
          </DialogDescription>
        </DialogHeader>

        <dl className="text-sm">
          <Fact name={WORKTREES.branch}>{tree.branch ?? WORKTREES.noBranch}</Fact>
          <Fact name={WORKTREES.folder}>
            <span className="break-all font-mono text-xs">{tree.path}</span>
          </Fact>
          {checkout.base && (
            <Fact name={WORKTREES.against(checkout.base)}>
              {WORKTREES.commits(tree.ahead, tree.behind)}
            </Fact>
          )}
          {tree.pull && (
            <Fact name="">
              <a href={tree.pull.url} target="_blank" rel="noopener noreferrer">
                {WORKTREES.pull(tree.pull.number)}
              </a>
            </Fact>
          )}
          {tree.sessions.length > 0 && (
            <Fact name={WORKTREES.sessions}>
              <ul>
                {tree.sessions.map((session) => (
                  <li key={session.id} className="flex min-w-0 items-baseline gap-2">
                    <Link
                      to="/s/$id"
                      params={{ id: session.id }}
                      className="min-w-0 truncate text-foreground"
                    >
                      {session.title ?? session.id.slice(0, 8)}
                    </Link>
                    <span className="shrink-0 text-muted-foreground text-xs">
                      {WORKTREES.sessionState[session.state]}
                      {session.lastAt !== null && `, ${ago(session.lastAt, now)}`}
                    </span>
                  </li>
                ))}
              </ul>
              {tree.sessionCount > tree.sessions.length && (
                <span className="text-muted-foreground text-xs">
                  {WORKTREES.sessionsMore(tree.sessionCount - tree.sessions.length)}
                </span>
              )}
            </Fact>
          )}
          <Fact name={WORKTREES.size}>
            {counted
              ? counted.bytes === null
                ? WORKTREES.notCounted
                : bytes(counted.bytes)
              : size.error
                ? WORKTREES.notCounted
                : WORKTREES.counting}
            {counted && counted.builtBytes > 0 && (
              <span className="block text-muted-foreground text-xs">
                {WORKTREES.built(bytes(counted.builtBytes), counted.built)}
              </span>
            )}
          </Fact>
        </dl>
        {tree.stashes > 0 && (
          <p className="text-muted-foreground text-sm">{WORKTREES.stashes(tree.stashes)}</p>
        )}

        {removable && (losses.length > 0 || branchMayGo(tree)) && (
          <div>
            {losses.length > 0 && (
              <h3 className="mb-1 font-semibold text-muted-foreground text-xs">
                {WORKTREES.giveUp}
              </h3>
            )}
            <div className="card divide-y">
              {losses.map((loss) => {
                const list = lossList(tree, loss);
                const rest = lossCount(tree, loss) - list.length;
                return (
                  <Tick
                    key={loss}
                    checked={ticked.has(loss)}
                    onChange={(next) => {
                      const set = new Set(ticked);
                      if (next) set.add(loss);
                      else set.delete(loss);
                      setTicked(set);
                    }}
                    title={WORKTREES.loss[loss]}
                    note={WORKTREES.lossNote[loss](tree.branch)}
                  >
                    <ul
                      data-worktree-loss={loss}
                      className="mt-1 max-h-40 overflow-y-auto text-xs leading-5"
                    >
                      {list.map((x) => (
                        <li key={x.key} className="break-all">
                          {x.text}
                        </li>
                      ))}
                      {rest > 0 && (
                        <li className="text-muted-foreground">{WORKTREES.andMore(rest)}</li>
                      )}
                    </ul>
                  </Tick>
                );
              })}
              {branchMayGo(tree) && (
                <Tick
                  checked={branchToo}
                  onChange={setBranchToo}
                  title={WORKTREES.deleteBranch}
                  note={WORKTREES.deleteBranchNote}
                />
              )}
            </div>
          </div>
        )}
        {tree.held !== null ? (
          <p data-worktree-held="" className="text-sm">
            {tree.held}
          </p>
        ) : away !== null ? (
          <OnMac>{null}</OnMac>
        ) : (
          !branchToo && <p className="text-muted-foreground text-xs">{WORKTREES.branchKept}</p>
        )}

        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline" disabled={busy}>
              {removable ? WORKTREES.cancel : WORKTREES.close}
            </Button>
          </DialogClose>
          {removable && (
            <Button
              variant="destructive"
              disabled={busy || !mayRemove(tree, ticked)}
              onClick={() => void remove()}
            >
              {busy ? WORKTREES.removing : WORKTREES.remove}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
