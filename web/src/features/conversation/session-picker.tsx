// The prompt box's @ when it picks sessions (the Master page; lib/prompt-box.ts): the list over
// the box as a name is typed after @, the chips of the sessions picked above it, and the @ button
// beside it. The box keeps the keys (↑ ↓ choose, Enter or Tab picks, Esc closes, Backspace in an
// empty box drops the last chip); the words come with the configuration.
import { AtSign, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { Pickable } from '@/lib/prompt-box';
import { cn } from '@/lib/utils';

export interface SessionPick {
  /** The sessions @ offers. */
  choices: readonly Pickable[];
  /** The ones picked, as chips (hosted ids). */
  picks: readonly string[];
  onPicks: (picks: string[]) => void;
  words: {
    pick: string;
    pickNone: string;
    picked: string;
    removePick: (title: string) => string;
  };
}

export function SessionMenu({
  id,
  matches,
  active,
  label,
  none,
  onPick,
  onActive,
}: {
  id: string;
  matches: readonly Pickable[];
  active: number;
  label: string;
  none: string;
  onPick: (id: string) => void;
  onActive: (index: number) => void;
}) {
  return (
    <div
      id={id}
      role="listbox"
      aria-label={label}
      className="glass absolute bottom-full left-0 z-20 mb-2 max-h-72 w-[min(26rem,100%)] overflow-y-auto rounded-xl p-1 shadow-lg"
    >
      {matches.length === 0 ? (
        <p className="px-2 py-1.5 text-muted-foreground text-sm">{none}</p>
      ) : (
        matches.map((s, i) => (
          <div
            key={s.id}
            id={`${id}-${s.id}`}
            role="option"
            aria-selected={i === active}
            tabIndex={-1}
            onMouseDown={(event) => {
              event.preventDefault();
              onPick(s.id);
            }}
            onMouseEnter={() => onActive(i)}
            className={cn(
              'cursor-default rounded-lg px-2 py-1.5 text-sm',
              i === active && 'bg-tint text-tint-ink',
            )}
          >
            <span className="block truncate font-medium">{s.title}</span>
            <span className="block truncate text-muted-foreground text-xs">
              {[s.project, s.state === 'running' ? (s.status ?? s.state) : s.state]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </div>
        ))
      )}
    </div>
  );
}

export function PickedChips({ sessions }: { sessions: SessionPick }) {
  const { choices, picks, onPicks, words } = sessions;
  if (picks.length === 0) return null;
  return (
    <ul aria-label={words.picked} className="flex flex-wrap gap-1.5">
      {picks.map((id) => {
        const title = choices.find((s) => s.id === id)?.title ?? id;
        return (
          <li key={id}>
            <Badge variant="secondary" className="gap-1 pr-0.5">
              @{title}
              <Button
                variant="ghost"
                size="icon"
                className="size-5 rounded-full"
                aria-label={words.removePick(title)}
                onClick={() => onPicks(picks.filter((x) => x !== id))}
              >
                <X aria-hidden="true" className="size-3" />
              </Button>
            </Badge>
          </li>
        );
      })}
    </ul>
  );
}

/** Beside the box: puts an @ at the caret, which opens the list. */
export function PickButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Button
      variant="ghost"
      size="icon"
      className="size-10 shrink-0 rounded-xl"
      aria-label={label}
      onClick={onPress}
    >
      <AtSign aria-hidden="true" />
    </Button>
  );
}
