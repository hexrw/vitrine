// Who is in a team, on its page (docs/teams.md): each session's card, as the Sessions list draws it,
// and under it its task, its own word on it and what it last wrote. Who was in it stands folded at
// the end. What wants a look comes first (lib/team-page.ts).
import type { HostedSession, TeamMember } from '@shared/types';
import { Link } from '@tanstack/react-router';
import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { doingFrom, useNowData } from '@/api/now';
import { IconMark } from '@/components/icon-mark';
import { CARDS, GROUP, GROUP_HEADING, PAGE_ROW } from '@/components/page-group';
import { MoreButton, type RowMenuControl } from '@/components/row-menu';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { CardFace, cardLink, cardTint } from '@/features/terminal/session-card';
import { StateMark } from '@/features/terminal/state-mark';
import { useRowFacts } from '@/features/terminal/use-row-facts';
import { useReadMarks } from '@/features/terminal/use-seen';
import { stamp } from '@/lib/format';
import { TEAM, TEAM_PAGE } from '@/lib/glossary-team';
import { TERMINAL } from '@/lib/glossary-terminal';
import { hostedLook, hostedTitle, rowTitle } from '@/lib/hosted';
import { rowFailed } from '@/lib/session-row';
import { sessionMark } from '@/lib/session-tint';
import {
  cardSecond,
  leftWords,
  memberFacts,
  type TeamRow,
  type TeamSection,
} from '@/lib/team-page';
import { activeAtOf, shortAgo, stateOf } from '@/lib/terminal-list';
import { cn } from '@/lib/utils';

export function MemberSections({
  sections,
  listed,
  now,
  menu,
}: {
  sections: readonly TeamSection[];
  /** The sessions list has come: a member without a row in it has none. */
  listed: boolean;
  now: number;
  menu: RowMenuControl<TeamRow>;
}): ReactNode {
  const { isUnseen } = useReadMarks();
  return sections.map((section) => (
    <section
      key={section.key}
      aria-labelledby={`team-${section.key}`}
      data-team-section={section.key}
      className="mt-6"
    >
      <h2
        id={`team-${section.key}`}
        className={cn(GROUP_HEADING, section.key === 'waits' && 'text-waiting-ink')}
      >
        {section.label}
        <span className="font-normal text-muted-foreground tabular-nums">
          {section.rows.length}
        </span>
      </h2>
      <ul className={CARDS}>
        {section.rows.map((row) => (
          <li key={row.member.hostedId}>
            {row.session ? (
              <MemberCard
                row={row}
                session={row.session}
                unseen={isUnseen(row.session)}
                now={now}
                menu={menu}
              />
            ) : (
              <MissingCard member={row.member} listed={listed} />
            )}
          </li>
        ))}
      </ul>
    </section>
  ));
}

/** A member's card: it opens the session, and has its menu as on the Sessions list. */
function MemberCard({
  row,
  session: s,
  unseen,
  now,
  menu,
}: {
  row: TeamRow;
  session: HostedSession;
  unseen: boolean;
  now: number;
  menu: RowMenuControl<TeamRow>;
}) {
  const nowData = useNowData();
  const doing = s.state === 'running' ? doingFrom(nowData, s.claudeSessionId) : null;
  const {
    second: line,
    quiet,
    details,
  } = useRowFacts(s, {
    slot: null,
    doing,
    byProject: false,
    byCache: false,
    now,
  });
  const second = cardSecond(row.member, line);
  const look = hostedLook(s);
  const { ticket, name } = rowTitle(s);
  const mark = sessionMark(s, name);
  const activeAt = activeAtOf(s);
  const lead = row.member.role === 'lead';
  return (
    <div
      data-member={s.id}
      data-needs={look.needsYou}
      style={cardTint(mark)}
      className="group/row session-card"
      {...menu.triggers(row)}
    >
      <div className="relative flex items-center">
        <Link
          to="/sessions/{-$id}"
          params={{ id: s.id }}
          data-row-focus=""
          className={cn(
            cardLink(second !== null),
            'flex-1 [-webkit-touch-callout:none] pointer-coarse:pr-12',
          )}
        >
          <CardFace
            mark={mark}
            state={<StateMark state={stateOf(s)} failed={rowFailed(s, now)} label={look.label} />}
            unread={unseen}
            second={second?.text}
            tone={second?.tone}
            quiet={
              <>
                <span className="sr-only">{look.label}</span>
                <span aria-hidden="true">{quiet}</span>
              </>
            }
            about={details.join('\n')}
            age={
              <time
                dateTime={new Date(activeAt).toISOString()}
                title={TERMINAL.activeAgo(stamp(activeAt, now))}
              >
                {shortAgo(activeAt, now)}
              </time>
            }
          >
            <span title={hostedTitle(s)} className={cn(lead && 'flex min-w-0 items-center gap-1')}>
              <span className={cn(lead && 'min-w-0 truncate')}>
                {ticket && (
                  <>
                    <span className="font-normal text-muted-foreground">{ticket}</span>{' '}
                  </>
                )}
                {name}
              </span>
              {lead && <LeadWord />}
              {unseen && <span className="sr-only">, {TERMINAL.unseen}</span>}
            </span>
          </CardFace>
        </Link>
        <MoreButton
          name={hostedTitle(s)}
          expanded={menu.isOpenFor(row)}
          onOpen={(button) => menu.openAt(row, button, 'button')}
          className="absolute top-1.5 right-1.5 size-6 opacity-0 focus-visible:opacity-100 group-focus-within/row:opacity-100 group-hover/row:opacity-100 data-[state=open]:opacity-100 pointer-coarse:top-1/2 pointer-coarse:right-0 pointer-coarse:size-11 pointer-coarse:-translate-y-1/2 pointer-coarse:opacity-100"
        />
      </div>
      <Facts member={row.member} under={second !== null} />
    </div>
  );
}

function LeadWord() {
  return (
    <span
      data-team-lead=""
      title={TEAM.leadAbout}
      className="shrink-0 font-normal text-muted-foreground text-xs"
    >
      <span className="sr-only">, </span>
      {TEAM.lead}
    </span>
  );
}

/** Its task, its word and what it last wrote, under its title, or `under` a second line. */
function Facts({ member, under }: { member: TeamMember; under: boolean }) {
  const facts = memberFacts(member);
  if (facts.length === 0) return null;
  return (
    <dl
      className={cn(
        'grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 pr-3 pb-2.5 pl-(--list-indent) text-xs phone:text-sm',
        under ? 'phone:-mt-2.5' : '-mt-1.5 phone:-mt-3.5',
      )}
    >
      {facts.map((f) => (
        <div key={f.key} data-member-fact={f.key} className="contents">
          <dt
            className={
              f.key === 'says' && member.word === 'blocked'
                ? 'font-medium'
                : 'text-muted-foreground'
            }
          >
            {f.label}
          </dt>
          <dd title={f.text} className={cn('break-words', f.key !== 'says' && 'line-clamp-2')}>
            {f.text}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** The mark of one the sessions list has no row for. */
const plainMark = (m: TeamMember) => ({
  icon: null,
  label: m.title,
  seed: m.sessionId ?? m.hostedId,
});

/** One the sessions list has no row for: its name, and what it was given and said. */
function MissingCard({ member, listed }: { member: TeamMember; listed: boolean }) {
  const mark = plainMark(member);
  return (
    <div data-member={member.hostedId} style={cardTint(mark)} className="session-card">
      <div className={cardLink(listed)}>
        <CardFace mark={mark} state={null} age={null} second={listed && TEAM_PAGE.gone}>
          {member.title}
          {member.role === 'lead' && (
            <>
              {' '}
              <LeadWord />
            </>
          )}
        </CardFace>
      </div>
      <Facts member={member} under={listed} />
    </div>
  );
}

/** Who was in it, why each left and when: folded, but for a team that has ended. */
export function PastMembers({
  past,
  sessions,
  ended,
  now,
}: {
  past: readonly TeamMember[];
  sessions: readonly HostedSession[];
  ended: boolean;
  now: number;
}): ReactNode {
  if (past.length === 0) return null;
  const list = (
    <ul className={GROUP}>
      {past.map((m) => (
        <li key={`${m.hostedId}:${m.joinedAt}`} data-past-member={m.hostedId}>
          <PastRow member={m} session={sessions.find((s) => s.id === m.hostedId)} now={now} />
        </li>
      ))}
    </ul>
  );
  if (ended) {
    return (
      <section aria-labelledby="team-past" data-team-section="past" className="mt-6">
        <h2 id="team-past" className={GROUP_HEADING}>
          {TEAM_PAGE.atTheEnd}
          <span className="font-normal tabular-nums">{past.length}</span>
        </h2>
        {list}
      </section>
    );
  }
  return (
    <Collapsible asChild>
      <section data-team-section="past" className="mt-6">
        <h2>
          <CollapsibleTrigger
            className={cn(
              GROUP_HEADING,
              'group/past rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11',
            )}
          >
            <ChevronRight
              aria-hidden="true"
              className="size-3 transition-transform group-data-[state=open]/past:rotate-90 motion-reduce:transition-none"
            />
            {TEAM_PAGE.past}
            <span className="font-normal tabular-nums">{past.length}</span>
          </CollapsibleTrigger>
        </h2>
        <CollapsibleContent>{list}</CollapsibleContent>
      </section>
    </Collapsible>
  );
}

/** Its mark and its words stand under the cards' own: the group's inset is part of their padding. */
const PAST_ROW = cn(PAGE_ROW, 'gap-2 px-[calc(var(--session-pad)-var(--group-inset))]');

/** It opens where the session is now: hosted here, else its page, else nowhere. */
function PastRow({
  member: m,
  session,
  now,
}: {
  member: TeamMember;
  session: HostedSession | undefined;
  now: number;
}) {
  const mark = session ? sessionMark(session, m.title) : plainMark(m);
  const words = (
    <>
      <span
        data-session-icon=""
        style={cardTint(mark)}
        className="grid shrink-0 place-items-center text-(--session-tint)"
      >
        <IconMark {...mark} size="line" className="size-(--session-icon)" />
      </span>
      <span className="grid min-w-0 flex-1 py-1.5">
        <span className="truncate">{m.title}</span>
        <span className="truncate text-muted-foreground text-xs">{leftWords(m, now)}</span>
      </span>
    </>
  );
  if (session) {
    return (
      <Link to="/sessions/{-$id}" params={{ id: m.hostedId }} className={PAST_ROW}>
        {words}
      </Link>
    );
  }
  if (m.sessionId) {
    return (
      <Link to="/s/$id" params={{ id: m.sessionId }} className={PAST_ROW}>
        {words}
      </Link>
    );
  }
  return <div className={cn(PAST_ROW, 'hover:bg-transparent')}>{words}</div>;
}
