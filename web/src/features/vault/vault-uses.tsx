// The record of uses (docs/vault.md, "The record"): when, who (this page, a session with a link
// to it, Vitrine), what was done, which entry and which field; never a value. One entry's in its
// sheet, the whole vault's in a sheet of its own.
import type { VaultAct } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useEffect } from 'react';
import { closedVault, vaultUsesQuery } from '@/api/vault';
import { Badge } from '@/components/ui/badge';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { useNow } from '@/hooks/use-now';
import { whenLabel } from '@/lib/format-when';
import { VAULT, VAULT_PAGE } from '@/lib/glossary-vault';
import { recordLine } from '@/lib/vault';

export function UsesList({
  entryId,
  acts,
  onClosed,
}: {
  /** One entry's uses; null for the whole vault's. */
  entryId: string | null;
  /** Only these acts (a mailbox's sheet: its mail reads); all when absent. */
  acts?: readonly VaultAct[];
  /** The vault locked or went off under the page. */
  onClosed: () => void;
}) {
  const { data, error, isPending } = useQuery(vaultUsesQuery(entryId));
  const now = useNow();
  useEffect(() => {
    if (closedVault(error)) onClosed();
  }, [error, onClosed]);
  if (isPending) return null;
  if (error && !closedVault(error))
    return (
      <p className="text-destructive text-sm" role="alert">
        {VAULT.failed.load}: {error.message}
      </p>
    );
  const lines = (data?.uses ?? [])
    .filter((u) => !acts || acts.includes(u.act))
    .map((u) => recordLine(u, { when: (ms) => whenLabel(ms, now) }));
  if (lines.length === 0)
    return <p className="text-muted-foreground text-sm">{VAULT.uses.empty}</p>;
  return (
    <ol className="grid" aria-label={VAULT.uses.title} data-vault-uses={entryId ?? 'all'}>
      {lines.map((line) => (
        <li
          key={line.id}
          className="grid gap-0.5 border-b py-2 text-sm last:border-b-0"
          data-vault-use=""
        >
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-medium">{line.act}</span>
            {entryId === null && line.entry && <span>{line.entry}</span>}
            {line.detail && <span className="text-muted-foreground">{line.detail}</span>}
            {line.refused && <Badge variant="destructive">{VAULT.uses.refused}</Badge>}
          </div>
          <p className="flex flex-wrap gap-x-2 text-muted-foreground text-xs">
            <span>{line.when}</span>
            <span aria-hidden="true">·</span>
            {line.sessionId ? (
              <Link
                to="/s/$id"
                params={{ id: line.sessionId }}
                className="text-foreground underline underline-offset-2"
              >
                {line.who}
              </Link>
            ) : (
              <span>{line.who}</span>
            )}
          </p>
        </li>
      ))}
    </ol>
  );
}

/** The whole vault's record, in a side sheet. */
export function VaultUsesSheet({
  open,
  onOpenChange,
  onClosed,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onClosed: () => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full gap-0 sm:max-w-lg" data-vault-uses-sheet="">
        <SheetHeader>
          <SheetTitle>{VAULT.uses.ofVault}</SheetTitle>
          <SheetDescription className="sr-only">{VAULT_PAGE}</SheetDescription>
        </SheetHeader>
        <div className="overflow-y-auto px-4 pb-4">
          {open && <UsesList entryId={null} onClosed={onClosed} />}
        </div>
      </SheetContent>
    </Sheet>
  );
}
