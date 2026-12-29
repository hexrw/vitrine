// The skills as the list shows them: under their source's heading (Personal, each project, each
// plugin), which folds; each row with its name (a plugin's prefix in grey), its description on a
// second line, Vitrine's mark when Vitrine installed it, how many hints it has, and one fact at
// its end that follows the order chosen: uses, when last used or when last changed. A skill turned
// off is dimmed and marked Off; each row's switch button (shown on hover or focus, always on a
// touch screen) turns it, or its plugin, off and on. Its menu (a right-click, the menu key,
// Shift+F10, a long press or its "more" button) holds the same, the copies, and Copy to, Move to
// and Delete through the skill page's own dialogs. On a touch screen every row and heading is
// 44px tall.
import type { SkillActions, SkillSummary } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import {
  ChevronRight,
  Copy,
  FolderInput,
  FolderOpen,
  Lightbulb,
  PanelTop,
  Power,
  PowerOff,
  SquareArrowOutUpRight,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import { skillQuery, skillsQuery } from '@/api/skills';
import { Mark } from '@/components/brand';
import { oneTabStop } from '@/components/one-tab-stop';
import { GROUP } from '@/components/page-group';
import {
  MenuEntries,
  MoreButton,
  RowMenu,
  type RowMenuControl,
  useRowMenu,
} from '@/components/row-menu';
import { SkipTarget } from '@/components/skip-links';
import { isPairedDevice } from '@/features/remote/caller';
import { formatDate, stamp } from '@/lib/format';
import { ROW_MENU } from '@/lib/glossary-menus';
import { SKILLS } from '@/lib/glossary-skills';
import { focusAfter } from '@/lib/row-menu';
import { type SkillAction, skillMenu } from '@/lib/skill-menu';
import type { SkillGroup, SkillOrder } from '@/lib/skills-list';
import { cn } from '@/lib/utils';
import { copyText } from '../terminal/clipboard';
import { SkillDeleteDialog, SkillMoveDialog } from './skill-actions';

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
  return formatDate(ms, { year: 'never' });
}

/** A row's quick switch: what it does, and the plugin's name when it turns a plugin. */
export interface RowSwitch {
  onSwitch: (skill: SkillSummary, on: boolean) => void;
  pluginOf: (skill: SkillSummary) => string | null;
}

/** The list is one Tab stop: Tab enters at the skill open, ↑ ↓ move, Tab walks a row, then out. */
const SKILL_KEYS = oneTabStop({
  items: '[data-skill-link], [data-group-heading]',
  current: ['[data-skill-link][data-active="true"]', '[data-skill-link]'],
  keepTab: 'li',
});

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
  const order = groups.flatMap((g) => (g.collapsed ? [] : g.skills.map((s) => s.id)));
  return (
    <div
      className="grid grid-cols-[minmax(0,1fr)] gap-2"
      data-page-list='[data-skill-link][data-active="true"]'
      {...SKILL_KEYS}
    >
      <SkipTarget />
      <SkillRowMenu menu={menu} quick={quick} selected={selected} order={order} />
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
            <h2 className="sticky top-0 z-[2] bg-(--glass) py-0.5">
              <button
                type="button"
                aria-expanded={!group.collapsed}
                data-group-heading={group.key}
                onClick={() => onToggleGroup(group.key)}
                className="flex h-7 w-full min-w-0 items-center gap-1.5 rounded-md px-2 text-left text-muted-foreground outline-none hover:bg-fill focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:h-11"
              >
                <ChevronRight
                  aria-hidden="true"
                  className={cn(
                    'size-3.5 shrink-0 text-muted-foreground transition-transform duration-[var(--duration-ui)]',
                    !group.collapsed && 'rotate-90',
                  )}
                />
                <span className="min-w-0 truncate font-semibold text-xs phone:text-sm">
                  {group.label}
                </span>
                <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
                  <span className="sr-only">, </span>
                  {group.skills.length}
                  <span className="sr-only"> {group.skills.length === 1 ? 'skill' : 'skills'}</span>
                </span>
                {group.collapsed && group.skills.some((s) => s.id === selected) && (
                  <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-link" />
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

type Managing = { kind: 'copy' | 'move' | 'delete'; skill: SkillSummary; actions: SkillActions };

/** The list's menu, for the row it opened on, and the dialogs its Copy to, Move to and Delete open. */
function SkillRowMenu({
  menu,
  quick,
  selected,
  order,
}: {
  menu: RowMenuControl<SkillSummary>;
  quick?: RowSwitch;
  selected: string | null;
  /** The rows shown, in order: the focus moves to the next when one is deleted. */
  order: readonly string[];
}) {
  const navigate = useNavigate();
  const data = useQuery(skillsQuery).data;
  const [managing, setManaging] = useState<Managing | null>(null);
  const go = (id: string | null) =>
    void navigate({ to: '/skills/{-$id}', params: { id: id ?? undefined } });
  /**
   * Where the dialogs send the owner afterwards: a skill moved opens where it went; a skill deleted
   * leaves the page on the list when it was open, and the focus on the next row. A copy stays.
   */
  const after = (skill: SkillSummary) => (to: string | null) => {
    if (to === null) {
      if (selected === skill.id) go(null);
      const next = focusAfter(order, [skill.id]);
      if (next) requestAnimationFrame(() => skillLink(next)?.focus());
    } else if (to !== skill.id) go(to);
  };
  const run = (skill: SkillSummary, id: SkillAction, actions: SkillActions | null) => {
    switch (id) {
      case 'copyTo':
      case 'moveTo':
      case 'delete':
        if (actions) {
          const kind = id === 'copyTo' ? 'copy' : id === 'moveTo' ? 'move' : 'delete';
          setManaging({ kind, skill, actions });
        }
        return;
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
    <>
      <RowMenu menu={menu} label={(skill) => ROW_MENU.menuFor(skill.invocation)}>
        {(skill) => (
          <SkillEntries
            skill={skill}
            plugin={skill.switchable === 'plugin' ? (quick?.pluginOf(skill) ?? null) : null}
            switchable={quick !== undefined}
            manage={data !== undefined}
            run={run}
          />
        )}
      </RowMenu>
      {managing && data && managing.kind !== 'delete' && (
        <SkillMoveDialog
          action={managing.kind}
          skill={managing.skill}
          data={data}
          onClose={() => setManaging(null)}
          onOpen={after(managing.skill)}
        />
      )}
      {managing?.kind === 'delete' && (
        <SkillDeleteDialog
          skill={managing.skill}
          actions={managing.actions}
          onClose={() => setManaging(null)}
          onOpen={after(managing.skill)}
        />
      )}
    </>
  );
}

/** A row's entries, with what the skill's page allows read as the menu opens. */
function SkillEntries({
  skill,
  plugin,
  switchable,
  manage,
  run,
}: {
  skill: SkillSummary;
  plugin: string | null;
  switchable: boolean;
  /** Copy to, Move to and Delete are offered (the list's answer, which their dialogs need, is in). */
  manage: boolean;
  run: (skill: SkillSummary, id: SkillAction, actions: SkillActions | null) => void;
}) {
  const detail = useQuery({ ...skillQuery(skill.id), enabled: manage });
  const actions = detail.data?.actions ?? null;
  return (
    <MenuEntries<SkillAction>
      entries={skillMenu(skill, {
        plugin,
        switchable,
        away: isPairedDevice(),
        ...(manage ? { actions, actionsError: detail.error?.message ?? null } : {}),
      })}
      run={(id) => run(skill, id, actions)}
      icons={{
        open: PanelTop,
        openTab: SquareArrowOutUpRight,
        switch: skill.off === true ? Power : PowerOff,
        copyTo: Copy,
        moveTo: FolderInput,
        copyName: Copy,
        copyPath: FolderOpen,
        delete: Trash2,
      }}
    />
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
    <ul aria-label={label} className={cn(GROUP, 'grid grid-cols-[minmax(0,1fr)]')}>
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
      className="absolute top-1/2 right-1.5 grid size-7 -translate-y-1/2 place-items-center rounded-sm bg-popover text-muted-foreground opacity-0 outline-none transition-opacity hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset group-hover/row:opacity-100 pointer-coarse:size-11 pointer-coarse:bg-transparent pointer-coarse:opacity-100 pointer-coarse:shadow-none"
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
  // On a paired device the row's menu says why; no button shows for what only the Mac may do.
  const switchable = quick !== undefined && Boolean(skill.switchable) && !isPairedDevice();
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
          'flex min-h-(--row-two-h) min-w-0 flex-col justify-center rounded-sm px-2 py-1 no-underline outline-none hover:bg-fill focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-[active=true]:bg-fill-strong',
          'text-foreground [-webkit-touch-callout:none]',
          switchable ? 'pointer-coarse:pr-24' : 'pointer-coarse:pr-12',
        )}
      >
        <span
          className={cn(
            'flex min-w-0 items-baseline gap-1.5 text-sm',
            off && 'text-muted-foreground',
          )}
        >
          <span className="min-w-0 flex-1 truncate">
            {prefix && <span className="font-normal text-muted-foreground">{prefix}</span>}
            {skill.name}
          </span>
          {off && (
            <span className="shrink-0 self-center text-muted-foreground text-xs leading-4">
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
            <span className="shrink-0 text-xs text-muted-foreground">{SKILLS.command}</span>
          )}
          {hints > 0 && (
            <span
              title={SKILLS.hintCount(hints)}
              className="inline-flex shrink-0 items-center gap-0.5 self-center text-xs text-muted-foreground tabular-nums"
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
            said ? 'text-muted-foreground' : 'text-muted-foreground italic',
            off && 'text-muted-foreground',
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
          'absolute top-1/2 size-7 -translate-y-1/2 bg-popover opacity-0 focus-visible:opacity-100 group-focus-within/row:opacity-100 group-hover/row:opacity-100 data-[state=open]:opacity-100 pointer-coarse:size-11 pointer-coarse:bg-transparent pointer-coarse:opacity-100 pointer-coarse:shadow-none',
          switchable ? 'right-9.5 pointer-coarse:right-12' : 'right-1.5',
        )}
      />
    </li>
  );
}
