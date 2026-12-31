// A team's own page, /team/<id> (docs/teams.md): what it is for, who is in it and what each works
// on, those that wait on the owner or are blocked first; sessions put in and taken out; who was in
// it before. Each member's state is the sessions list's, so a card here and there say the same.

import { settingOf } from '@shared/settings-registry';
import type { TeamResponse } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import {
  CircleStop,
  Crown,
  LayoutGrid,
  type LucideIcon,
  Pencil,
  Plus,
  Shapes,
  SquareTerminal,
  UserMinus,
  UserPlus,
  Users,
} from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import { ApiError } from '@/api/client';
import { hostedSessionsQuery } from '@/api/hosted';
import { teamQuery } from '@/api/teams';
import { BarBack } from '@/components/bar-back';
import { EmptyLine, EmptyState } from '@/components/empty-state';
import { PageFrame, PageTitle } from '@/components/page-frame';
import { MenuEntries, MoreButton, RowMenu, useRowMenu } from '@/components/row-menu';
import { Button } from '@/components/ui/button';
import { PageError } from '@/features/errors/error-page';
import { GoneWays } from '@/features/errors/gone-ways';
import { IconPickerHost, openIconPicker, type PickerTarget } from '@/features/icons/picker-host';
import { useOfferActions } from '@/features/palette/page-actions';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useMode } from '@/hooks/use-mode';
import { useNow } from '@/hooks/use-now';
import { SESSIONS_PAGE } from '@/lib/glossary';
import { ERRORS } from '@/lib/glossary-errors';
import { TEAM, TEAM_PAGE } from '@/lib/glossary-team';
import { TERMINAL } from '@/lib/glossary-terminal';
import { hostedTitle } from '@/lib/hosted';
import { isArchived } from '@/lib/lifecycle';
import { menuIn, partShows } from '@/lib/modes';
import { teamSeed } from '@/lib/team';
import {
  type MemberAction,
  memberMenu,
  TEAM_PAGE_MENU,
  type TeamPageAction,
  type TeamRow,
  teamSections,
} from '@/lib/team-page';
import { PageSkeleton } from '@/routes/root';
import { AddSessions } from './add-sessions';
import { TeamHead } from './team-head';
import { MemberSections, PastMembers } from './team-members';
import { useTeamActions } from './use-team-actions';

const MEMBER_ICONS: Record<MemberAction, LucideIcon> = {
  open: SquareTerminal,
  sessionPage: LayoutGrid,
  makeLead: Crown,
  leaveTeam: UserMinus,
};

const PAGE_ICONS: Record<TeamPageAction, LucideIcon> = {
  newInTeam: Plus,
  renameTeam: Pencil,
  changeIcon: Shapes,
  endTeam: CircleStop,
};

/** The Sessions page, above this one in the bar, and Back to it on a phone. */
function useAbove() {
  const navigate = useNavigate();
  return {
    underBoard: false,
    ground: 'grouped',
    parents: [
      <Link key="sessions" to="/sessions/{-$id}" params={{ id: undefined }}>
        {SESSIONS_PAGE}
      </Link>,
    ],
    back: (
      <BarBack
        name={SESSIONS_PAGE}
        onBack={() => void navigate({ to: '/sessions/{-$id}', params: { id: undefined } })}
      />
    ),
  } as const;
}

export function TeamPage({ id }: { id: string }): ReactNode {
  const { data, error, refetch, isFetching } = useQuery(teamQuery(id));
  const above = useAbove();
  // The server refuses to read a team only while teams are switched off.
  const off = error instanceof ApiError && error.status === 409;
  const gone = error instanceof ApiError && error.notFound;
  useDocumentTitle(
    off ? TEAM_PAGE.offTitle : (data?.team.name ?? (gone ? ERRORS.gone.team.title : null)),
  );

  if (data && !off) return <TeamView data={data} />;
  return (
    <PageFrame crumb={TEAM_PAGE.crumb} {...above}>
      {off ? (
        <EmptyState
          page
          icon={Users}
          title={TEAM_PAGE.offTitle}
          action={
            <>
              <Button asChild className="pointer-coarse:h-11">
                <Link to="/settings" search={{ q: settingOf('teams')?.label }}>
                  {TEAM_PAGE.offSettings}
                </Link>
              </Button>
              <AllSessions />
            </>
          }
        >
          {TEAM_PAGE.offBody}
        </EmptyState>
      ) : error ? (
        <PageError
          error={error}
          thing="team"
          retrying={isFetching}
          onTryAgain={() => void refetch()}
          goneActions={<GoneWays list={<AllSessions />} />}
        />
      ) : (
        <PageSkeleton />
      )}
    </PageFrame>
  );
}

function AllSessions() {
  return (
    <Button asChild variant="outline" className="text-foreground pointer-coarse:h-11">
      <Link to="/sessions/{-$id}" params={{ id: undefined }}>
        {TEAM_PAGE.sessionsLink}
      </Link>
    </Button>
  );
}

function TeamView({ data }: { data: TeamResponse }) {
  const { team, members, past } = data;
  const above = useAbove();
  const navigate = useNavigate();
  const now = useNow();
  const { ctx } = useMode();
  const list = useQuery(hostedSessionsQuery).data;
  const sessions = list?.sessions ?? [];
  const actions = useTeamActions();
  const [renaming, setRenaming] = useState(false);
  const [adding, setAdding] = useState(false);
  /** The page's menu button: the focus goes back to it once the name was changed from its menu. */
  const more = useRef<HTMLElement | null>(null);
  const rows = useRowMenu<TeamRow>((a, b) => a.member.hostedId === b.member.hostedId);
  const own = useRowMenu<string>((a, b) => a === b);

  const ended = team.dissolvedAt !== null;
  const arranges = !ended && partShows('teamArrange', ctx);
  const sections = teamSections(members, sessions);
  const inIt = new Set(members.map((m) => m.hostedId));
  const icon: PickerTarget = {
    kind: 'team',
    id: team.id,
    label: team.name,
    seed: team.id,
    icon: team.icon,
  };
  const seed = teamSeed(team.id, sessions);
  const fresh = {
    to: '/sessions/{-$id}',
    params: { id: undefined },
    search: { new: true, team: team.id, ...(seed.project ? { project: seed.project } : {}) },
  } as const;

  const run = (action: TeamPageAction, from?: HTMLElement | null) => {
    if (action === 'newInTeam') void navigate(fresh);
    else if (action === 'renameTeam') setRenaming(true);
    else if (action === 'changeIcon') openIconPicker(icon, from);
    else actions.end(team);
  };
  const runMember = ({ session }: TeamRow, action: MemberAction) => {
    if (!session) return;
    if (action === 'open') void navigate({ to: '/sessions/{-$id}', params: { id: session.id } });
    else if (action === 'makeLead') actions.makeLead(session);
    else if (action === 'leaveTeam') actions.takeOut([session]);
    else if (session.claudeSessionId) {
      void navigate({ to: '/s/$id', params: { id: session.claudeSessionId } });
    }
  };
  const entries = ended ? [] : menuIn(TEAM_PAGE_MENU, 'heading', ctx);
  const offered = (id: string, label: string, run: () => void, note?: string | null) => ({
    id,
    label,
    hint: null,
    disabled: null,
    note,
    run,
  });
  useOfferActions(
    ended
      ? null
      : {
          title: team.name,
          actions: [
            ...(arranges ? [offered('addSessions', TEAM_PAGE.add, () => setAdding(true))] : []),
            ...entries.map((e) => offered(e.id, e.label, () => run(e.id), e.note)),
          ],
        },
  );

  // On a phone the bar has room for the team's name or for this: the menu has it there.
  const newIn = (
    <Button asChild variant="outline" size="sm" className="max-sm:hidden">
      <Link
        {...fresh}
        data-team-new-session=""
        aria-label={TERMINAL.newIn(team.name)}
        className="no-underline"
      >
        <Plus aria-hidden="true" />
        {TEAM_PAGE.newSession}
      </Link>
    </Button>
  );
  const add = arranges && (
    <Button variant="outline" size="sm" data-team-add-open="" onClick={() => setAdding(true)}>
      <UserPlus aria-hidden="true" />
      <span className="max-sm:sr-only">{TEAM_PAGE.add}</span>
    </Button>
  );
  return (
    <PageFrame
      crumb={team.name}
      {...above}
      actions={
        ended ? undefined : (
          <>
            {add}
            {newIn}
            <MoreButton
              name={team.name}
              expanded={own.isOpenFor(team.id)}
              onOpen={(button) => {
                more.current = button;
                own.openAt(team.id, button, 'button');
              }}
              className="pointer-coarse:size-11"
            />
          </>
        )
      }
    >
      <IconPickerHost />
      <PageTitle>{team.name}</PageTitle>
      <div data-team-page={team.id}>
        <TeamHead
          team={team}
          icon={icon}
          members={list ? sessions.filter((s) => inIt.has(s.id) && !isArchived(s)) : null}
          now={now}
          renaming={renaming}
          onRenamed={(name, how) => {
            setRenaming(false);
            if (name && name !== team.name) actions.rename(team.id, name);
            if (how !== 'blur') requestAnimationFrame(() => more.current?.focus());
          }}
          onGoal={(goal) => actions.setGoal(team.id, goal)}
          onBringBack={() => actions.bringBack(team)}
        />
      </div>

      {!ended && members.length === 0 && (
        <EmptyLine icon={Users} className="mt-6">
          {arranges ? TEAM_PAGE.empty : TEAM_PAGE.emptyNew}
        </EmptyLine>
      )}
      <MemberSections sections={sections} listed={list !== undefined} now={now} menu={rows} />
      <PastMembers past={past} sessions={sessions} ended={ended} now={now} />

      <RowMenu
        menu={rows}
        label={({ member, session }) =>
          TEAM_PAGE.menuOf(session ? hostedTitle(session) : member.title)
        }
      >
        {(row) => (
          <MenuEntries
            entries={menuIn(memberMenu(row), 'session', ctx)}
            icons={MEMBER_ICONS}
            run={(action) => runMember(row, action)}
          />
        )}
      </RowMenu>
      <RowMenu menu={own} label={() => TEAM.menuFor(team.name)}>
        {() => (
          <MenuEntries
            entries={entries}
            icons={PAGE_ICONS}
            run={(action) => run(action, own.state?.from)}
          />
        )}
      </RowMenu>
      {adding && (
        <AddSessions
          data={data}
          sessions={sessions}
          teams={list?.teams ?? []}
          onAdd={(chosen) => actions.add(chosen, team)}
          onClose={() => setAdding(false)}
        />
      )}
    </PageFrame>
  );
}
