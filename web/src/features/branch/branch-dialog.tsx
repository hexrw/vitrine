// Branch (docs/sessions.md, "Branch"): asks for the copy's name and an optional first prompt, says
// where the copy ends and what its first turn costs, then makes it and opens it. A dialog; on a
// phone a sheet from the bottom, over the keyboard. When the copy cannot be made the dialog stays,
// with why, and what was typed in it.
import { branchTitle } from '@shared/branch-title';
import { useNavigate } from '@tanstack/react-router';
import { type ReactNode, useId, useState } from 'react';
import { toast } from 'sonner';
import { useBranchHosted } from '@/api/hosted';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { useColdRule, useHosted } from '@/features/chat/cold-confirm';
import { InlineError } from '@/features/errors/error-box';
import { useNow } from '@/hooks/use-now';
import { usePhoneLayout } from '@/hooks/use-phone';
import { useKeyboardInset } from '@/hooks/use-visible-page';
import { branchCost, branchEnd } from '@/lib/branch';
import { modEnter } from '@/lib/composing';
import { BRANCH } from '@/lib/glossary-terminal';
import { type BranchTarget, branched, closeBranch, useBranch } from './branch-store';

const TOAST_MS = 10_000;

export function BranchDialog() {
  const { open, seq, target, from } = useBranch();
  const phone = usePhoneLayout();
  const onOpenChange = (next: boolean) => {
    if (!next) closeBranch();
  };
  if (!target) return null;
  const title = BRANCH.title(target.title);
  const form = <BranchForm key={seq} target={target} />;
  return phone ? (
    <PhoneSheet open={open} onOpenChange={onOpenChange} title={title}>
      {form}
    </PhoneSheet>
  ) : (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-branch-dialog=""
        className="sm:max-w-md"
        onCloseAutoFocus={(event) => {
          // The menu it was opened from is gone; what that was opened on is not.
          if (!from?.isConnected) return;
          event.preventDefault();
          from.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle className="break-words pr-6">{title}</DialogTitle>
          <DialogDescription>{BRANCH.body}</DialogDescription>
        </DialogHeader>
        {form}
      </DialogContent>
    </Dialog>
  );
}

function PhoneSheet({
  open,
  onOpenChange,
  title,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children: ReactNode;
}) {
  const covered = useKeyboardInset();
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        data-branch-dialog=""
        style={{ bottom: covered }}
        className="max-h-[85dvh] gap-0 overflow-y-auto rounded-t-2xl pb-[max(0.5rem,env(safe-area-inset-bottom))]"
      >
        <SheetHeader>
          <SheetTitle className="break-words pr-8">{title}</SheetTitle>
          <SheetDescription>{BRANCH.body}</SheetDescription>
        </SheetHeader>
        <div className="px-4 pb-2">{children}</div>
      </SheetContent>
    </Sheet>
  );
}

function BranchForm({ target }: { target: BranchTarget }) {
  const navigate = useNavigate();
  const make = useBranchHosted();
  const now = useNow();
  const rule = useColdRule();
  // As the list holds it now: its turn may end while the dialog is open.
  const listed = useHosted(target.session?.id ?? null);
  const session = listed ?? target.session;
  const [name, setName] = useState(() => (target.title ? branchTitle(target.title) : ''));
  const [prompt, setPrompt] = useState('');
  const ids = { name: useId(), prompt: useId(), notes: useId() };
  const end = branchEnd(session, target.point);
  const cost = branchCost(session, target.point, now, rule);

  const openOriginal = () =>
    void (target.session
      ? navigate({ to: '/sessions/{-$id}', params: { id: target.session.id } })
      : navigate({ to: '/s/$id', params: { id: target.ref } }));
  const submit = () => {
    if (make.isPending) return;
    make.mutate(
      {
        ref: target.ref,
        at: target.point?.at ?? null,
        name: name.trim() || null,
        prompt: prompt.trim() || null,
      },
      {
        onSuccess: (made) => {
          closeBranch(true);
          branched(made, target);
          void navigate({ to: '/sessions/{-$id}', params: { id: made.session.id } });
          toast.success(BRANCH.made(target.title), {
            description: made.cut ? BRANCH.madeCut : undefined,
            duration: TOAST_MS,
            action: { label: BRANCH.openOriginal, onClick: openOriginal },
          });
        },
      },
    );
  };

  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="grid gap-2">
        <Label htmlFor={ids.name}>{BRANCH.name}</Label>
        <Input
          id={ids.name}
          value={name}
          maxLength={200}
          autoComplete="off"
          placeholder={BRANCH.namePlaceholder}
          aria-describedby={end || cost ? ids.notes : undefined}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor={ids.prompt}>{BRANCH.prompt}</Label>
        <Textarea
          id={ids.prompt}
          value={prompt}
          rows={3}
          placeholder={BRANCH.promptPlaceholder}
          onChange={(event) => setPrompt(event.target.value)}
          onKeyDown={(event) => {
            // Enter is a new line here; with ⌘ or Ctrl it starts the branch.
            if (!modEnter(event.nativeEvent)) return;
            event.preventDefault();
            submit();
          }}
        />
      </div>
      {(end || cost) && (
        <div id={ids.notes} className="grid gap-1 text-muted-foreground text-xs">
          {end && (
            <p data-branch-end="" className="break-words">
              {end}
            </p>
          )}
          {cost && <p data-branch-cost="">{cost}</p>}
        </div>
      )}
      {make.error && <InlineError error={make.error} title={BRANCH.failed} />}
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="ghost"
          className="pointer-coarse:h-11"
          onClick={() => closeBranch()}
        >
          {BRANCH.cancel}
        </Button>
        <Button type="submit" disabled={make.isPending} className="pointer-coarse:h-11">
          {make.isPending && <Spinner aria-hidden="true" />}
          {BRANCH.start}
        </Button>
      </div>
    </form>
  );
}
