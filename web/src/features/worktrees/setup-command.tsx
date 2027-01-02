// A project's setup command (docs/worktrees.md): one line under its worktrees, saved with a press.
// Vitrine shows it in New session and never runs it.
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useState } from 'react';
import { toast } from 'sonner';
import { saveSetup, WORKTREES_KEY } from '@/api/worktrees';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toastFailure } from '@/features/errors/toast-failure';
import { onlyOnMac } from '@/features/remote/caller';
import { WORKTREES } from '@/lib/glossary-worktrees';

export function SetupCommand({ project, saved }: { project: string; saved: string | null }) {
  const id = useId();
  const queryClient = useQueryClient();
  const [text, setText] = useState(saved ?? '');
  const [busy, setBusy] = useState(false);
  const away = onlyOnMac();
  useEffect(() => setText(saved ?? ''), [saved]);
  const save = async () => {
    setBusy(true);
    try {
      const { setup } = await saveSetup(project, text);
      toast.success(setup ? WORKTREES.setupSaved : WORKTREES.setupCleared);
      await queryClient.invalidateQueries({ queryKey: WORKTREES_KEY });
    } catch (error) {
      toastFailure(WORKTREES.setupFailed, error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="card mt-2 flex flex-wrap items-center gap-x-6 gap-y-2 px-3 py-2"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <div className="min-w-0 flex-[1_1_16rem]">
        <Label htmlFor={id} className="font-normal text-sm">
          {WORKTREES.setup}
        </Label>
        <p id={`${id}-about`} className="text-muted-foreground text-xs">
          {WORKTREES.setupAbout}
        </p>
      </div>
      <div className="flex min-w-0 flex-[1_1_16rem] items-center gap-2">
        <Input
          id={id}
          value={text}
          disabled={away !== null}
          title={away ?? undefined}
          placeholder={WORKTREES.setupPlaceholder}
          aria-describedby={`${id}-about`}
          autoComplete="off"
          spellCheck={false}
          className="min-w-0 flex-1 font-mono text-xs"
          onChange={(event) => setText(event.target.value)}
        />
        <Button
          type="submit"
          variant="outline"
          size="sm"
          disabled={busy || away !== null || text.trim() === (saved ?? '')}
        >
          {WORKTREES.setupSave}
        </Button>
      </div>
    </form>
  );
}
