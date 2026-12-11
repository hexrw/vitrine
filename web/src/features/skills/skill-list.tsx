// The skills as the list shows them: under their source's heading (Personal, each project, each
// plugin), which folds; each row with its name (a plugin's prefix in grey), its description on a
// second line, Vitrine's mark when Vitrine installed it, how many hints it has, and one fact at
// its end that follows the order chosen: uses, when last used or when last changed. A skill turned
// off is dimmed and marked Off; each row's switch button (shown on hover or focus, always on a
// touch screen) turns it, or its plugin, off and on. Its menu (a right-click, the menu key,
// Shift+F10, a long press or its "more" button) holds the same and the copies. On a touch screen
// every row and heading is 44px tall.
import type { SkillSummary } from '@shared/types';
import { Link, useNavigate } from '@tanstack/react-router';
import {
  ChevronRight,
  Copy,
  FolderOpen,
  Lightbulb,
  PanelTop,
  Power,
  PowerOff,
  SquareArrowOutUpRight,
} from 'lucide-react';
import { Mark } from '@/components/brand';
import {
  MenuEntries,
  MoreButton,
  RowMenu,
  type RowMenuControl,
  useRowMenu,
} from '@/components/row-menu';
import { stamp } from '@/lib/format';
import { ROW_MENU } from '@/lib/glossary-menus';
import { SKILLS } from '@/lib/glossary-skills';
import { type SkillAction, skillMenu } from '@/lib/skill-menu';
import type { SkillGroup, SkillOrder } from '@/lib/skills-list';
import { cn } from '@/lib/utils';
import { copyText } from '../terminal/clipboard';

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

/** A row's quick switch: what it does, and the plugin's name when it turns a plugin. */
export interface RowSwitch {
  onSwitch: (skill: SkillSummary, on: boolean) => void;
  pluginOf: (skill: SkillSummary) => string | null;
}

export function SkillList({
  groups,
  selected,
  byOrder,
  now,
  onToggleGroup,
  quick,
}: {
  groups: readonly SkillGroup[];
  selected: string | null;
  byOrder: SkillOrder;
  now: number;
  onToggleGroup: (key: string) => void;
  quick?: RowSwitch;
}) {
  const menu = useRowMenu<SkillSummary>((a, b) => a.id === b.id);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-1">
      <SkillRowMenu menu={menu} quick={quick} />
      {groups.map((group) =>
        group.key === 'all' ? (
          <Rows
            key={group.key}
            group={group}
            label={SKILLS.list}
            {...{ selected, byOrder, now, quick, menu }}
          />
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
                <span className="min-w-0 truncate font-semibold text-[0.8125rem]">
                  {group.label}
                </span>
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
              <Rows
                group={group}
                label={group.label}
                {...{ selected, byOrder, now, quick, menu }}
              />
            )}
          </section>
        ),
      )}
    </div>
  );
}

/** The list's menu, for the row it opened on. */
function SkillRowMenu({ menu, quick }: { menu: RowMenuControl<SkillSummary>; quick?: RowSwitch }) {
  const navigate = useNavigate();
  const run = (skill: SkillSummary, id: SkillAction) => {
    switch (id) {
      case 'open':
        void navigate({ to: '/skills/{-$id}', params: { id: skill.id } });
        return;
      case 'openTab':
        window.open(`/skills/${encodeURIComponent(skill.id)}`, '_blank', 'noopener');
        return;
      case 'switch':
        quick?.onSwitch(skill, skill.off === true);
        return;
      case 'copyName':
        copyText(skill.invocation, ROW_MENU.what.name);
        return;
      case 'copyPath':
        copyText(skill.path, ROW_MENU.what.path);
        return;
    }
  };
  return (
    <RowMenu menu={menu} label={(skill) => ROW_MENU.menuFor(skill.invocation)}>
      {(skill) => (
        <MenuEntries<SkillAction>
          entries={skillMenu(skill, {
            plugin: skill.switchable === 'plugin' ? (quick?.pluginOf(skill) ?? null) : null,
            switchable: quick !== undefined,
          })}
          run={(id) => run(skill, id)}
          icons={{
            open: PanelTop,
            openTab: SquareArrowOutUpRight,
            switch: skill.off === true ? Power : PowerOff,
            copyName: Copy,
            copyPath: FolderOpen,
          }}
        />
      )}
    </RowMenu>
  );
}

function Rows({
  group,
  label,
  selected,
  byOrder,
  now,
  quick,
  menu,
}: {
  group: SkillGroup;
  label: string;
  selected: string | null;
  byOrder: SkillOrder;
  now: number;
  quick?: RowSwitch;
  menu: RowMenuControl<SkillSummary>;
}) {
  return (
    <ul aria-label={label} className="grid grid-cols-[minmax(0,1fr)]">
      {group.skills.map((s) => (
        <Row
          key={s.id}
          skill={s}
          active={s.id === selected}
          byOrder={byOrder}
          now={now}
          quick={quick}
          menu={menu}
        />
      ))}
    </ul>
  );
}

/** Turns the row's skill (or its plugin) off or on; over the row's end, shown on hover or focus. */
function QuickSwitch({ skill, quick }: { skill: SkillSummary; quick: RowSwitch }) {
  const plugin = skill.switchable === 'plugin' ? quick.pluginOf(skill) : null;
  const on = skill.off !== true;
  const label = plugin
    ? on
      ? SKILLS.turnPluginOff(plugin)
      : SKILLS.turnPluginOn(plugin)
    : on
      ? SKILLS.turnOff(skill.name)
      : SKILLS.turnOn(skill.name);
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      data-skill-switch={skill.id}
      onClick={() => quick.onSwitch(skill, !on)}
      className="absolute top-1/2 right-1.5 grid size-7 -translate-y-1/2 place-items-center rounded-lg bg-card text-muted-foreground opacity-0 shadow-xs outline-none transition-opacity hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/50 group-hover/row:opacity-100 pointer-coarse:size-11 pointer-coarse:bg-transparent pointer-coarse:opacity-100 pointer-coarse:shadow-none"
    >
      {on ? (
        <Power aria-hidden="true" className="size-3.5 pointer-coarse:size-4" />
      ) : (
        <PowerOff aria-hidden="true" className="size-3.5 pointer-coarse:size-4" />
      )}
    </button>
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
  quick,
  menu,
}: {
  skill: SkillSummary;
  active: boolean;
  byOrder: SkillOrder;
  now: number;
  quick?: RowSwitch;
  menu: RowMenuControl<SkillSummary>;
}) {
  const off = skill.off === true;
  const switchable = quick !== undefined && Boolean(skill.switchable);
  const prefix = skill.invocation.endsWith(skill.name)
    ? skill.invocation.slice(0, skill.invocation.length - skill.name.length)
    : '';
  const said = skill.description ?? skill.fallback;
  const hints = skill.problems.length;
  return (
    <li className="group/row relative min-w-0" {...menu.triggers(skill)}>
      <Link
        to="/skills/{-$id}"
        params={{ id: skill.id }}
        data-skill-link={skill.id}
        data-row-focus=""
        data-active={active}
        data-off={off}
        aria-current={active ? 'page' : undefined}
        className={cn(
          'flex min-w-0 flex-col rounded-xl px-3 py-1 no-underline outline-none transition-colors hover:bg-fill/60 focus-visible:ring-2 focus-visible:ring-ring/50 data-[active=true]:bg-fill pointer-coarse:py-2',
          'text-foreground [-webkit-touch-callout:none]',
          switchable ? 'pointer-coarse:pr-24' : 'pointer-coarse:pr-12',
        )}
      >
        <span
          className={cn(
            'flex min-w-0 items-baseline gap-1.5 text-[0.875rem] leading-5',
            off && 'opacity-60',
          )}
        >
          <span className="min-w-0 flex-1 truncate font-medium">
            {prefix && <span className="font-normal text-muted-foreground">{prefix}</span>}
            {skill.name}
          </span>
          {off && (
            <span className="shrink-0 self-center rounded-md bg-fill px-1.5 font-medium text-[0.6875rem] text-muted-foreground leading-4">
              {SKILLS.offMark}
            </span>
          )}
          {skill.vitrine && (
            <span title={SKILLS.vitrine} className="self-center">
              <Mark className="size-3.5" />
              <span className="sr-only">, {SKILLS.vitrineMark}</span>
            </span>
          )}
          {skill.format === 'command' && (
            <span className="shrink-0 text-[0.6875rem] text-muted-foreground">
              {SKILLS.command}
            </span>
          )}
          {hints > 0 && (
            <span
              title={SKILLS.hintCount(hints)}
              className="inline-flex shrink-0 items-center gap-0.5 self-center text-[0.6875rem] text-muted-foreground tabular-nums"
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
            off && 'opacity-60',
          )}
        >
          {said ?? SKILLS.fallbackNote}
        </span>
      </Link>
      {switchable && quick && <QuickSwitch skill={skill} quick={quick} />}
      {/* After the switch, so Tab meets the row's own switch first. */}
      <MoreButton
        name={skill.invocation}
        expanded={menu.isOpenFor(skill)}
        onOpen={(button) => menu.openAt(skill, button, 'button')}
        className={cn(
          'absolute top-1/2 size-7 -translate-y-1/2 bg-card opacity-0 shadow-xs focus-visible:opacity-100 group-focus-within/row:opacity-100 group-hover/row:opacity-100 data-[state=open]:opacity-100 pointer-coarse:size-11 pointer-coarse:bg-transparent pointer-coarse:opacity-100 pointer-coarse:shadow-none',
          switchable ? 'right-9.5 pointer-coarse:right-12' : 'right-1.5',
        )}
      />
    </li>
  );
}
