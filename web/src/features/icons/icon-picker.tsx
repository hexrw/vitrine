// The icon picker: one dialog for a session's, a project's and a team's icon (docs/icons.md). Search
// across the offered sets (or the icons suggested for it while the field is empty), a set to search in,
// the palette's colours, a preview; Save, or back to what the session picks (a session) or the
// letter (a project, a team). By mouse alone and by keys alone: type, ↓ into the icons, the arrows,
// Enter or Space to choose, Tab to the colours (arrows), Save; ⌘ or Ctrl+Enter saves from
// anywhere. Every icon's drawing comes from the server (api/icons.ts).
import { ICON_SETS } from '@shared/icon-sets';
import {
  defaultColor,
  defaultGlyph,
  ICON_COLORS,
  type IconColor,
  isIconColor,
  type MarkLook,
} from '@shared/icons';
import type { IconSearchResponse, IconSuggestResponse } from '@shared/types';
import { useQueryClient } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { api, jsonBody } from '@/api/client';
import { bridgeApi } from '@/api/hosted';
import { Mark } from '@/components/icon-mark';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { toastFailure } from '@/features/errors/toast-failure';
import { COLOR_NAMES, ICONS } from '@/lib/glossary-icons';
import { gridStep } from '@/lib/icon-grid';
import { inkOf } from '@/lib/icons';
import { cn } from '@/lib/utils';
import type { PickerProps, PickerTarget } from './picker-host';

const ALL = 'all';
const DEBOUNCE_MS = 120;
/** While sets are still being fetched, the same search is asked again this often, a few times. */
const AGAIN_MS = 1500;
const AGAIN_TIMES = 8;

interface Found {
  names: string[];
  /** What the names are: suggestions (empty field) or a search's results. */
  kind: 'suggested' | 'found';
  partial: { searched: number; sets: number } | null;
  offline: boolean;
}

/** The names for the field's words in the set chosen, or the suggestions while it is empty. */
function useFound(query: string, set: string, suggestPath: string): Found | null {
  const [found, setFound] = useState<Found | null>(null);
  useEffect(() => {
    let live = true;
    let again = 0;
    let timer: ReturnType<typeof setTimeout>;
    const words = query.trim();
    const run = async () => {
      try {
        if (!words) {
          const s = await api<IconSuggestResponse>(suggestPath);
          if (live) setFound({ names: s.names, kind: 'suggested', partial: null, offline: false });
          return;
        }
        const sets = set === ALL ? '' : `&set=${set}`;
        const r = await api<IconSearchResponse>(
          `/api/icons/search?q=${encodeURIComponent(words)}${sets}&limit=80`,
        );
        if (!live) return;
        const partial = r.searched < r.sets ? { searched: r.searched, sets: r.sets } : null;
        setFound({ names: r.names, kind: 'found', partial, offline: r.offline });
        if (partial && !r.offline && again++ < AGAIN_TIMES) timer = setTimeout(run, AGAIN_MS);
      } catch {
        if (live) setFound({ names: [], kind: 'found', partial: null, offline: false });
      }
    };
    timer = setTimeout(run, words ? DEBOUNCE_MS : 0);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, set, suggestPath]);
  return found;
}

/** Keeps a choice, or lets it go (null). A team's is a part of the team, whose writes take the token. */
function keep(
  { kind, id }: PickerTarget,
  icon: { name: string; color: IconColor } | null,
): Promise<unknown> {
  const at = encodeURIComponent(id);
  if (kind === 'team') {
    return bridgeApi(`/api/teams/${at}`, { method: 'PATCH', body: jsonBody({ icon }) });
  }
  return api(
    `/api/${kind === 'session' ? 'sessions' : 'projects'}/${at}/icon`,
    icon ? { method: 'PUT', body: jsonBody(icon) } : { method: 'DELETE' },
  );
}

export function IconPicker({ target, onClose }: PickerProps) {
  const queryClient = useQueryClient();
  const [query, setQuery] = useState('');
  const [set, setSet] = useState(ALL);
  const [pick, setPick] = useState<string | null>(target.icon?.name ?? null);
  const [color, setColor] = useState<IconColor>(
    target.icon && isIconColor(target.icon.color) ? target.icon.color : defaultColor(target.seed),
  );
  const [active, setActive] = useState(0);
  const [saving, setSaving] = useState(false);
  const grid = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const status = useId();
  const listId = useId();
  const suggestPath = `/api/icons/suggest?${target.kind}=${encodeURIComponent(target.id)}`;
  const found = useFound(query, set, suggestPath);
  const names = found?.names ?? [];

  // A new list starts at its first icon.
  const listKey = `${found?.kind}:${names.join(',')}`;
  const [shownKey, setShownKey] = useState(listKey);
  if (shownKey !== listKey) {
    setShownKey(listKey);
    setActive(0);
  }

  const save = async (method: 'PUT' | 'DELETE') => {
    if (method === 'PUT' && !pick) return;
    setSaving(true);
    try {
      await keep(target, method === 'PUT' && pick ? { name: pick, color } : null);
      await queryClient.invalidateQueries();
      onClose();
    } catch (error) {
      toastFailure(ICONS.failed, error, { retry: () => void save(method) });
    } finally {
      setSaving(false);
    }
  };

  const focusOption = (index: number) => {
    setActive(index);
    grid.current?.querySelector<HTMLElement>(`[data-index="${index}"]`)?.focus();
  };

  const onGridKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const columns = grid.current
      ? getComputedStyle(grid.current).gridTemplateColumns.split(' ').length
      : 8;
    const next = gridStep(active, event.key, names.length, columns);
    if (next === null) return;
    event.preventDefault();
    if (next < 0) field.current?.focus();
    else focusOption(next);
  };

  const preview: MarkLook | null = pick ? { kind: 'icon', name: pick, color, by: 'owner' } : null;
  const credit = pick ? ICON_SETS.find((s) => pick.startsWith(`${s.prefix}:`)) : null;
  const way =
    target.kind === 'session'
      ? target.icon?.by === 'owner'
        ? ICONS.letSessionChoose
        : null
      : target.icon
        ? ICONS.useLetter
        : null;
  const now = target.icon
    ? target.icon.by === 'owner'
      ? ICONS.chosenByOwner
      : ICONS.chosenBySession
    : ICONS.noneYet;

  let said: string;
  if (!found) said = ICONS.searching;
  else if (found.kind === 'suggested') said = ICONS.suggested;
  else if (names.length === 0) said = ICONS.nothing(query.trim());
  else said = ICONS.found(names.length);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="gap-3 sm:max-w-xl"
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            void save('PUT');
          }
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          field.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{ICONS.title}</DialogTitle>
          <DialogDescription>{ICONS.description(target.label)}</DialogDescription>
        </DialogHeader>

        <div className="flex items-center gap-3 rounded-xl bg-fill/50 p-2.5">
          {preview ? (
            <Mark look={preview} size="lg" />
          ) : (
            <Mark look={{ kind: 'default', glyph: defaultGlyph(target.label), color }} size="lg" />
          )}
          <div className="min-w-0 leading-tight">
            <p className="truncate font-medium text-sm">{target.label}</p>
            <p className="truncate text-muted-foreground text-xs">
              {pick ? `${pick} · ${COLOR_NAMES[color]}` : now}
            </p>
          </div>
        </div>

        <div className="flex gap-2">
          <div className="relative min-w-0 flex-1">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              ref={field}
              type="text"
              role="searchbox"
              value={query}
              aria-label={ICONS.search}
              aria-describedby={status}
              aria-controls={listId}
              placeholder={ICONS.searchPlaceholder}
              autoComplete="off"
              spellCheck={false}
              className="pl-8"
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown' && names.length > 0) {
                  event.preventDefault();
                  focusOption(active);
                } else if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey) {
                  event.preventDefault();
                  const first = names[active] ?? names[0];
                  if (first) setPick(first);
                }
              }}
            />
          </div>
          <Select value={set} onValueChange={setSet}>
            <SelectTrigger aria-label={ICONS.set} className="w-36 shrink-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{ICONS.allSets}</SelectItem>
              {ICON_SETS.map((s) => (
                <SelectItem key={s.prefix} value={s.prefix}>
                  {s.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="grid gap-1.5">
          <p id={status} aria-live="polite" className="text-muted-foreground text-xs">
            {said}
            {found?.partial && ` ${ICONS.partial(found.partial.searched, found.partial.sets)}`}
            {found?.offline && ` ${ICONS.offline}`}
          </p>
          <div
            ref={grid}
            id={listId}
            role="listbox"
            aria-label={ICONS.results}
            onKeyDown={onGridKey}
            className="grid max-h-[15.5rem] grid-cols-[repeat(auto-fill,minmax(2.75rem,1fr))] gap-1 overflow-y-auto rounded-xl p-0.5"
          >
            {names.map((name, i) => (
              <button
                key={name}
                type="button"
                role="option"
                data-index={i}
                aria-selected={name === pick}
                aria-label={name}
                title={name}
                tabIndex={i === active ? 0 : -1}
                onFocus={() => setActive(i)}
                onClick={() => setPick(name)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    setPick(name);
                  }
                }}
                className={cn(
                  'grid h-11 place-items-center rounded-lg outline-none transition-colors hover:bg-fill focus-visible:ring-2 focus-visible:ring-ring/60',
                  name === pick && 'bg-primary/10 ring-1 ring-primary/50',
                )}
              >
                <Mark look={{ kind: 'icon', name, color, by: 'owner' }} size="md" />
              </button>
            ))}
          </div>
        </div>

        <div className="grid gap-1.5">
          <p className="text-muted-foreground text-xs">{ICONS.color}</p>
          <ToggleGroup
            type="single"
            value={color}
            onValueChange={(value) => isIconColor(value) && setColor(value)}
            aria-label={ICONS.color}
            className="flex flex-wrap gap-1"
          >
            {ICON_COLORS.map((c) => (
              <ToggleGroupItem
                key={c}
                value={c}
                aria-label={COLOR_NAMES[c]}
                title={COLOR_NAMES[c]}
                className="size-8 min-w-8 flex-none rounded-full p-0 data-[state=on]:bg-transparent data-[state=on]:ring-2 data-[state=on]:ring-foreground/45"
              >
                <span
                  aria-hidden="true"
                  className="size-4 rounded-full"
                  style={{ background: inkOf(c) }}
                />
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>

        {credit && (
          <p className="text-muted-foreground text-xs">
            {ICONS.credit(credit.name, credit.author, credit.license)}
          </p>
        )}
        <p className="text-muted-foreground text-xs max-sm:hidden">{ICONS.keys}</p>

        <DialogFooter className="gap-2 sm:justify-between">
          {way ? (
            <Button
              type="button"
              variant="ghost"
              disabled={saving}
              title={target.kind === 'session' ? ICONS.letSessionChooseNote : undefined}
              onClick={() => void save('DELETE')}
            >
              {way}
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              {ICONS.cancel}
            </Button>
            <Button type="button" disabled={!pick || saving} onClick={() => void save('PUT')}>
              {ICONS.save}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
