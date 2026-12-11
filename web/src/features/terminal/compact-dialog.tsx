// Compact from a session's menu (docs/compaction.md, "From a session's menu"): an optional one-line
// focus, then `/compact <focus>` typed into the session now, through the daemon's prompt call.
// Enter compacts, Esc leaves.
import type { HostedSession } from '@shared/types';
import { useId, useState } from 'react';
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
import { COMPACT_NOW } from '@/lib/glossary-terminal';
import { hostedTitle } from '@/lib/hosted';

export function CompactDialog({
  session,
  onOpenChange,
  onCompact,
}: {
  /** The session to compact; null: closed. */
  session: HostedSession | null;
  onOpenChange: (open: boolean) => void;
  /** Compact it with this focus (empty for none): the page does it, with its toast. */
  onCompact: (session: HostedSession, focus: string) => void;
}) {
  const [focus, setFocus] = useState('');
  const [shown, setShown] = useState<string | null>(null);
  const field = useId();
  const hint = useId();
  // Each opening starts empty.
  if ((session?.id ?? null) !== shown) {
    setShown(session?.id ?? null);
    setFocus('');
  }
  const submit = () => {
    if (!session) return;
    onCompact(session, focus.replace(/\s+/g, ' ').trim());
  };
  return (
    <Dialog open={session !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{session ? COMPACT_NOW.title(hostedTitle(session)) : ''}</DialogTitle>
          <DialogDescription>{COMPACT_NOW.body}</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <Label htmlFor={field}>{COMPACT_NOW.focus}</Label>
          <Input
            id={field}
            value={focus}
            maxLength={500}
            autoComplete="off"
            aria-describedby={hint}
            placeholder={COMPACT_NOW.focusPlaceholder}
            onChange={(event) => setFocus(event.target.value)}
          />
          <p id={hint} className="text-muted-foreground text-xs">
            {COMPACT_NOW.focusHint}
          </p>
          <DialogFooter className="mt-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {COMPACT_NOW.cancel}
            </Button>
            <Button type="submit">{COMPACT_NOW.start}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
