// The prompt box's menu (docs/chat.md, "Writing"): files and folders after @, listed from the
// session's folder through the folder completion New session uses (files too, names only), and
// the session's skills and Claude Code's commands after a / at the start, in two labelled groups
// (the skills first), every one of them, filtered as typed. The
// box keeps the focus: the arrows choose, Enter or Tab puts the choice in, Esc closes, a click
// puts it in too. A command that opens a screen of its own in the terminal says so; a command in
// no list goes as typed. The menu is worked out for the text as it is, in the same render (never
// deferred): what Enter takes is never an entry worked out for older text (lib/composer.ts,
// menuPick).
import { useQuery } from '@tanstack/react-query';
import { File, Folder, Slash, Sparkles, SquareTerminal } from 'lucide-react';
import { entriesQuery } from '@/api/hosted';
import { skillsQuery } from '@/api/skills';
import {
  type ComposerToken,
  commandInsert,
  fileInsert,
  fileQuery,
  menuCommands,
  menuFor,
  sdkCommands,
  sessionCommands,
} from '@/lib/composer';
import { BOX } from '@/lib/glossary-chat';
import { BUILT_IN_COMMANDS } from '@/lib/slash-commands';
import { cn } from '@/lib/utils';

export interface MenuChoice {
  key: string;
  /** What is typed to reach it: a command's name, a file's or folder's own name. */
  name: string;
  label: string;
  /** What a command takes after its name. */
  hint?: string;
  detail: string;
  kind: 'file' | 'folder' | 'command' | 'skill';
  insert: { text: string; space: boolean };
  /** Typed alone, it opens a screen of its own in the terminal. */
  screen?: boolean;
}

/** Files and folders the server lists at most (`HostedFoldersResponse`); commands are never cut. */
const MAX_FILES = 50;
const BUILT_IN = new Set(BUILT_IN_COMMANDS.map((c) => c.name));

/**
 * What the menu offers for the word at the caret, and the word it was worked out for (`menuFor`);
 * its choices are null while they are being read.
 */
export function useMenuChoices(
  token: ComposerToken | null,
  cwd: string | null,
  /**
   * A session through the Agent SDK: the commands it said it has (none yet: an empty list). Null
   * for one in a terminal, whose commands are Claude Code's known ones and its folder's skills.
   */
  own: readonly string[] | null = null,
): { for: string; choices: MenuChoice[] | null } {
  const query = token?.query ?? '';
  const files = token?.kind === 'file' ? fileQuery(cwd, query) : null;
  // Asked for the path as typed: until its answer comes, the choices are being read (never the
  // answer for an earlier path).
  const entries = useQuery({ ...entriesQuery(files?.path ?? ''), enabled: files !== null });
  const skills = useQuery({ ...skillsQuery, enabled: token?.kind === 'command' });
  const choicesFor = (): MenuChoice[] | null => {
    if (!token) return [];
    if (token.kind === 'file') {
      if (!files) return [];
      if (!entries.data) return entries.isError ? [] : null;
      return entries.data.folders.slice(0, MAX_FILES).map(
        (entry): MenuChoice => ({
          key: entry.path,
          name: entry.name,
          label: entry.name,
          detail: entry.file ? '' : BOX.menu.folder,
          kind: entry.file ? 'file' : 'folder',
          insert: fileInsert(files.dir, { name: entry.name, file: entry.file === true }),
        }),
      );
    }
    const known = sessionCommands(
      skills.data?.skills ?? [],
      skills.data?.sources ?? [],
      cwd,
      BUILT_IN_COMMANDS,
    );
    const list = own ? sdkCommands(own, known) : known;
    return menuCommands(list, query, BUILT_IN).map(
      (command): MenuChoice => ({
        key: command.name,
        name: command.name,
        label: `/${command.name}`,
        hint: command.hint,
        detail: command.description,
        kind: BUILT_IN.has(command.name) ? 'command' : 'skill',
        insert: commandInsert(command),
        screen: command.screen === true,
      }),
    );
  };
  return { for: token ? menuFor(token) : '', choices: choicesFor() };
}

const ICONS = { file: File, folder: Folder, command: Slash, skill: Sparkles } as const;

/**
 * The / menu's two named groups, the session's skills, then Claude Code's commands (the order
 * `menuCommands` gives). Each group's entries keep their place in the whole list, which the arrows
 * and `aria-activedescendant` count in.
 */
function groupsOf(
  choices: readonly MenuChoice[],
): { kind: 'skill' | 'command'; from: number; to: number }[] {
  const out: { kind: 'skill' | 'command'; from: number; to: number }[] = [];
  choices.forEach((choice, i) => {
    const kind = choice.kind === 'skill' ? 'skill' : 'command';
    const last = out.at(-1);
    if (last && last.kind === kind) last.to = i + 1;
    else out.push({ kind, from: i, to: i + 1 });
  });
  return out;
}

export function ComposerMenu({
  id,
  token,
  choices,
  active,
  onChoose,
}: {
  id: string;
  token: ComposerToken;
  choices: MenuChoice[] | null;
  /** The entry highlighted: moved by the arrows only, so the pointer never changes what Enter takes. */
  active: number;
  onChoose: (choice: MenuChoice) => void;
}) {
  const label = token.kind === 'file' ? BOX.menu.files : BOX.menu.commands;
  const option = (choice: MenuChoice, i: number) => {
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
        onClick={() => onChoose(choice)}
        // Focus never rests here, but Enter on it does what a click does.
        onKeyDown={(event) => event.key === 'Enter' && onChoose(choice)}
        ref={(el) => {
          if (el && i === active) el.scrollIntoView({ block: 'nearest' });
        }}
        className={cn(
          'flex min-w-0 cursor-pointer items-baseline gap-2 rounded-md px-2 py-1.5 text-sm pointer-coarse:py-2.5',
          i === active ? 'bg-fill' : 'hover:bg-fill/50',
        )}
      >
        <Icon aria-hidden="true" className="size-3.5 shrink-0 self-center text-muted-foreground" />
        <span
          className={cn(
            'shrink-0 font-mono text-xs',
            // The commands' names in a column of their own, so that what they do lines up.
            token.kind === 'command' && 'sm:min-w-[14ch]',
          )}
        >
          {choice.label}
        </span>
        {choice.screen && (
          <span
            data-opens-screen=""
            className="inline-flex shrink-0 items-center gap-1 self-center rounded-md bg-fill px-1.5 text-xs text-muted-foreground leading-4"
          >
            <SquareTerminal aria-hidden="true" className="size-3" />
            {BOX.menu.screen}
          </span>
        )}
        {choice.hint && (
          // After what it does, in the room that leaves: what it does starts in one column, whole.
          <span className="order-last min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">
            {choice.hint}
          </span>
        )}
        {choice.detail && (
          <span className="min-w-0 truncate text-muted-foreground text-xs">{choice.detail}</span>
        )}
      </div>
    );
  };
  return (
    <div
      data-composer-menu={token.kind}
      // The app's glass for what floats over content (app.css), as its menus have.
      data-slot="popover-content"
      className="absolute inset-x-0 bottom-full z-20 mb-2 grid max-h-[min(18rem,50dvh)] grid-rows-[minmax(0,1fr)_auto] overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-lg"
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
          {token.kind === 'file'
            ? choices.map((choice, i) => option(choice, i))
            : groupsOf(choices).map((group) => (
                // biome-ignore lint/a11y/useSemanticElements: a listbox's group of options (WAI-ARIA), not a form's fieldset
                <div key={group.kind} role="group" aria-labelledby={`${id}-${group.kind}`}>
                  <div
                    id={`${id}-${group.kind}`}
                    role="presentation"
                    data-menu-group={group.kind}
                    className="px-2 pt-2 pb-1 font-semibold text-xs text-muted-foreground"
                  >
                    {BOX.menu.groups[group.kind]}
                  </div>
                  {choices
                    .slice(group.from, group.to)
                    .map((choice, n) => option(choice, group.from + n))}
                </div>
              ))}
        </div>
      )}
      <p className="border-t px-3 py-1 text-xs text-muted-foreground max-sm:hidden">
        {BOX.menu.hint}
      </p>
    </div>
  );
}
