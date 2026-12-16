// The prompt box's menu (docs/chat.md, "Writing"): files and folders after @, listed from the
// session's folder through the folder completion New session uses (files too, names only), and
// Claude Code's commands with the session's skills after a / at the start, filtered as typed. The
// box keeps the focus: the arrows choose, Enter or Tab puts the choice in, Esc closes, a click
// puts it in too. A command that opens a screen of its own in the terminal says so; a command in
// no list goes as typed.
import { useQuery } from '@tanstack/react-query';
import { File, Folder, Slash, Sparkles, SquareTerminal } from 'lucide-react';
import { useDeferredValue } from 'react';
import { entriesQuery } from '@/api/hosted';
import { skillsQuery } from '@/api/skills';
import {
  type ComposerToken,
  commandInsert,
  fileInsert,
  fileQuery,
  filterCommands,
  sessionCommands,
} from '@/lib/composer';
import { BOX } from '@/lib/glossary-chat';
import { BUILT_IN_COMMANDS } from '@/lib/slash-commands';
import { cn } from '@/lib/utils';

export interface MenuChoice {
  key: string;
  label: string;
  /** What a command takes after its name. */
  hint?: string;
  detail: string;
  kind: 'file' | 'folder' | 'command' | 'skill';
  insert: { text: string; space: boolean };
  /** Typed alone, it opens a screen of its own in the terminal. */
  screen?: boolean;
}

const MAX = 50;
const BUILT_IN = new Set(BUILT_IN_COMMANDS.map((c) => c.name));

/** What the menu offers for the word at the caret; null while it is being read. */
export function useMenuChoices(
  token: ComposerToken | null,
  cwd: string | null,
): MenuChoice[] | null {
  const query = useDeferredValue(token?.query ?? '');
  const files = token?.kind === 'file' ? fileQuery(cwd, query) : null;
  const entries = useQuery({ ...entriesQuery(files?.path ?? ''), enabled: files !== null });
  const skills = useQuery({ ...skillsQuery, enabled: token?.kind === 'command' });
  if (!token) return [];
  if (token.kind === 'file') {
    if (!files) return [];
    if (!entries.data) return entries.isError ? [] : null;
    return entries.data.folders.slice(0, MAX).map(
      (entry): MenuChoice => ({
        key: entry.path,
        label: entry.name,
        detail: entry.file ? '' : BOX.menu.folder,
        kind: entry.file ? 'file' : 'folder',
        insert: fileInsert(files.dir, { name: entry.name, file: entry.file === true }),
      }),
    );
  }
  const list = sessionCommands(
    skills.data?.skills ?? [],
    skills.data?.sources ?? [],
    cwd,
    BUILT_IN_COMMANDS,
  );
  return filterCommands(list, query)
    .slice(0, MAX)
    .map(
      (command): MenuChoice => ({
        key: command.name,
        label: `/${command.name}`,
        hint: command.hint,
        detail: command.description,
        kind: BUILT_IN.has(command.name) ? 'command' : 'skill',
        insert: commandInsert(command),
        screen: command.screen === true,
      }),
    );
}

const ICONS = { file: File, folder: Folder, command: Slash, skill: Sparkles } as const;

export function ComposerMenu({
  id,
  token,
  choices,
  active,
  onChoose,
  onHover,
}: {
  id: string;
  token: ComposerToken;
  choices: MenuChoice[] | null;
  active: number;
  onChoose: (choice: MenuChoice) => void;
  onHover: (index: number) => void;
}) {
  const label = token.kind === 'file' ? BOX.menu.files : BOX.menu.commands;
  return (
    <div
      data-composer-menu={token.kind}
      // The app's glass for what floats over content (app.css), as its menus have.
      data-slot="popover-content"
      className="absolute inset-x-0 bottom-full z-20 mb-2 grid max-h-[min(18rem,50dvh)] grid-rows-[minmax(0,1fr)_auto] overflow-hidden rounded-2xl border bg-popover text-popover-foreground shadow-lg"
    >
      {choices === null ? (
        <p role="status" className="px-3 py-2 text-muted-foreground text-xs">
          {BOX.menu.reading}
        </p>
      ) : choices.length === 0 ? (
        <p role="status" className="px-3 py-2 text-muted-foreground text-xs">
          {token.kind === 'file' ? BOX.menu.noFiles : BOX.menu.unknownCommand}
        </p>
      ) : (
        <div id={id} role="listbox" aria-label={label} className="min-h-0 overflow-y-auto p-1">
          {choices.map((choice, i) => {
            const Icon = ICONS[choice.kind];
            return (
              <div
                key={choice.key}
                id={`${id}-${i}`}
                role="option"
                // Chosen by keys in the box, which keeps the focus (aria-activedescendant).
                tabIndex={-1}
                aria-selected={i === active}
                data-active={i === active ? '' : undefined}
                // Pressed from the box: the box keeps the focus.
                onMouseDown={(event) => event.preventDefault()}
                onMouseMove={() => i !== active && onHover(i)}
                onClick={() => onChoose(choice)}
                // Focus never rests here, but Enter on it does what a click does.
                onKeyDown={(event) => event.key === 'Enter' && onChoose(choice)}
                ref={(el) => {
                  if (el && i === active) el.scrollIntoView({ block: 'nearest' });
                }}
                className={cn(
                  'flex min-w-0 cursor-pointer items-baseline gap-2 rounded-lg px-2 py-1.5 text-[0.8125rem] leading-5 pointer-coarse:py-2.5',
                  i === active && 'bg-fill',
                )}
              >
                <Icon
                  aria-hidden="true"
                  className="size-3.5 shrink-0 self-center text-muted-foreground"
                />
                <span className="shrink-0 font-mono text-[0.75rem]">{choice.label}</span>
                {choice.screen && (
                  <span
                    data-opens-screen=""
                    className="inline-flex shrink-0 items-center gap-1 self-center rounded-md bg-fill px-1.5 text-[0.6875rem] text-muted-foreground leading-4"
                  >
                    <SquareTerminal aria-hidden="true" className="size-3" />
                    {BOX.menu.screen}
                  </span>
                )}
                {choice.hint && (
                  <span className="min-w-0 max-w-[35%] shrink truncate font-mono text-[0.6875rem] text-muted-foreground">
                    {choice.hint}
                  </span>
                )}
                {choice.detail && (
                  <span className="min-w-0 truncate text-muted-foreground text-xs">
                    {choice.kind === 'skill'
                      ? `${BOX.menu.skill} · ${choice.detail}`
                      : choice.detail}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}
      <p className="border-t px-3 py-1 text-[0.6875rem] text-muted-foreground max-sm:hidden">
        {BOX.menu.hint}
      </p>
    </div>
  );
}
