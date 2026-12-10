// What the Skills page says of all skills at once. The summary line over the list: how many skills,
// from where, what every session's skill listing carries, and how many hints (a button that shows
// only the skills with one). The overview beside the list while no skill is open: the listing's
// characters by source (what each place costs every session's context), the hints by kind, and how
// much of the sessions' history the uses are counted from. Both lead to the skills trash.
import type { SkillProblemKind, SkillsResponse } from '@shared/types';
import { Lightbulb, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { HINT_KIND, kindCount, SKILLS } from '@/lib/glossary-skills';
import { hintTally, kindCounts, listingBySource } from '@/lib/skills-list';
import { cn } from '@/lib/utils';

function HintsButton({
  count,
  on,
  onHints,
  className,
}: {
  count: number;
  on: boolean;
  onHints: (on: boolean) => void;
  className?: string;
}) {
  if (count === 0) {
    return <span className={cn('text-muted-foreground text-sm', className)}>{SKILLS.noHints}</span>;
  }
  return (
    <Button
      variant="secondary"
      size="sm"
      aria-pressed={on}
      title={on ? SKILLS.hintsAll : SKILLS.hintsShow}
      onClick={() => onHints(!on)}
      className={cn(
        'h-7 gap-1.5 rounded-full bg-fill px-3 tabular-nums pointer-coarse:h-11',
        on && 'bg-tint text-tint-ink',
        className,
      )}
    >
      <Lightbulb aria-hidden="true" />
      {SKILLS.hints(count)}
    </Button>
  );
}

function TrashButton({
  count,
  open,
  onTrash,
}: {
  count: number;
  open?: boolean;
  onTrash: () => void;
}) {
  return (
    <Button
      variant="ghost"
      size="sm"
      aria-current={open ? 'page' : undefined}
      onClick={onTrash}
      className={cn(
        'h-7 gap-1.5 rounded-full px-3 text-muted-foreground tabular-nums pointer-coarse:h-11',
        open && 'bg-fill text-foreground',
      )}
    >
      <Trash2 aria-hidden="true" />
      {SKILLS.trashCount(count)}
    </Button>
  );
}

/** One line (it wraps on a phone) over the list and the skill. */
export function SkillSummaryLine({
  data,
  hintsOn,
  onHints,
  onTrash,
  trashOpen,
  className,
}: {
  data: SkillsResponse;
  hintsOn: boolean;
  onHints: (on: boolean) => void;
  onTrash: () => void;
  trashOpen: boolean;
  className?: string;
}) {
  const kinds = kindCounts(data.skills, data.sources);
  const hints = hintTally(data.skills);
  return (
    <section
      aria-label={SKILLS.summary}
      className={cn('flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm', className)}
    >
      <p className="min-w-0">
        <span className="font-semibold tabular-nums">{SKILLS.count(data.skills.length)}</span>
        {kinds.length > 0 && (
          <span className="text-muted-foreground">
            : {kinds.map((k) => kindCount(k.kind, k.skills, k.sources)).join(', ')}
          </span>
        )}
      </p>
      <p className="min-w-0 text-muted-foreground" title={SKILLS.listingNote}>
        <span className="font-medium text-foreground">{SKILLS.everySession}:</span>{' '}
        {SKILLS.listing(data.listing.chars, data.listing.skills)}
      </p>
      <span className="ml-auto flex items-center gap-1.5">
        <HintsButton count={hints.skills} on={hintsOn} onHints={onHints} />
        <TrashButton count={data.trash ?? 0} open={trashOpen} onTrash={onTrash} />
      </span>
    </section>
  );
}

const HINT_ORDER: readonly SkillProblemKind[] = [
  'brokenLink',
  'badFrontmatter',
  'missingFile',
  'duplicate',
  'noDescription',
  'longDescription',
  'nameMismatch',
  'unused',
];

/** Beside the list while no skill is open. */
export function SkillOverview({
  data,
  hintsOn,
  onHints,
  onTrash,
}: {
  data: SkillsResponse;
  hintsOn: boolean;
  onHints: (on: boolean) => void;
  onTrash: () => void;
}) {
  const bySource = listingBySource(data.skills, data.sources);
  const largest = bySource[0]?.chars ?? 0;
  const hints = hintTally(data.skills);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-6">
      <div className="grid grid-cols-[minmax(0,1fr)] max-w-[72ch] gap-8">
        <p className="text-muted-foreground">{SKILLS.pickOne}</p>

        <section aria-labelledby="skills-listing" className="grid grid-cols-[minmax(0,1fr)] gap-3">
          <div>
            <h2 id="skills-listing" className="font-semibold text-[0.9375rem]">
              {SKILLS.everySession}
            </h2>
            <p className="mt-0.5 text-sm">
              {SKILLS.listing(data.listing.chars, data.listing.skills)}
            </p>
            <p className="mt-1 text-muted-foreground text-sm">{SKILLS.listingNote}</p>
          </div>
          {bySource.length > 0 && (
            <ul className="grid grid-cols-[minmax(0,1fr)] gap-1.5" aria-label={SKILLS.listingChars}>
              {bySource.map((row) => (
                <li
                  key={row.key}
                  className="grid grid-cols-[minmax(6rem,11rem)_1fr_auto] items-center gap-3 text-sm"
                >
                  <span className="truncate">{row.label}</span>
                  <span aria-hidden="true" className="h-2 rounded-full bg-fill">
                    <span
                      className="block h-2 rounded-full bg-primary/80"
                      style={{ width: `${Math.max(2, (row.chars / Math.max(1, largest)) * 100)}%` }}
                    />
                  </span>
                  <span className="text-right text-muted-foreground tabular-nums">
                    {row.chars.toLocaleString('en')}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="skills-hints" className="grid grid-cols-[minmax(0,1fr)] gap-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <h2 id="skills-hints" className="font-semibold text-[0.9375rem]">
              {SKILLS.hintsTitle}
            </h2>
            <HintsButton count={hints.skills} on={hintsOn} onHints={onHints} />
          </div>
          {hints.skills > 0 && (
            <ul className="grid grid-cols-[minmax(0,1fr)] gap-1 text-sm">
              {HINT_ORDER.filter((k) => (hints.byKind[k] ?? 0) > 0).map((k) => (
                <li key={k} className="flex items-baseline gap-3">
                  <span className="w-8 text-right tabular-nums">{hints.byKind[k]}</span>
                  <span className="text-muted-foreground">{HINT_KIND[k]}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="grid grid-cols-[minmax(0,1fr)] gap-1 text-muted-foreground text-sm">
          <p>{SKILLS.coverage(data.usage.read, data.usage.total)}</p>
          {data.usage.recent && data.usage.unusedChecked === false && (
            <p>{SKILLS.coverageWaiting(data.usage.recent.read, data.usage.recent.total)}</p>
          )}
        </div>
        {(data.trash ?? 0) > 0 && (
          <div>
            <TrashButton count={data.trash ?? 0} onTrash={onTrash} />
          </div>
        )}
      </div>
    </div>
  );
}
