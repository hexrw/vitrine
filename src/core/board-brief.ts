// The board's answer cut to what a phone's Sessions page shows before anything else arrives
// (`GET /api/sessions?brief=1`; docs/web.md, "On a phone"): each session's name, place and state,
// and what the bar counts, a session waiting for a check included. The rest of a card (its pictures,
// first prompt, ticket and pull requests, other checks, cache, progress, decisions) is left out and
// reads as absent; the page asks for the whole board right after. Everyone else gets the cards as
// they are.
import type { SessionCard } from '../shared/types.ts';

export function briefCard(card: SessionCard): SessionCard {
  return {
    id: card.id,
    name: card.name,
    givenTitle: card.givenTitle,
    cwd: card.cwd,
    project: card.project,
    projectId: card.projectId,
    ticket: card.ticket,
    status: card.status,
    statusAt: card.statusAt,
    waitingFor: card.waitingFor,
    host: card.host,
    branch: card.branch,
    prUrl: card.prUrl,
    // A session without a name goes by its summary (web/src/lib/names.ts displayTitle).
    summary: card.givenTitle || card.name ? null : card.summary,
    startedAt: card.startedAt,
    updatedAt: card.updatedAt,
    endedAt: card.endedAt,
    archived: card.archived,
    pinned: card.pinned,
    icon: card.icon,
    unread: card.unread,
    openQuestions: card.openQuestions,
    openActions: card.openActions,
    needs: card.needs,
    // To do's count has the sessions waiting for a check (web/src/lib/todo.ts sessionsToCheck).
    ...(card.checks?.waiting ? { checks: card.checks } : {}),
    counts: {},
    covers: [],
    lastItemAt: card.lastItemAt,
  };
}
