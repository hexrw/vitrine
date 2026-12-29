// Settings: the chat view's hooks (docs/chat.md, "Whether the hooks work"). Each hook as Claude
// Code's settings.json holds it, read by the server now; Install the chat hooks when one is not in
// place; the command for a terminal; what the server heard since it started; and what else keeps a
// reply from coming line by line. With both in place those stand folded under one line, but for a
// search. The chat's note links here.
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, CircleAlert, CircleCheck, Copy, Download } from 'lucide-react';
import { useState } from 'react';
import { chatHooksQuery } from '@/api/chat';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useInstallHooks } from '@/features/chat/hooks-note';
import { isPairedDevice } from '@/features/remote/caller';
import { copyText } from '@/features/terminal/clipboard';
import { useNow } from '@/hooks/use-now';
import { ago, stamp } from '@/lib/format';
import { HOOKS } from '@/lib/glossary-chat';
import { ROW_MENU } from '@/lib/glossary-menus';
import { REMOTE } from '@/lib/glossary-remote';
import { matchesText } from '@/lib/settings-page';
import { cn } from '@/lib/utils';
import { Group, Row } from './settings-group';

/** The words of each of the section's rows, for the Settings page's search. */
export const CHAT_HOOKS_WORDS: readonly string[] = [
  `${HOOKS.title} ${HOOKS.about} MessageDisplay PermissionRequest hooks install line by line`,
  HOOKS.install,
  ...Object.values(HOOKS.events),
  HOOKS.stillWhole,
];

export function ChatHooksSection({ anchor, query = '' }: { anchor?: string; query?: string }) {
  const found = (...words: string[]) => query !== '' && matchesText(words.join(' '), query);
  const state = useQuery(chatHooksQuery).data;
  const install = useInstallHooks();
  const now = useNow();
  const [unfolded, setUnfolded] = useState(false);
  // Nothing to do: each is where it should be, and no session was refused.
  const inPlace = state?.hooks.every((h) => h.state === 'here') === true && !state?.refused;
  const folds = inPlace && query === '';
  const copy = () => copyText(state?.command ?? 'vitrine hooks install', ROW_MENU.what.command);
  return (
    <Group title={HOOKS.title} description={HOOKS.about} anchor={anchor}>
      {!state ? (
        <div className="p-5">
          <Skeleton className="h-5 w-48" />
        </div>
      ) : (
        <>
          {state.hooks.map((hook) => {
            const title = HOOKS.events[hook.event] ?? hook.event;
            const words =
              hook.state === 'elsewhere'
                ? HOOKS.state.elsewhere(hook.url)
                : HOOKS.state[hook.state];
            return (
              <Row
                key={hook.event}
                title={title}
                description={words}
                match={found(title)}
                query={query}
              >
                <span data-chat-hook={hook.event} data-state={hook.state} className="shrink-0">
                  {hook.state === 'here' ? (
                    <CircleCheck aria-hidden="true" className="size-4 text-idle" />
                  ) : (
                    <CircleAlert aria-hidden="true" className="size-4 text-waiting-ink" />
                  )}
                </span>
              </Row>
            );
          })}
          {folds && (
            <button
              type="button"
              aria-expanded={unfolded}
              data-hooks-more=""
              onClick={() => setUnfolded(!unfolded)}
              className="grouped-row flex min-h-(--group-row-h) w-full items-center justify-between gap-3 px-3 py-2 text-left text-muted-foreground text-sm outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            >
              {HOOKS.more}
              <ChevronDown
                aria-hidden="true"
                className={cn('size-4 shrink-0 transition-transform', unfolded && 'rotate-180')}
              />
            </button>
          )}
          {(!folds || unfolded) && (
            <>
              <Row
                title={HOOKS.install}
                description={
                  <>
                    {HOOKS.installHint} {state.unreadable ? `${state.unreadable}. ` : ''}
                    {HOOKS.file(state.file)}
                  </>
                }
                match={found(HOOKS.install)}
                query={query}
              >
                {isPairedDevice() ? (
                  // Installing hooks is Mac-only (src/server/mac-only.ts): read-only on a device.
                  <span className="text-muted-foreground text-sm" data-only-on-mac>
                    {REMOTE.onlyOnMac}
                  </span>
                ) : (
                  <Button
                    variant={state.hooks.every((h) => h.state === 'here') ? 'outline' : 'default'}
                    size="sm"
                    disabled={install.pending || state.base === null}
                    onClick={() => {
                      // Installed, the rest folds: not from under the button just pressed.
                      setUnfolded(true);
                      install.run();
                    }}
                  >
                    <Download aria-hidden="true" />
                    {HOOKS.install}
                  </Button>
                )}
              </Row>
              <Row title={state.command} description={HOOKS.terminal}>
                <Button variant="outline" size="sm" onClick={copy}>
                  <Copy aria-hidden="true" />
                  {HOOKS.copy}
                </Button>
              </Row>
              <div
                className="grid gap-1 px-3 py-2 text-muted-foreground text-sm"
                data-hooks-heard=""
              >
                <p>
                  {state.heardAt !== null
                    ? HOOKS.heard(ago(state.heardAt, now))
                    : HOOKS.notHeard(stamp(state.startedAt, now))}
                </p>
                {state.refused && (
                  <p className="text-waiting-ink">{HOOKS.refused(ago(state.refused.at, now))}</p>
                )}
              </div>
              <div
                className="grouped-row grid gap-1.5 px-3 py-2 text-sm"
                data-match={found(HOOKS.stillWhole) || undefined}
              >
                <p className="font-medium">{HOOKS.stillWhole}</p>
                <ul className="grid list-disc gap-1 pl-5 text-muted-foreground">
                  {HOOKS.causes.map((cause) => (
                    <li key={cause}>{cause}</li>
                  ))}
                </ul>
              </div>
            </>
          )}
        </>
      )}
    </Group>
  );
}
