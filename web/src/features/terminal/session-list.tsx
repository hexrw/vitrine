// The sessions in Vitrine's terminals as the list shows them: what needs the owner first, then
// under their group's heading (a project, a state, or none), a card for each (session-card.tsx):
// its mark and its title at the left, the state's mark and how long since it last did something at
// the right, before them one warning when there is one (lib/session-row.ts). A second line only for
// what asks, works, failed, runs elsewhere or has a wake-up due; everything else known about it is
// in the card's tooltip and its description. A card's colour is its mark's and says which session it
// is, never its state; opening one changes no card's height, so the list stays where it is. Its menu
// (session-menu.tsx: a right-click, the menu key, Shift+F10, a long press or the card's "more"
// button, which stands in the age's place on hover). Cmd or Ctrl click chooses a card, Shift click
// the cards from the last one chosen, for Done on several at once. In the owner's own order (By
// hand) a card drags to a new place within its group (Space on the handle, then the arrows, from the
// keyboard). The sessions branched from one come under its card (lib/threads.ts), folded behind a
// line of their own that counts them; the cards themselves are the same. The owner's teams
// (docs/teams.md) stand first, each under a heading of its own; a row dragged onto one goes in, once
// they say so. On a touch screen every control is 44px tall.
import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  DragOverlay,
  KeyboardSensor,
  type Modifier,
  PointerSensor,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  SortableContext,
  type SortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type {
  AutoAcceptVia,
  HostedBacking,
  HostedSession,
  RewoundSession,
  SessionGroup,
  TeamBrief,
  ThreadSession,
} from '@shared/types';
import { Link } from '@tanstack/react-router';
import {
  Check,
  ChevronRight,
  Folder,
  FolderOpen,
  GripVertical,
  Plus,
  Split,
  Undo2,
} from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Doing } from '@/api/now';
import { CacheMark } from '@/components/cache-mark';
import { IconMark } from '@/components/icon-mark';
import { LongMark } from '@/components/long-mark';
import { oneTabStop } from '@/components/one-tab-stop';
import { MoreButton, type RowMenuControl, useRowMenu } from '@/components/row-menu';
import { useSkipTarget } from '@/components/skip-links';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { PaneView } from '@/features/chat/pane-switch';
import { openIconPicker } from '@/features/icons/picker-host';
import { useMode } from '@/hooks/use-mode';
import { useNow } from '@/hooks/use-now';
import type { ComputerGroup as ComputerRowsGroup } from '@/lib/computer-rows';
import { CONTEXT_INK, contextFigure, contextMeaning } from '@/lib/context';
import { stamp } from '@/lib/format';
import { CONTEXT } from '@/lib/glossary-context';
import { TEAM } from '@/lib/glossary-team';
import { GROUPS, LIFECYCLE, TERMINAL, THREADS } from '@/lib/glossary-terminal';
import { heavyLabel, heavyTimes, heavyTone } from '@/lib/heavy-mark';
import { automaticTitle, hostedLook, hostedTitle, rowTitle } from '@/lib/hosted';
import { projectMark } from '@/lib/icons';
import type { LifecycleLimits } from '@/lib/lifecycle';
import { partShows } from '@/lib/modes';
import type { NewSessionSeed } from '@/lib/new-session';
import { moveId } from '@/lib/reorder';
import type { CopyFormat } from '@/lib/reply-pieces';
import {
  type DropPlace,
  dropMove,
  groupChoices,
  placeOf,
  placeOfTarget,
  type SessionFolder,
} from '@/lib/session-groups';
import type { HeadingAction } from '@/lib/session-menu';
import { factTone, type RowWarning, rowFailed } from '@/lib/session-row';
import { sessionMark } from '@/lib/session-tint';
import type { SlotRole } from '@/lib/slot';
import { springs } from '@/lib/spring-open';
import {
  dropTeam,
  hasTeamHeadings,
  headWords,
  isLead,
  type TeamHead,
  teamChoices,
  teamKey,
  teamOfTarget,
  workingWords,
} from '@/lib/team';
import {
  activeAtOf,
  NEEDS_KEY,
  projectKey,
  reorderRun,
  shortAgo,
  stateOf,
  staysPut,
  type TerminalGroup,
} from '@/lib/terminal-list';
import {
  headAround,
  strayWords,
  type ThreadRow,
  type ThreadView,
  threadCounts,
  threadRows,
  withBranches,
} from '@/lib/threads';
import { cn } from '@/lib/utils';
import { pullRequestSentence } from '@/lib/work-status';
import { TeamIcon } from '../team/team-icon';
import { ComputerGroup } from './computer-group';
import { useRemindAt } from './context-meter';
import { RenameField } from './rename-field';
import { type ChoiceThere, offerRowMenu } from './row-menu-ask';
import { SelfControlLine } from './self-control-mark';
import { CardFace, cardLink, cardTint, HEADING } from './session-card';
import { HeadingRowMenu, SessionRowMenu } from './session-menu';
import { StateMark } from './state-mark';
import { useRowFacts } from './use-row-facts';

/** A row's link, by session id. */
export const rowLink = (id: string) =>
  document.querySelector<HTMLElement>(`[data-session-link][href$="/${globalThis.CSS.escape(id)}"]`);

export interface SessionListActions {
  open(session: HostedSession): void;
  /** Cmd or Ctrl click: the row in or out of the choice; Shift click: the run from the last one. */
  choose(session: HostedSession, how: 'toggle' | 'range'): void;
  /** Done: the dialog, then archive. */
  done(session: HostedSession): void;
  /** Out of the archive, still asleep. */
  bringBack(session: HostedSession): void;
  keepAwake(session: HostedSession, on: boolean): void;
  /** Told once to go on when a plan limit that stopped it has reset. */
  limitCarryOn(session: HostedSession, on: boolean): void;
  /**
   * The session's own switch: its permission prompts accepted by themselves. On asks first;
   * `via` says where it was asked for (the record of who switched it).
   */
  autoAccept(session: HostedSession, on: boolean, via: AutoAcceptVia): void;
  /** Its prompts declined while the owner is away, or left waiting for them. */
  declineAway(session: HostedSession, on: boolean): void;
  /** Opens the session on its chat or its terminal (the bar's Chat | Terminal). */
  view(session: HostedSession, view: PaneView): void;
  /** Esc, as the prompt box's Interrupt: stops what Claude is doing. */
  interrupt(session: HostedSession): void;
  rename(session: HostedSession, title: string | null): void;
  /** Puts running sessions to sleep; a toast says so, its Wake takes it back. */
  stop(sessions: readonly HostedSession[]): void;
  wake(session: HostedSession): void;
  remove(session: HostedSession): void;
  reorder(ids: string[]): void;
  /**
   * Opens it as its row does (a sleeping one wakes), then: its terminal takes the keys (type),
   * full window, the Activity panel (activity; answer, where what it waits on is answered) or the
   * Copy panel (copy). On the open session full window and the Activity panel switch.
   */
  show(
    session: HostedSession,
    then: 'type' | 'full' | 'list' | 'find' | 'activity' | 'answer' | 'copy' | null,
  ): void;
  /** Its last reply on the clipboard (y, Copy last reply). */
  copyReply(session: HostedSession, format: CopyFormat): void;
  /** The open terminal's selection, as the screen shows it. */
  copySelection(): void;
  /** Selections copy as shown, or clean again. */
  setAsShown(): void;
  /** Its answers waiting for the next prompt, sent now. */
  sendAnswers(session: HostedSession): void;
  /** Continue after a restart cut it off. */
  continueSession(session: HostedSession): void;
  /** Compact: its dialog for a focus, then `/compact <focus>`. */
  compact(session: HostedSession): void;
  /** Its next wake-up: typed now with its note, or cancelled (docs/scheduling.md). */
  wakeUp(session: HostedSession, action: 'now' | 'cancel'): void;
  /** Takes back the sleep or the archive it asked for itself. */
  cancelSelf(session: HostedSession): void;
  /**
   * The same Claude session goes on in a terminal, or through the Agent SDK; the page then shows
   * it in its new kind, or the line that says why not.
   */
  continueIn(session: HostedSession, to: HostedBacking): void;
  /** Its row's "new since you last looked" mark goes. */
  markRead(session: HostedSession): void;
  /** Done on several: the dialog, then archive. */
  doneMany(sessions: readonly HostedSession[]): void;
  bringBackMany(sessions: readonly HostedSession[]): void;
  /** Remove for good: its confirmation, with what would go, then the removal (archived ones). */
  removeForGood(sessions: readonly HostedSession[]): void;
  clearChoice(): void;
  /**
   * Opens the new session dialog with what is known: a project, a folder. `from` takes the focus
   * back when it closes without a session (else what has the focus now).
   */
  newSession(seed: NewSessionSeed, from?: HTMLElement | null): void;
  /** Into a group of their project (its id), or out of their group (null). */
  moveToGroup(sessions: readonly HostedSession[], group: string | null): void;
  /**
   * A new group in their project with them in it (with none, in `projectKey`), its name then
   * edited in place.
   */
  newGroup(sessions: readonly HostedSession[], projectKey?: string): void;
  /** Into a team (docs/teams.md); `ask` first after a drop. One from another team leaves it. */
  addToTeam(sessions: readonly HostedSession[], team: string, ask?: boolean): void;
  /** A new team with them in it: its dialog asks for a name. */
  newTeam(sessions: readonly HostedSession[]): void;
  /** The same of a whole group, under the group's name. */
  teamOfGroup(group: SessionFolder): void;
  leaveTeam(sessions: readonly HostedSession[]): void;
  makeLead(session: HostedSession): void;
  /** The team's page. */
  openTeam(id: string): void;
  renameTeam(id: string, name: string): void;
  /** Its sessions stay; the toast has Undo. */
  endTeam(id: string): void;
  /** Writes to it: the dialog, begun with everyone in it. */
  messageTeam(id: string): void;
  pauseTeam(id: string): void;
  goOnTeam(id: string): void;
}

export interface SessionListProps {
  groups: readonly TerminalGroup[];
  /**
   * Other computers' sessions, after this one's groups (lib/computer-rows.ts computerGroups); a fold
   * goes through `onToggleGroup` with the group's key, as any other's.
   */
  computers?: readonly ComputerRowsGroup[];
  /** Every session's id in the owner's order: what a drag rewrites. */
  allIds: readonly string[];
  /**
   * The page's own list, which Skip to the list reaches (the Sessions page); false in the app's
   * column on another page, whose own list that link reaches.
   */
  pageList?: boolean;
  selected: string | null;
  actions: SessionListActions;
  /** Without the daemon, nothing can be stopped or woken. */
  daemon: boolean;
  /** The session whose title is being edited in place. */
  renaming: string | null;
  onRenaming: (id: string | null) => void;
  /** Rows drag only in the owner's own order; otherwise this says why not. */
  dragOff: string | null;
  /** Grouped by project: the row names its folder rather than its project. */
  byProject: boolean;
  now: number;
  isUnseen: (session: HostedSession) => boolean;
  onToggleGroup: (key: string) => void;
  /** What decides how threads show, and folding or opening one by hand (its first session's id). */
  threads: ThreadView;
  onToggleThread: (head: string, folded: boolean) => void;
  /** Whether a session holds the heavy slot or waits for it. */
  slotRoleOf?: (session: HostedSession) => SlotRole;
  /** What a running session does now and whether it uses a browser (api/now.ts). */
  doingOf?: (session: HostedSession) => Doing | null;
  /** The rows chosen for Done on several at once. */
  chosen?: readonly string[];
  /** The owner's life-cycle limits, for the words that name them. */
  limits?: LifecycleLimits;
  /** How the open session's view stands, for its menu's switches. */
  openView?: { activity: boolean; full: boolean; list?: 'shown' | 'hidden' | null };
  /** The view the open session's pane shows: the row's menu offers the other. */
  paneView?: PaneView;
  /**
   * The owner's groups, every project's: what a row's menu offers to move it to. Absent (an
   * older server): no groups, nothing offered.
   */
  sessionGroups?: readonly SessionGroup[];
  groupActions?: GroupActions;
  /** The teams there are, for the menus; absent while teams are off (or from an older server). */
  teams?: readonly TeamBrief[];
  /** The group or the team (its heading's key) whose name is being edited in place. */
  renamingGroup?: string | null;
  onRenamingGroup?: (id: string | null) => void;
  /** Opens a project's page (its heading's menu), by project id. */
  openProject?: (id: string) => void;
}

/** What the owner's groups do from their headings' menus. */
export interface GroupActions {
  rename(group: SessionFolder, name: string): void;
  /** Up (-1) or down (1) among its project's groups (`ids`, in their order). */
  move(group: SessionFolder, projectKey: string, ids: readonly string[], by: -1 | 1): void;
  /** Removes it: its sessions go back to the project (the toast offers Undo). */
  remove(group: SessionFolder): void;
}

/** The list is one Tab stop: Tab enters at the open session's row, ↑ ↓ move, → its menu button. */
const LIST_KEYS = oneTabStop({
  items: '[data-session-link], [data-group-heading], [data-thread-fold], [data-computer-link]',
  current: ['[data-session-link][data-active="true"]', '[data-session-link]'],
  across: {
    row: '[data-session-row], [data-group-row]',
    right: '[data-row-more], [data-group-new]',
    left: '[data-reorder-handle]',
  },
  keepTab: '[data-session-row], [data-group-row]',
});

/** A heading's menu is a project's, a team's or a group's. */
type HeadingTarget =
  | { kind: 'project'; group: TerminalGroup }
  | { kind: 'team'; group: TerminalGroup; team: TeamHead }
  | { kind: 'group'; folder: SessionFolder; project: string; ids: readonly string[] };

const headingKey = (h: HeadingTarget) => (h.kind === 'group' ? h.folder.key : h.group.key);

/** A dragged row moves up and down only. */
const upDown: Modifier = ({ transform }) => ({ ...transform, x: 0 });

/** Outside the owner's own order the rows do not make room while one is dragged into a group. */
const stayPut: SortingStrategy = () => null;

/**
 * How a heading shows while a row is dragged: null, nothing to do with it; can, the row may be
 * dropped there; over, it goes there if dropped now.
 */
type DropShow = 'can' | 'over' | null;

export function SessionList({ groups, ...props }: SessionListProps) {
  const menu = useRowMenu<HostedSession>((a, b) => a.id === b.id);
  // The Map asks for this menu too (row-menu-ask.ts).
  const { openAt } = menu;
  const ask = useRef(openAt);
  ask.current = openAt;
  // While the menu is open for that very object, Choose and what is for several are the Map's.
  const asked = useRef<{ target: HostedSession; there: ChoiceThere } | null>(null);
  useEffect(
    () =>
      offerRowMenu((s, from, place, there) => {
        const target = { ...s };
        asked.current = { target, there };
        ask.current(target, from, place);
      }),
    [],
  );
  const there =
    menu.state && asked.current?.target === menu.state.target ? asked.current.there : null;
  const headings = useRowMenu<HeadingTarget>((a, b) => headingKey(a) === headingKey(b));
  useSkipTarget(props.pageList !== false);
  const { actions, byProject, sessionGroups, groupActions, teams } = props;
  const shown = groups.flatMap((g) => g.sessions);
  const sessionsOf = (ids: readonly string[]) => shown.filter((s) => ids.includes(s.id));
  // What a row's menu (or the bar's, or the palette) offers to move rows between groups.
  const groupsFor = sessionGroups
    ? (rows: readonly HostedSession[]) =>
        groupChoices(rows, rows.map(projectKey), sessionGroups, byProject)
    : undefined;
  const teamsFor = (rows: readonly HostedSession[]) => teamChoices(rows, teams);
  // Under a team's heading or not, any row can be dragged onto one, where teams are arranged.
  const arranges = partShows('teamArrange', useMode().ctx);
  const intoTeams = arranges && hasTeamHeadings(groups);

  // One drag for the whole list, so a row can go into another group of its project. Several
  // rows chosen move together when one of them is dragged.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const [drag, setDrag] = useState<{ active: string; over: string | null } | null>(null);
  const chosen = props.chosen ?? [];
  const dragged = (id: string) => (chosen.length > 1 && chosen.includes(id) ? chosen : [id]);
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setDrag(null);
    if (!over) return;
    const id = String(active.id);
    const target = String(over.id);
    const joins = intoTeams ? dropTeam(groups, dragged(id), target) : null;
    if (joins) {
      actions.addToTeam(sessionsOf(joins.sessions), joins.team, true);
      return;
    }
    const move = dropMove(groups, dragged(id), target);
    if (move) {
      actions.moveToGroup(sessionsOf(move.sessions), move.group);
      return;
    }
    // Within its own place, in the owner's own order: a new place among its neighbours.
    if (props.dragOff !== null || id === target) return;
    if (staysPut(groups, id)) return;
    // A branch keeps its place under its session; a row dropped on one goes by that session.
    const at = headAround(groups, target, props.threads);
    if (headAround(groups, id, props.threads) !== id || at === id) return;
    const run = runOf(groups, id);
    if (run.includes(at)) actions.reorder(reorderRun(props.allIds, moveId(run, id, at)));
  };
  // Into a team go the rows dragged; into a group their branches with them.
  const going = (active: string, over: string | null) => {
    const ids = dragged(active);
    const joins = over && intoTeams ? dropTeam(groups, ids, over) : null;
    if (joins) return joins.sessions.length;
    return withBranches(groups, sessionsOf(ids), props.threads).length;
  };
  const from = drag ? placeOf(groups, drag.active) : null;
  const overAt = drag?.over ? placeOfTarget(groups, drag.over) : null;
  const dropOf = (place: DropPlace): DropShow => {
    if (!from || from.project !== place.project || from.group === place.group) return null;
    return overAt?.project === place.project && overAt.group === place.group ? 'over' : 'can';
  };
  const dropOfTeam = (group: TerminalGroup): DropShow => {
    if (!drag || !intoTeams) return null;
    if (!dropTeam(groups, dragged(drag.active), `loose:${group.key}`)) return null;
    const over = drag.over ? teamOfTarget(groups, drag.over) : null;
    return over !== null && teamKey(over) === group.key ? 'over' : 'can';
  };

  const rows = { ...props, menu };
  const runHeading = (h: HeadingTarget, id: HeadingAction) => {
    if (h.kind === 'project') {
      if (id === 'fold') props.onToggleGroup(h.group.key);
      else if (id === 'newHere') actions.newSession(groupSeed(h.group));
      else if (id === 'newGroup') actions.newGroup([], h.group.key);
      else if (id === 'openProject' && h.group.key.startsWith('p:')) {
        props.openProject?.(h.group.key.slice(2));
      } else if (id === 'changeIcon') {
        const project = h.group.key.startsWith('p:') ? h.group.sessions[0]?.project : null;
        // The focus goes back to the heading the menu was opened from.
        const from = headings.state?.from;
        if (project) {
          openIconPicker({ kind: 'project', id: project.id, ...projectMark(project) }, from);
        }
      }
      return;
    }
    if (h.kind === 'team') {
      const { id: team } = h.team.brief;
      if (id === 'fold') props.onToggleGroup(h.group.key);
      else if (id === 'openTeam') actions.openTeam(team);
      else if (id === 'newInTeam') actions.newSession({ team });
      else if (id === 'renameTeam') props.onRenamingGroup?.(h.group.key);
      else if (id === 'endTeam') actions.endTeam(team);
      else if (id === 'messageTeam') actions.messageTeam(team);
      else if (id === 'pauseTeam') actions.pauseTeam(team);
      else if (id === 'goOnTeam') actions.goOnTeam(team);
      return;
    }
    const { folder, project, ids } = h;
    if (id === 'fold') props.onToggleGroup(folder.key);
    else if (id === 'rename') props.onRenamingGroup?.(folder.id);
    else if (id === 'moveUp') groupActions?.move(folder, project, ids, -1);
    else if (id === 'moveDown') groupActions?.move(folder, project, ids, 1);
    else if (id === 'remove') groupActions?.remove(folder);
    else if (id === 'teamOfGroup') actions.teamOfGroup(folder);
  };
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[upDown]}
      onDragStart={({ active }) => setDrag({ active: String(active.id), over: null })}
      onDragOver={({ over }) => setDrag((d) => d && { ...d, over: over ? String(over.id) : null })}
      onDragCancel={() => setDrag(null)}
      onDragEnd={onDragEnd}
    >
      <div
        className="grid"
        data-page-list={
          props.pageList === false ? undefined : '[data-session-link][data-active="true"]'
        }
        {...LIST_KEYS}
      >
        <SessionRowMenu
          menu={menu}
          shown={there?.sessions ?? shown}
          chosen={there?.chosen ?? chosen}
          daemon={props.daemon}
          selected={props.selected}
          openView={props.openView}
          paneView={props.paneView}
          isUnseen={props.isUnseen}
          actions={
            there
              ? { ...actions, choose: (s) => there.choose(s), clearChoice: there.clear }
              : actions
          }
          startRename={(s) => props.onRenaming(s.id)}
          groupsFor={groupsFor}
          teamsFor={teamsFor}
          viewOf={(s) => ({
            slot: props.slotRoleOf?.(s) ?? null,
            doing: props.doingOf?.(s) ?? null,
            byProject,
            byCache: props.threads.order === 'cache',
            now: props.now,
            limits: props.limits,
          })}
        />
        <HeadingRowMenu
          menu={headings}
          label={(h) => {
            if (h.kind === 'team') return TEAM.menuFor(h.team.brief.name);
            return h.kind === 'project'
              ? GROUPS.projectMenuFor(h.group.label)
              : GROUPS.menuFor(h.folder.name);
          }}
          of={(h) => {
            if (h.kind === 'team') {
              const { paused } = h.team.brief;
              return { kind: 'team', collapsed: h.group.collapsed, paused };
            }
            return h.kind === 'project'
              ? {
                  kind: 'project',
                  label: h.group.label,
                  collapsed: h.group.collapsed,
                  project: h.group.key.startsWith('p:'),
                  groups: byProject && sessionGroups !== undefined,
                }
              : {
                  kind: 'group',
                  collapsed: h.folder.collapsed,
                  first: h.ids[0] === h.folder.id,
                  last: h.ids.at(-1) === h.folder.id,
                  team: teams !== undefined && h.folder.sessions.length > 0,
                };
          }}
          run={runHeading}
        />
        {groups.map((group) => {
          if (group.key === 'all') {
            const list = (
              <Rows
                key={group.key}
                sessions={group.sessions}
                label={group.label || TERMINAL.list}
                movable={intoTeams}
                {...rows}
              />
            );
            // Under the teams' headings the rows in none have one too: else they read as the last
            // team's. It folds nothing, as the list without groups never does.
            return group.label ? (
              <section key={group.key} aria-label={group.label} className="mt-3">
                <h2 className={cn(HEADING, 'font-semibold')}>{group.label}</h2>
                {list}
              </section>
            ) : (
              list
            );
          }
          if (group.team) {
            const target: HeadingTarget = { kind: 'team', group, team: group.team };
            const { brief, shown: members } = group.team;
            return (
              <section
                key={group.key}
                aria-label={TEAM.menuFor(brief.name)}
                data-group={group.key}
                className="mt-3 first:mt-0"
              >
                <TeamHeading
                  group={group}
                  team={group.team}
                  target={target}
                  menu={headings}
                  renaming={props.renamingGroup === group.key}
                  onRenamed={(name) => {
                    props.onRenamingGroup?.(null);
                    const next = name?.trim();
                    if (next && next !== brief.name) actions.renameTeam(brief.id, next);
                  }}
                  holdsSelected={group.sessions.some((s) => s.id === props.selected)}
                  onToggle={() => props.onToggleGroup(group.key)}
                  onNew={(from) => actions.newSession({ team: brief.id }, from)}
                  drop={dropOfTeam(group)}
                  droppable={intoTeams}
                />
                {!group.collapsed &&
                  (group.sessions.length > 0 ? (
                    <Rows
                      sessions={group.sessions}
                      label={brief.name}
                      movable={intoTeams}
                      leadOnTop
                      {...rows}
                      byProject={false}
                    />
                  ) : (
                    <p className="py-1 pr-2 pl-(--list-indent) text-muted-foreground text-xs">
                      {members > 0
                        ? TEAM.allAbove
                        : arranges
                          ? `${TEAM.empty}. ${TEAM.emptyHow}`
                          : TEAM.empty}
                    </p>
                  ))}
              </section>
            );
          }
          // What needs the owner: the longest wait first, so nothing drags, and each row's details
          // name its project, which no heading over it does.
          if (group.key === NEEDS_KEY) {
            return (
              <section
                key={group.key}
                aria-label={group.label}
                data-group={group.key}
                className="mt-3 first:mt-0"
              >
                <GroupHeading
                  group={group}
                  holdsSelected={group.sessions.some((s) => s.id === props.selected)}
                  onToggle={() => props.onToggleGroup(group.key)}
                  onNew={null}
                  menu={null}
                  target={{ kind: 'project', group }}
                  drop={null}
                  droppable={false}
                />
                {!group.collapsed && (
                  <Rows
                    sessions={group.sessions}
                    label={group.label}
                    movable={intoTeams}
                    {...rows}
                    byProject={false}
                    dragOff={TERMINAL.needsOrder}
                  />
                )}
              </section>
            );
          }
          // In a project with groups, rows move between them in every order.
          const movable = group.folders !== undefined;
          const ids = (group.folders ?? []).map((f) => f.id);
          const target: HeadingTarget = { kind: 'project', group };
          return (
            <section
              key={group.key}
              aria-label={group.label}
              data-group={group.key}
              className="mt-3 first:mt-0"
            >
              <GroupHeading
                group={group}
                holdsSelected={group.sessions.some((s) => s.id === props.selected)}
                onToggle={() => props.onToggleGroup(group.key)}
                onNew={byProject ? (from) => actions.newSession(groupSeed(group), from) : null}
                menu={byProject ? headings : null}
                target={target}
                drop={movable ? dropOf({ project: group.key, group: null }) : null}
                droppable={movable}
              />
              {!group.collapsed &&
                (group.folders ? (
                  <>
                    <Rows
                      sessions={group.loose ?? []}
                      label={group.label}
                      movable
                      handle={GROUPS.drag}
                      {...rows}
                    />
                    {group.folders.map((folder) => (
                      <GroupSection
                        key={folder.id}
                        folder={folder}
                        target={{ kind: 'group', folder, project: group.key, ids }}
                        menu={headings}
                        renaming={props.renamingGroup === folder.id}
                        onRenamed={(name) => {
                          props.onRenamingGroup?.(null);
                          const next = name?.trim();
                          if (next) groupActions?.rename(folder, next);
                        }}
                        onToggle={() => props.onToggleGroup(folder.key)}
                        drop={dropOf({ project: group.key, group: folder.id })}
                      >
                        <Rows
                          sessions={folder.sessions}
                          label={folder.name}
                          movable
                          handle={GROUPS.drag}
                          {...rows}
                        />
                      </GroupSection>
                    ))}
                  </>
                ) : (
                  <Rows
                    sessions={group.sessions}
                    label={group.label}
                    movable={intoTeams}
                    {...rows}
                  />
                ))}
            </section>
          );
        })}
        {props.computers?.map((group) => (
          <ComputerGroup
            key={group.key}
            group={group}
            now={props.now}
            onToggle={() => props.onToggleGroup(group.key)}
          />
        ))}
      </div>
      {/* Over the page, so no box of the list clips or offsets it. */}
      {createPortal(
        <DragOverlay modifiers={[upDown]} dropAnimation={null}>
          {drag ? (
            <DragGhost
              session={shown.find((x) => x.id === drag.active)}
              more={going(drag.active, drag.over) - 1}
            />
          ) : null}
        </DragOverlay>,
        document.body,
      )}
    </DndContext>
  );
}

/** What follows the pointer while a row is dragged: its title, and how many more go with it. */
function DragGhost({ session, more }: { session: HostedSession | undefined; more: number }) {
  if (!session) return null;
  const { ticket, name } = rowTitle(session);
  return (
    <div className="flex h-full cursor-grabbing items-center gap-2 rounded-(--list-radius) bg-popover px-4 text-sm shadow-md ring-1 ring-(--glass-line)">
      <GripVertical aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate">
        {ticket && (
          <>
            <span className="mr-0.5 font-semibold">{ticket}</span>{' '}
          </>
        )}
        {name}
      </span>
      {more > 0 && <span className="shrink-0 fact">+{more}</span>}
    </div>
  );
}

/** The ids of the rows sharing a session's place (its team, group, or its project's rows in none). */
function runOf(groups: readonly TerminalGroup[], id: string): string[] {
  for (const g of groups) {
    if (!g.sessions.some((s) => s.id === id)) continue;
    const place = g.folders?.find((f) => f.sessions.some((s) => s.id === id))?.sessions;
    return (place ?? (g.folders ? g.loose : g.sessions) ?? []).map((s) => s.id);
  }
  return [];
}

/** A project group's new session: in its project, or in the folder of a group without one. */
function groupSeed(group: TerminalGroup): NewSessionSeed {
  if (group.key.startsWith('p:')) return { project: group.key.slice(2) };
  return { folder: group.sessions[0]?.cwd ?? null };
}

/** A heading's look while a row is dragged: a dashed edge where it may go, the accent where it will. */
const DROP: Record<'can' | 'over', string> = {
  can: 'outline-1 outline-dashed outline-ring/60 -outline-offset-1',
  over: 'bg-tint outline-2 outline-solid outline-ring -outline-offset-2',
};

/**
 * A group's heading: folds it; says how many it holds and how many of them need the owner. By
 * project, a + at its end starts a session in that project, and its menu (a right-click, its "more"
 * button) holds that, a new group, its page and folding. In a project with groups, a row dropped
 * on it leaves its group.
 */
function GroupHeading({
  group,
  holdsSelected,
  onToggle,
  onNew,
  menu,
  target,
  drop,
  droppable,
}: {
  group: TerminalGroup;
  holdsSelected: boolean;
  onToggle: () => void;
  onNew: ((from: HTMLElement) => void) | null;
  menu: RowMenuControl<HeadingTarget> | null;
  target: HeadingTarget;
  drop: DropShow;
  droppable: boolean;
}) {
  const place = useDroppable({ id: `loose:${group.key}`, disabled: !droppable });
  // A project's group shows the project's mark.
  const project = group.key.startsWith('p:') ? group.sessions[0]?.project : null;
  return (
    <h2
      ref={place.setNodeRef}
      data-group-row=""
      data-drop={drop ?? undefined}
      {...(menu ? menu.triggers(target) : {})}
      className={cn(
        'group/heading sticky top-0 z-[2] flex items-center rounded-(--list-radius) bg-sidebar',
        drop && DROP[drop],
      )}
    >
      <button
        type="button"
        aria-expanded={!group.collapsed}
        title={group.key === NEEDS_KEY ? TERMINAL.needsTip : undefined}
        data-group-heading={group.key}
        onClick={onToggle}
        className={HEADING}
      >
        {project?.icon && <IconMark {...projectMark(project)} size="line" />}
        <span
          className={cn(
            'min-w-0 truncate font-semibold',
            group.key === NEEDS_KEY && 'text-waiting-ink',
          )}
        >
          {group.label}
        </span>
        {group.key === NEEDS_KEY ? (
          // In words: To do counts more than the sessions that ask now, so a bare number would read
          // as To do's.
          <span className="shrink-0">
            <span className="sr-only">, </span>
            {TERMINAL.needCount(group.sessions.length)}
          </span>
        ) : (
          <span className="shrink-0 tabular-nums">
            <span className="sr-only">, </span>
            {group.sessions.length}
            <span className="sr-only"> {group.sessions.length === 1 ? 'session' : 'sessions'}</span>
          </span>
        )}
        <ChevronRight
          aria-hidden="true"
          className={cn('size-3 shrink-0', !group.collapsed && 'rotate-90')}
        />
        {holdsSelected && group.collapsed && (
          <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-link" />
        )}
        {drop === 'over' && <span className="sr-only">, {GROUPS.dropOut}</span>}
        {group.needs > 0 && group.key !== NEEDS_KEY && (
          <span className="ml-auto shrink-0 text-waiting-ink text-xs">
            <span className="sr-only">, </span>
            {TERMINAL.needCount(group.needs)}
          </span>
        )}
      </button>
      {onNew && (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={TERMINAL.newIn(group.label)}
          title={TERMINAL.newIn(group.label)}
          data-group-new={group.key}
          onClick={(event) => onNew(event.currentTarget)}
          // On hover and focus, as its menu; always there under a finger, 44 px.
          className="size-6 shrink-0 text-muted-foreground opacity-0 hover:text-foreground focus-visible:opacity-100 group-hover/heading:opacity-100 pointer-coarse:size-11 pointer-coarse:opacity-100"
        >
          <Plus aria-hidden="true" />
        </Button>
      )}
      {menu && (
        <MoreButton
          name={GROUPS.projectMenuFor(group.label)}
          expanded={menu.isOpenFor(target)}
          onOpen={(button) => menu.openAt(target, button, 'button')}
          className="size-6 shrink-0 text-muted-foreground opacity-0 hover:text-foreground focus-visible:opacity-100 group-hover/heading:opacity-100 data-[state=open]:opacity-100 max-md:opacity-100 pointer-coarse:size-11 pointer-coarse:opacity-100"
        />
      )}
    </h2>
  );
}

/**
 * A team's heading (docs/teams.md): its mark and its name, whether it is paused, how many of its
 * sessions work and, in a word, how many say they are blocked; it folds as a project's does. Its +
 * starts a session in the team, its menu opens its page, writes to it, pauses, renames and ends it. A
 * row dropped on it goes in.
 */
function TeamHeading({
  group,
  team,
  target,
  menu,
  renaming,
  onRenamed,
  holdsSelected,
  onToggle,
  onNew,
  drop,
  droppable,
}: {
  group: TerminalGroup;
  team: TeamHead;
  target: HeadingTarget;
  menu: RowMenuControl<HeadingTarget>;
  renaming: boolean;
  onRenamed: (name: string | null) => void;
  holdsSelected: boolean;
  onToggle: () => void;
  onNew: (from: HTMLElement) => void;
  drop: DropShow;
  droppable: boolean;
}) {
  const place = useDroppable({ id: `loose:${group.key}`, disabled: !droppable });
  const { brief, blocked } = team;
  const counts = workingWords(team);
  const heading = useRef<HTMLButtonElement>(null);
  const button =
    'size-6 shrink-0 text-muted-foreground opacity-0 hover:text-foreground focus-visible:opacity-100 group-hover/heading:opacity-100 data-[state=open]:opacity-100 max-md:opacity-100 pointer-coarse:size-11 pointer-coarse:opacity-100';
  return (
    <h2
      ref={place.setNodeRef}
      data-group-row=""
      data-team={brief.id}
      data-drop={drop ?? undefined}
      {...(renaming ? {} : menu.triggers(target))}
      className={cn(
        'group/heading sticky top-0 z-[2] flex items-center rounded-(--list-radius) bg-sidebar',
        drop && DROP[drop],
      )}
    >
      {renaming ? (
        <RenameField
          className="flex-1 py-0.5 pr-1 pl-3"
          title={brief.name}
          placeholder={brief.name}
          label={TEAM.rename}
          onDone={(name, how) => {
            onRenamed(name);
            if (how !== 'blur') requestAnimationFrame(() => heading.current?.focus());
          }}
        />
      ) : (
        <>
          <button
            ref={heading}
            type="button"
            aria-expanded={!group.collapsed}
            title={[brief.name, headWords(team), ...(brief.goal ? [brief.goal] : [])].join('\n')}
            data-group-heading={group.key}
            onClick={onToggle}
            className={HEADING}
          >
            <TeamIcon team={brief} />
            <span className="min-w-0 truncate font-semibold">{brief.name}</span>
            {brief.paused && (
              <span data-team-paused="" className="shrink-0 font-medium text-foreground">
                <span className="sr-only">, </span>
                {TEAM.paused}
              </span>
            )}
            {counts && (
              <span className="shrink-0 tabular-nums">
                <span className="sr-only">, </span>
                {counts}
              </span>
            )}
            <ChevronRight
              aria-hidden="true"
              className={cn('size-3 shrink-0', !group.collapsed && 'rotate-90')}
            />
            {holdsSelected && group.collapsed && (
              <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-link" />
            )}
            {drop === 'over' && <span className="sr-only">, {TEAM.dropInto(brief.name)}</span>}
            {(blocked > 0 || group.needs > 0) && (
              <span className="ml-auto flex shrink-0 items-center gap-1.5">
                {blocked > 0 && (
                  <span data-team-blocked="" className="font-medium text-foreground">
                    <span className="sr-only">, </span>
                    {TEAM.blocked(blocked)}
                  </span>
                )}
                {group.needs > 0 && (
                  <span className="text-waiting-ink">
                    <span className="sr-only">, </span>
                    {TERMINAL.needCount(group.needs)}
                  </span>
                )}
              </span>
            )}
          </button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={TERMINAL.newIn(brief.name)}
            title={TERMINAL.newIn(brief.name)}
            data-group-new={group.key}
            onClick={(event) => onNew(event.currentTarget)}
            className={button}
          >
            <Plus aria-hidden="true" />
          </Button>
          <MoreButton
            name={TEAM.menuFor(brief.name)}
            expanded={menu.isOpenFor(target)}
            onOpen={(at) => menu.openAt(target, at, 'button')}
            className={button}
          />
        </>
      )}
    </h2>
  );
}

/**
 * A group the owner made inside a project: its heading, quieter than the project's (no weight, the
 * muted ink, a folder's mark), folds it and says how many it holds; folded, also how many need the
 * owner and how many work. Its menu (a right-click, its "more" button) renames, moves and removes
 * it. Its rows sit under it, set in by a faint rule; a row dropped on its heading or rows goes in.
 */
function GroupSection({
  folder,
  target,
  menu,
  renaming,
  onRenamed,
  onToggle,
  drop,
  children,
}: {
  folder: SessionFolder;
  target: HeadingTarget;
  menu: RowMenuControl<HeadingTarget>;
  renaming: boolean;
  onRenamed: (name: string | null) => void;
  onToggle: () => void;
  drop: DropShow;
  children: ReactNode;
}) {
  const place = useDroppable({ id: `group:${folder.id}` });
  const n = folder.sessions.length;
  const Mark = folder.collapsed ? Folder : FolderOpen;
  return (
    <section aria-label={folder.name} data-folder={folder.id} className="mt-1">
      <h3
        ref={place.setNodeRef}
        data-group-row=""
        data-drop={drop ?? undefined}
        {...(renaming ? {} : menu.triggers(target))}
        className={cn(
          'group/heading flex items-center rounded-(--list-radius)',
          drop && DROP[drop],
        )}
      >
        {renaming ? (
          <RenameField
            className="flex-1 py-0.5 pr-1 pl-3"
            title={folder.name}
            placeholder={folder.name}
            label={GROUPS.rename}
            onDone={(name) => onRenamed(name)}
          />
        ) : (
          <button
            type="button"
            aria-expanded={!folder.collapsed}
            data-group-heading={folder.key}
            onClick={onToggle}
            className={cn(HEADING, 'hover:text-foreground')}
          >
            <Mark aria-hidden="true" className="size-3.5 shrink-0" />
            <span className="min-w-0 truncate">{folder.name}</span>
            <span className="shrink-0 tabular-nums">
              <span className="sr-only">, </span>
              {n}
              <span className="sr-only"> {n === 1 ? 'session' : 'sessions'}</span>
            </span>
            <ChevronRight
              aria-hidden="true"
              className={cn('size-3 shrink-0', !folder.collapsed && 'rotate-90')}
            />
            {drop === 'over' && <span className="sr-only">, {GROUPS.dropInto(folder.name)}</span>}
            {folder.collapsed && (folder.needs > 0 || folder.working > 0) && (
              <span className="ml-auto flex shrink-0 items-center gap-1.5">
                {folder.working > 0 && (
                  <span className="inline-flex items-center gap-1 text-xs tabular-nums">
                    <StateMark state="working" />
                    <span className="sr-only">, </span>
                    {GROUPS.working(folder.working)}
                  </span>
                )}
                {folder.needs > 0 && (
                  <span className="text-waiting-ink text-xs">
                    <span className="sr-only">, </span>
                    {TERMINAL.needCount(folder.needs)}
                  </span>
                )}
              </span>
            )}
          </button>
        )}
        {!renaming && (
          <MoreButton
            name={GROUPS.menuFor(folder.name)}
            expanded={menu.isOpenFor(target)}
            onOpen={(button) => menu.openAt(target, button, 'button')}
            className="size-6 shrink-0 opacity-0 focus-visible:opacity-100 group-hover/heading:opacity-100 data-[state=open]:opacity-100 max-md:opacity-100 pointer-coarse:size-11 pointer-coarse:opacity-100"
          />
        )}
      </h3>
      {!folder.collapsed &&
        (n > 0 ? (
          <div className="ml-4 border-(--glass-line) border-l pl-2">{children}</div>
        ) : (
          <p className="py-1 pr-2 pl-9 text-muted-foreground text-xs">{GROUPS.empty}</p>
        ))}
    </section>
  );
}

/**
 * Rows that share a place: a heading's, or a group's. They reorder among themselves in the owner's
 * own order; `movable`, they also go into another group of their project, in every order.
 */
function Rows({
  sessions,
  label,
  movable,
  handle = TEAM.drag,
  leadOnTop = false,
  selected,
  actions,
  renaming,
  onRenaming,
  dragOff,
  byProject,
  now,
  isUnseen,
  slotRoleOf,
  doingOf,
  chosen,
  limits,
  threads,
  onToggleThread,
  menu,
}: Omit<
  SessionListProps,
  | 'groups'
  | 'computers'
  | 'onToggleGroup'
  | 'openView'
  | 'paneView'
  | 'daemon'
  | 'sessionGroups'
  | 'groupActions'
  | 'teams'
  | 'renamingGroup'
  | 'onRenamingGroup'
  | 'openProject'
> & {
  sessions: readonly HostedSession[];
  label: string;
  movable: boolean;
  /** What dragging a row does outside the owner's own order, where it is `movable`. */
  handle?: string;
  /** Under a team's heading, where its lead has no other place to drag to. */
  leadOnTop?: boolean;
  menu: RowMenuControl<HostedSession>;
}) {
  if (sessions.length === 0) return null;
  const isNews = (s: HostedSession) => s.id !== selected && isUnseen(s);
  const row = (s: HostedSession, off: string | null, below?: ReactNode) => (
    <Row
      key={s.id}
      session={s}
      active={s.id === selected}
      renaming={renaming === s.id}
      setRenaming={(on) => onRenaming(on ? s.id : null)}
      actions={actions}
      dragOff={off}
      movable={movable}
      handle={handle}
      byProject={byProject}
      byCache={threads.order === 'cache'}
      now={now}
      unseen={isNews(s)}
      slot={slotRoleOf?.(s) ?? null}
      doing={doingOf?.(s) ?? null}
      chosen={chosen?.includes(s.id) ?? false}
      choosing={(chosen?.length ?? 0) > 0}
      limits={limits}
      menu={menu}
    >
      {below}
    </Row>
  );
  const shown = threadRows(sessions, threads);
  return (
    <SortableContext
      items={shown.map((r) => r.session.id)}
      strategy={dragOff === null ? verticalListSortingStrategy : stayPut}
    >
      <ul aria-label={label} className="grid gap-(--session-gap)">
        {shown.map((r) =>
          row(
            r.session,
            dragOff ?? (leadOnTop && isLead(r.session) ? TEAM.leadOnTop : null),
            <>
              {r.strayOf && <BranchLine of={r.strayOf} />}
              {(r.branches.length > 0 || r.before.length > 0) && (
                <ThreadBranches
                  row={r}
                  holdsSelected={r.branches.some((s) => s.id === selected)}
                  unseen={r.branches.some(isNews)}
                  onToggle={() => onToggleThread(r.session.id, r.folded)}
                >
                  {r.branches.map((s) => row(s, THREADS.dragOff))}
                  {r.before.map((was) => (
                    <BeforeLine key={was.id} was={was} />
                  ))}
                </ThreadBranches>
              )}
            </>,
          ),
        )}
      </ul>
    </SortableContext>
  );
}

/** Under the row of a branch whose thread is not here (another group, gone): what it came from. */
function BranchLine({ of }: { of: ThreadSession }) {
  const text = strayWords(of);
  return (
    <p
      data-branch-of={of.id}
      title={text}
      className="flex min-w-0 items-center gap-1 pr-2 pb-1 pl-(--list-indent) text-muted-foreground text-xs"
    >
      <Split aria-hidden="true" className="size-3 shrink-0" />
      <span className="truncate">{text}</span>
    </p>
  );
}

/** The conversation as it was before a rewind: no session runs it, so it opens on its own page. */
function BeforeLine({ was }: { was: RewoundSession }) {
  const now = useNow();
  return (
    <li data-before-rewind={was.id} className="min-w-0">
      <Link
        to="/s/$id"
        params={{ id: was.id }}
        className="flex h-6 min-w-0 items-center gap-1.5 rounded-(--list-radius) px-2 text-muted-foreground text-xs outline-none hover:bg-fill hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:h-11"
      >
        <Undo2 aria-hidden="true" className="size-3 shrink-0" />
        <span className="truncate">{was.title ?? THREADS.unknown}</span>
        <span className="shrink-0">
          {THREADS.before} · {stamp(was.at, now)}
        </span>
      </Link>
    </li>
  );
}

/**
 * The branches of a session under its row: the line that counts and folds them (one of the list's
 * stops: the arrows reach it, Enter or Space turns it), then their rows, set in by a faint rule.
 * Folded, it says what they ask for, as a folded group does.
 */
function ThreadBranches({
  row,
  holdsSelected,
  unseen,
  onToggle,
  children,
}: {
  row: ThreadRow;
  /** The open session is one of them. */
  holdsSelected: boolean;
  unseen: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const { session, branches, before, folded } = row;
  const title = hostedTitle(session);
  const { needs, working } = threadCounts(branches);
  const count = [
    branches.length > 0 ? THREADS.count(branches.length) : null,
    before.length > 0 ? THREADS.beforeCount(before.length) : null,
  ]
    .filter((part) => part !== null)
    .join(', ');
  const name = `${count} ${THREADS.of(title)}`;
  return (
    <>
      <button
        type="button"
        aria-expanded={!folded}
        data-thread-fold={session.id}
        onClick={onToggle}
        className="flex h-6 w-full min-w-0 items-center gap-1.5 rounded-(--list-radius) pr-2 pl-(--list-indent) text-left text-muted-foreground text-xs outline-none hover:bg-fill hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:h-11"
      >
        <ChevronRight
          aria-hidden="true"
          className={cn('size-3 shrink-0', !folded && 'rotate-90')}
        />
        <span className="shrink-0 tabular-nums">
          {count}
          <span className="sr-only"> {THREADS.of(title)}</span>
        </span>
        {folded && (unseen || holdsSelected) && (
          <span className="size-1.5 shrink-0 rounded-full bg-link">
            {unseen && <span className="sr-only">, {TERMINAL.unseen}</span>}
          </span>
        )}
        {folded && (needs > 0 || working > 0) && (
          <span className="ml-auto flex shrink-0 items-center gap-1.5">
            {working > 0 && (
              <span className="inline-flex items-center gap-1 text-xs tabular-nums">
                <StateMark state="working" />
                <span className="sr-only">, </span>
                {GROUPS.working(working)}
              </span>
            )}
            {needs > 0 && (
              <span className="text-waiting-ink text-xs">
                <span className="sr-only">, </span>
                {TERMINAL.needCount(needs)}
              </span>
            )}
          </span>
        )}
      </button>
      {!folded && (
        <SortableContext items={branches.map((s) => s.id)} strategy={stayPut}>
          <ul
            aria-label={name}
            className="mt-0.5 ml-4 grid gap-(--session-gap) border-(--glass-line) border-l pl-2"
          >
            {children}
          </ul>
        </SortableContext>
      )}
    </>
  );
}

/**
 * What a row's hover says, beside the row the keyboard's focus is on. Only that row draws one. It
 * stays while the list scrolls the row into view; the focus leaving, Enter or Esc closes it.
 */
function RowTip({ details, onEscape }: { details: readonly string[]; onEscape: () => void }) {
  return (
    <Tooltip open>
      <TooltipTrigger asChild>
        <span aria-hidden="true" className="pointer-events-none absolute inset-0" />
      </TooltipTrigger>
      <TooltipContent
        side="right"
        align="start"
        collisionPadding={8}
        onEscapeKeyDown={onEscape}
        data-row-tip=""
        className="pointer-events-none max-w-80 whitespace-pre-line text-pretty"
      >
        {details.join('\n')}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * The one warning before a row's age: a number in its ink, its sentence on hover and for a screen
 * reader. The cache keeps its ring, so that its minutes are not read as an age.
 */
function Warning({ kind, session }: { kind: RowWarning; session: HostedSession }) {
  const remindAt = useRemindAt();
  // The warning colours are for a session that runs or is about to wake.
  const quiet = factTone(session) === 'quiet';
  if (kind === 'cache') return <CacheMark cache={session.cache} quiet={quiet} />;
  if (kind === 'heavy') {
    if (!session.heavy) return null;
    const label = heavyLabel(session.heavy);
    return (
      <span
        role="img"
        aria-label={label}
        title={label}
        data-heavy-mark={session.heavy.step}
        className={
          quiet
            ? undefined
            : heavyTone(session.heavy) === 'warning'
              ? 'text-destructive'
              : 'text-waiting-ink'
        }
      >
        <span aria-hidden="true">{heavyTimes(session.heavy)}</span>
      </span>
    );
  }
  const figure = contextFigure(session.context, remindAt);
  if (!figure) return null;
  return (
    <span
      role="img"
      aria-label={figure.long}
      title={[figure.long, contextMeaning(figure.step), CONTEXT.why].filter(Boolean).join('\n')}
      data-context-meter={figure.step}
      className={CONTEXT_INK[quiet ? 'calm' : figure.step]}
    >
      <span aria-hidden="true">
        {figure.percent === null ? figure.short : `${figure.percent}%`}
      </span>
    </span>
  );
}

function Row({
  session,
  active,
  renaming,
  setRenaming,
  actions,
  dragOff,
  movable,
  handle,
  byProject,
  byCache,
  now,
  unseen,
  slot,
  doing,
  chosen,
  choosing,
  limits,
  menu,
  children,
}: {
  session: HostedSession;
  active: boolean;
  renaming: boolean;
  setRenaming: (on: boolean) => void;
  actions: SessionListActions;
  dragOff: string | null;
  /** It may be dragged into another group of its project, or a team, whatever the order. */
  movable: boolean;
  handle: string;
  byProject: boolean;
  /** The list is ordered by cache: each row shows its own. */
  byCache: boolean;
  now: number;
  unseen: boolean;
  slot: SlotRole;
  doing: Doing | null;
  chosen: boolean;
  /** Some rows are chosen, this one or others. */
  choosing: boolean;
  limits?: LifecycleLimits;
  menu: RowMenuControl<HostedSession>;
  /** Under the row: its branches, or what it was branched from. */
  children?: ReactNode;
}) {
  // It drags in the owner's own order (a new place), in a project with groups into a group, and
  // where there are teams into one.
  const drags = dragOff === null || movable;
  const sortable = useSortable({ id: session.id, disabled: !drags });
  // Saved or put back from the keyboard: the keys come back to this row once it shows again.
  const link = useRef<HTMLAnchorElement>(null);
  const refocus = useRef(false);
  // The keyboard's focus is on the row: what a hover says shows beside it.
  const [tip, setTip] = useState(false);
  useEffect(() => {
    // The link goes while its title is edited, and its focus with it.
    if (renaming) setTip(false);
    if (renaming || !refocus.current) return;
    refocus.current = false;
    link.current?.focus();
  }, [renaming]);
  const look = hostedLook(session);
  const title = hostedTitle(session);
  const { ticket, name } = rowTitle(session);
  const mark = sessionMark(session, name);
  const lead = isLead(session);
  // Something stands after the title, which then gives way to it.
  const marked = lead || (session.long ?? null) !== null;
  const activeAt = activeAtOf(session);
  const style = {
    transform: CSS.Translate.toString(sortable.transform),
    transition: sortable.transition,
  };
  const state = stateOf(session);
  const failed = rowFailed(session, now);
  // One warning before the age; everything known in the row's tooltip (on hover, and
  // while the keyboard's focus is on it) and, but for what the row says already, in its description.
  const { line, second, quiet, warning, details, described } = useRowFacts(session, {
    slot,
    doing,
    byProject,
    byCache,
    now,
    limits,
  });
  const detailsId = useId();
  // The whole title on hover, with the pull request the row no longer shows.
  const pr = session.pullRequest;
  const tooltip = pr
    ? `${title}\n${pr.title ? `${pullRequestSentence(pr)}. ${pr.title}` : pullRequestSentence(pr)}`
    : title;

  return (
    <li
      ref={sortable.setNodeRef}
      style={style}
      // While dragged it stays where it was, faded: what follows the pointer is its ghost.
      className={cn('relative', sortable.isDragging && 'opacity-40')}
    >
      <div
        data-active={active}
        data-needs={look.needsYou}
        data-chosen={chosen}
        data-long={Boolean(session.long)}
        data-session-row={session.id}
        {...springs('session', session.id)}
        {...(renaming ? {} : menu.triggers(session))}
        style={cardTint(mark)}
        className={cn(
          'group/row session-card relative flex items-center',
          session.selfControl && 'flex-wrap',
        )}
      >
        {drags ? (
          <button
            type="button"
            ref={sortable.setActivatorNodeRef}
            data-reorder-handle=""
            {...sortable.attributes}
            {...sortable.listeners}
            aria-label={`${dragOff === null ? TERMINAL.reorder : handle}: ${title}`}
            title={dragOff === null ? TERMINAL.reorder : handle}
            className="absolute top-1/2 left-0 grid h-6 w-2.5 -translate-y-1/2 cursor-grab place-items-center rounded text-muted-foreground opacity-0 outline-none focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/50 group-hover/row:opacity-100 active:cursor-grabbing max-md:hidden"
          >
            <GripVertical aria-hidden="true" className="size-3" />
          </button>
        ) : (
          // In another order the handle stays where the hand looks for it and says why it rests.
          <span
            aria-hidden="true"
            title={dragOff}
            className="absolute top-1/2 left-0 grid h-6 w-2.5 -translate-y-1/2 cursor-not-allowed place-items-center text-muted-foreground/50 opacity-0 group-hover/row:opacity-100 max-md:hidden"
          >
            <GripVertical className="size-3" />
          </span>
        )}
        {renaming ? (
          <RenameField
            className="flex-1 py-1 pr-1.5 pl-2.5"
            title={session.title ?? ''}
            placeholder={automaticTitle(session)}
            onDone={(next, how) => {
              refocus.current = how !== 'blur';
              setRenaming(false);
              if (next !== null) actions.rename(session, next.trim() || null);
            }}
          />
        ) : (
          <Link
            ref={link}
            to="/sessions/{-$id}"
            params={{ id: session.id }}
            data-session-link=""
            data-row-focus=""
            data-active={active}
            aria-current={active ? 'page' : undefined}
            aria-describedby={detailsId}
            onFocus={(event) => setTip(event.currentTarget.matches(':focus-visible'))}
            onBlur={() => setTip(false)}
            // A key acts on the row (c opens the Copy panel): the tooltip is gone before what it
            // opens, so Esc closes that one.
            onKeyDown={() => setTip(false)}
            onClick={(event) => {
              setTip(false);
              // Cmd or Ctrl click and Shift click choose rows instead of opening one.
              if (event.metaKey || event.ctrlKey || event.shiftKey) {
                event.preventDefault();
                actions.choose(session, event.shiftKey ? 'range' : 'toggle');
                return;
              }
              actions.open(session);
            }}
            className={cn(
              cardLink(second !== null),
              'flex-1 [-webkit-touch-callout:none] pointer-coarse:pr-12',
            )}
          >
            <CardFace
              mark={mark}
              picked={
                chosen && (
                  <Check
                    aria-hidden="true"
                    strokeWidth={2.5}
                    className="size-(--session-icon) text-link"
                  />
                )
              }
              state={<StateMark state={state} failed={failed} label={look.label} />}
              unread={unseen}
              second={
                second && (
                  <span data-row-state={look.label} title={details.join('\n')}>
                    {second.text}
                  </span>
                )
              }
              tone={second?.tone}
              // Its state for a screen reader; on screen, in a list with two lines a card, what
              // the mark does not say.
              quiet={
                <>
                  <span data-row-state={look.label} className="sr-only">
                    {line.text}
                  </span>
                  <span aria-hidden="true" data-row-quiet="">
                    {quiet}
                  </span>
                </>
              }
              about={details.join('\n')}
              warning={warning && <Warning kind={warning} session={session} />}
              age={
                <time
                  dateTime={new Date(activeAt).toISOString()}
                  title={TERMINAL.activeAgo(stamp(activeAt, now))}
                >
                  {shortAgo(activeAt, now)}
                </time>
              }
            >
              <span
                data-row-title=""
                title={tooltip}
                // The mark keeps its place after a title that is cut off.
                className={cn(marked && 'flex min-w-0 items-center gap-1')}
              >
                <span className={cn(marked && 'min-w-0 truncate')}>
                  {/* A real space after the key, so the row reads "PRJ-123 Coupon rounding" to a
                      screen reader. */}
                  {ticket && (
                    <>
                      <span className="font-normal text-muted-foreground">{ticket}</span>{' '}
                    </>
                  )}
                  {name}
                </span>
                <LongMark long={session.long} />
                {lead && (
                  <span
                    data-team-lead=""
                    title={TEAM.leadAbout}
                    className="shrink-0 font-normal text-muted-foreground text-xs"
                  >
                    <span className="sr-only">, </span>
                    {TEAM.lead}
                  </span>
                )}
                {chosen && <span className="sr-only">, {LIFECYCLE.chosen}</span>}
                {unseen && <span className="sr-only">, {TERMINAL.unseen}</span>}
              </span>
            </CardFace>
          </Link>
        )}
        {!renaming && (
          <span id={detailsId} hidden>
            {described.join('. ')}
          </span>
        )}
        {/* Not while rows are being chosen: Esc then clears the choice, not a tooltip. */}
        {tip && !renaming && !choosing && (
          <RowTip details={details} onEscape={() => setTip(false)} />
        )}
        {!renaming && (
          // The row's menu, for a pointer that does not right-click and a finger.
          <MoreButton
            name={title}
            expanded={menu.isOpenFor(session)}
            onOpen={(button) => menu.openAt(session, button, 'button')}
            className="absolute top-1.5 right-1.5 size-6 opacity-0 focus-visible:opacity-100 group-focus-within/row:opacity-100 group-hover/row:opacity-100 data-[state=open]:opacity-100 pointer-coarse:top-1/2 pointer-coarse:right-0 pointer-coarse:size-11 pointer-coarse:-translate-y-1/2 pointer-coarse:opacity-100"
          />
        )}
        {/* What it scheduled for itself, a line of its own: a button cannot sit in the row's link. */}
        <SelfControlLine
          session={session}
          title={title}
          onCancel={() => actions.cancelSelf(session)}
          className="basis-full pr-2 pb-1.5 pl-(--list-indent)"
        />
      </div>
      {children}
    </li>
  );
}
