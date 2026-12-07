// The skills as the list shows them: under their source's heading (Personal, each project, each
// plugin), which folds; each row with its name (a plugin's prefix in grey), its description on a
// second line, Vitrine's mark when Vitrine installed it, how many hints it has, and one fact at
// its end that follows the order chosen: uses, when last used or when last changed. On a touch
// screen every row and heading is 44px tall.
import type { SkillSummary } from '@shared/types';
import { Link } from '@tanstack/react-router';
import { ChevronRight, Lightbulb } from 'lucide-react';
import { Mark } from '@/components/brand';
import { stamp } from '@/lib/format';
import { SKILLS } from '@/lib/glossary-skills';
import type { SkillGroup, SkillOrder } from '@/lib/skills-list';
import { cn } from '@/lib/utils';

/** A row's link, by skill id. */
export const skillLink = (id: string) =>
  document.querySelector<HTMLElement>(`[data-skill-link="${globalThis.CSS.escape(id)}"]`);

/** How long ago, as short as a row's end allows: now, 4m, 3h, 2d, 5w, then the date. */
function shortAgo(ms: number, now: number): string {
  const s = Math.max(0, now - ms) / 1000;
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h`;
  if (s < 14 * 86_400) return `${Math.floor(s / 86_400)}d`;
  if (s < 8 * 7 * 86_400) return `${Math.floor(s / (7 * 86_400))}w`;
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

export function SkillList({
  groups,
  selected,
  byOrder,
  now,
  onToggleGroup,
}: {
  groups: readonly SkillGroup[];
  selected: string | null;
  byOrder: SkillOrder;
  now: number;
  onToggleGroup: (key: string) => void;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-1">
      {groups.map((group) =>
        group.key === 'all' ? (
          <Rows key={group.key} group={group} label={SKILLS.list} {...{ selected, byOrder, now }} />
        ) : (
          <section key={group.key} aria-label={group.label} data-group={group.key}>
            <h2 className="sticky top-0 z-[2] bg-card pt-0.5">
              <button
                type="button"
                aria-expanded={!group.collapsed}
                data-group-heading={group.key}
                onClick={() => onToggleGroup(group.key)}
                className="flex h-6 w-full min-w-0 items-center gap-1.5 rounded-lg px-2 text-left outline-none hover:bg-fill/60 focus-visible:ring-2 focus-visible:ring-ring/50 pointer-coarse:h-11"
              >
                <ChevronRight
                  aria-hidden="true"
                  className={cn(
                    'size-3.5 shrink-0 text-muted-foreground transition-transform duration-200 ease-out-soft',
                    !group.collapsed && 'rotate-90',
                  )}
                />
                <span className="min-w-0 truncate font-semibold text-[13px]">{group.label}</span>
                <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
                  <span className="sr-only">, </span>
                  {group.skills.length}
                  <span className="sr-only"> {group.skills.length === 1 ? 'skill' : 'skills'}</span>
                </span>
                {group.collapsed && group.skills.some((s) => s.id === selected) && (
                  <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-primary" />
                )}
              </button>
            </h2>
            {!group.collapsed && (
              <Rows group={group} label={group.label} {...{ selected, byOrder, now }} />
            )}
          </section>
        ),
      )}
    </div>
  );
}

function Rows({
  group,
  label,
  selected,
  byOrder,
  now,
}: {
  group: SkillGroup;
  label: string;
  selected: string | null;
  byOrder: SkillOrder;
  now: number;
}) {
  return (
    <ul aria-label={label} className="grid grid-cols-[minmax(0,1fr)]">
      {group.skills.map((s) => (
        <Row key={s.id} skill={s} active={s.id === selected} byOrder={byOrder} now={now} />
      ))}
    </ul>
  );
}

/** The fact at a row's end: what the order is about. */
function RowFact({
  skill,
  byOrder,
  now,
}: {
  skill: SkillSummary;
  byOrder: SkillOrder;
  now: number;
}) {
  if (byOrder === 'changed' && skill.changedAt) {
    return (
      <time
        dateTime={new Date(skill.changedAt).toISOString()}
        title={`${SKILLS.changed} ${stamp(skill.changedAt, now)}`}
        className="shrink-0 text-muted-foreground text-xs tabular-nums"
      >
        {shortAgo(skill.changedAt, now)}
      </time>
    );
  }
  if (byOrder === 'used' && skill.lastUsedAt) {
    return (
      <time
        dateTime={new Date(skill.lastUsedAt).toISOString()}
        title={SKILLS.lastUsed(stamp(skill.lastUsedAt, now))}
        className="shrink-0 text-muted-foreground text-xs tabular-nums"
      >
        {shortAgo(skill.lastUsedAt, now)}
      </time>
    );
  }
  return (
    <span
      title={skill.uses > 0 ? SKILLS.uses(skill.uses) : SKILLS.neverUsed}
      className="shrink-0 text-muted-foreground text-xs tabular-nums"
    >
      {skill.uses > 0 ? skill.uses.toLocaleString('en') : '–'}
      <span className="sr-only"> {skill.uses === 1 ? 'use' : 'uses'}</span>
    </span>
  );
}

function Row({
  skill,
  active,
  byOrder,
  now,
}: {
  skill: SkillSummary;
  active: boolean;
  byOrder: SkillOrder;
  now: number;
}) {
  const prefix = skill.invocation.endsWith(skill.name)
    ? skill.invocation.slice(0, skill.invocation.length - skill.name.length)
    : '';
  const said = skill.description ?? skill.fallback;
  const hints = skill.problems.length;
  return (
    <li className="min-w-0">
      <Link
        to="/skills/{-$id}"
        params={{ id: skill.id }}
        data-skill-link={skill.id}
        data-active={active}
        aria-current={active ? 'page' : undefined}
        className={cn(
          'flex min-w-0 flex-col rounded-xl px-3 py-1 no-underline outline-none transition-colors hover:bg-fill/60 focus-visible:ring-2 focus-visible:ring-ring/50 data-[active=true]:bg-fill pointer-coarse:py-2',
          'text-foreground',
        )}
      >
        <span className="flex min-w-0 items-baseline gap-1.5 text-[14px] leading-5">
          <span className="min-w-0 flex-1 truncate font-medium">
            {prefix && <span className="font-normal text-muted-foreground">{prefix}</span>}
            {skill.name}
          </span>
          {skill.vitrine && (
            <span title={SKILLS.vitrine} className="self-center">
              <Mark className="size-3.5" />
              <span className="sr-only">, {SKILLS.vitrineMark}</span>
            </span>
          )}
          {skill.format === 'command' && (
            <span className="shrink-0 text-[11px] text-muted-foreground">{SKILLS.command}</span>
          )}
          {hints > 0 && (
            <span
              title={SKILLS.hintCount(hints)}
              className="inline-flex shrink-0 items-center gap-0.5 self-center text-[11px] text-muted-foreground tabular-nums"
            >
              <Lightbulb aria-hidden="true" className="size-3" />
              <span aria-hidden="true">{hints}</span>
              <span className="sr-only">, {SKILLS.hintCount(hints)}</span>
            </span>
          )}
          <RowFact skill={skill} byOrder={byOrder} now={now} />
        </span>
        <span
          className={cn(
            'truncate text-xs leading-4',
            said ? 'text-muted-foreground' : 'text-muted-foreground/70 italic',
          )}
        >
          {said ?? SKILLS.fallbackNote}
        </span>
      </Link>
    </li>
  );
}
