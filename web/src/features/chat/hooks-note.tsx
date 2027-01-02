// Under the conversation, why a reply comes a block at a time when the server knows a reason
// (lib/hooks-note.ts): the reason in words, Install the chat hooks where that fixes it, and the way
// to Settings, where the chat hooks section says how to set them up and what else stops them.
import { Link } from '@tanstack/react-router';
import { Download, Settings } from 'lucide-react';
import { toast } from 'sonner';
import { useInstallChatHooks } from '@/api/chat';
import { Button } from '@/components/ui/button';
import { toastFailure } from '@/features/errors/toast-failure';
import { isPairedDevice } from '@/features/remote/caller';
import { HOOKS } from '@/lib/glossary-chat';
import type { HooksNote as Note } from '@/lib/hooks-note';

const words = (note: Note): string => {
  switch (note.kind) {
    case 'remote':
      return HOOKS.note.remote;
    case 'unreadable':
      return HOOKS.note.unreadable(note.detail ?? '');
    case 'missing':
      return HOOKS.note.missing;
    case 'elsewhere':
      return HOOKS.note.elsewhere(note.detail ?? '');
    case 'secret':
      return HOOKS.note.secret;
    case 'silent':
      return HOOKS.note.silent;
  }
};

/** Installs the chat hooks, saying how it went (the note's button and Settings'). */
export function useInstallHooks() {
  const install = useInstallChatHooks();
  const run = () =>
    install.mutate(undefined, {
      onSuccess: (answer) => toast.success(answer.changed ? HOOKS.installed : HOOKS.unchanged),
      onError: (error) => toastFailure(HOOKS.installFailed, error),
    });
  return { run, pending: install.isPending };
}

export function HooksNote({ note }: { note: Note }) {
  const install = useInstallHooks();
  return (
    <div
      role="note"
      data-hooks-note={note.kind}
      className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 pl-(--chat-gutter) text-muted-foreground text-xs leading-5"
    >
      <p className="min-w-0 flex-[1_1_24rem]">{words(note)}</p>
      <span className="flex max-w-full shrink-0 flex-wrap gap-1.5">
        {note.installs && !isPairedDevice() && (
          <Button
            size="xs"
            variant="secondary"
            title={HOOKS.installHint}
            disabled={install.pending}
            onClick={install.run}
          >
            <Download aria-hidden="true" />
            {HOOKS.install}
          </Button>
        )}
        <Button asChild size="xs" variant="ghost">
          <Link to="/settings" search={{ q: HOOKS.title }}>
            <Settings aria-hidden="true" />
            {HOOKS.howTo}
          </Link>
        </Button>
      </span>
    </div>
  );
}
