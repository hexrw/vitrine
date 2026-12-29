// What sessions ask the desktop app to do here (docs/desktop.md, "What a session may ask for"), as
// plain data for To do, the needs-you panel, the home pane and Settings: an ask as one of the things
// that wait on the owner, the answers it offers, and the record's lines.
import { SAVED_ARG_TYPES, SAVED_KINDS } from '@shared/saved-actions';
import {
  askedProposal,
  systemAct,
  systemReach,
  systemStands,
  systemTarget,
} from '@shared/system-words';
import type { SessionCard, SystemAnswerRequest, SystemAsk, TodoDialog } from '@shared/types';
import { SYSTEM_ASKS, SYSTEM_RULES } from './glossary-system';
import type { CompactEntry } from './self-compact';

/** The ask as To do has a session that waits: what would happen, and with what. */
export function systemDialog(ask: SystemAsk, cards: readonly SessionCard[] = []): TodoDialog {
  const card = cards.find((s) => s.id === ask.sessionId);
  return {
    session: {
      id: ask.sessionId,
      name: card?.name ?? ask.session.title,
      givenTitle: card ? (card.givenTitle ?? null) : ask.session.title,
      summary: card?.summary ?? null,
      status: card?.status ?? 'busy',
      project: ask.session.project,
      projectId: ask.projectId,
      ticket: card?.ticket ?? null,
      workItemId: null,
      hostedId: ask.session.hostedId,
      hostedState: null,
    },
    kind: 'permission',
    waitingFor: null,
    asking: null,
    tool: systemAct(ask),
    action: systemTarget(ask),
    since: ask.createdAt,
  };
}

export interface SystemChoice {
  id: 'once' | 'session' | 'project' | 'deny';
  label: string;
  answer: SystemAnswerRequest;
}

/**
 * The answers an ask offers, the one for this once first. One a rule covers already is only opened
 * or not; one of a session without a project cannot be allowed for one.
 */
export function systemChoices(
  ask: Pick<SystemAsk, 'ready' | 'projectId'> & { action?: SystemAsk['action'] },
): SystemChoice[] {
  if (ask.action === 'propose') {
    return [
      { id: 'once', label: SYSTEM_ASKS.save, answer: { allow: true, remember: 'once' } },
      { id: 'deny', label: SYSTEM_ASKS.dismiss, answer: { allow: false } },
    ];
  }
  const now = ask.action === 'run' ? SYSTEM_ASKS.run : SYSTEM_ASKS.open;
  const once: SystemChoice = {
    id: 'once',
    label: ask.ready ? now : SYSTEM_ASKS.once,
    answer: { allow: true, remember: 'once' },
  };
  const deny: SystemChoice = { id: 'deny', label: SYSTEM_ASKS.deny, answer: { allow: false } };
  if (ask.ready) return [once, deny];
  const rest = (['session', 'project'] as const)
    .filter((reach) => reach === 'session' || ask.projectId !== null)
    .map(
      (reach): SystemChoice => ({
        id: reach,
        label: SYSTEM_ASKS[reach],
        answer: { allow: true, remember: reach },
      }),
    );
  return [once, ...rest, deny];
}

/** Why one that a rule covers waits all the same; null for the others. */
export const readyLine = (ask: Pick<SystemAsk, 'ready' | 'action'>): string | null =>
  !ask.ready ? null : ask.action === 'run' ? SYSTEM_ASKS.readyToRun : SYSTEM_ASKS.ready;

/** What the two answers that remember would allow, in a sentence; null when none is offered. */
export const reachLine = (ask: SystemAsk): string | null =>
  ask.ready || ask.action === 'propose' ? null : SYSTEM_ASKS.reach(systemReach(ask));

/** An action a session proposes, as the person reads it before they save it: all of its text. */
export function proposalOf(
  ask: Pick<SystemAsk, 'action' | 'target'>,
): { name: string; kind: string; inputs: string | null; text: string } | null {
  const proposal = ask.action === 'propose' ? askedProposal(ask.target) : null;
  if (!proposal) return null;
  const { name, kind, args, text } = proposal;
  const inputs = args.map((arg) => `${arg.name} (${SAVED_ARG_TYPES[arg.type]})`).join(', ');
  return { name, kind: SAVED_KINDS[kind]?.name ?? kind, inputs: inputs || null, text };
}

/** One line of the record: what was asked, how it stands and who decided. */
export function recordLine(ask: SystemAsk): { what: string; stands: string; say: string | null } {
  const by = ask.decidedBy && ask.state !== 'lapsed' ? SYSTEM_RULES.by[ask.decidedBy] : null;
  return {
    what: `${systemAct(ask)}: ${systemTarget(ask)}`,
    stands: by ? `${systemStands(ask)}, ${by}` : systemStands(ask),
    say: ask.say,
  };
}

/** A session's asks that are over, as lines of its Activity. */
export const systemEntries = (record: readonly SystemAsk[] | undefined): CompactEntry[] =>
  (record ?? []).map((ask) => {
    const { what, stands, say } = recordLine(ask);
    return {
      key: `system:${ask.id}`,
      at: ask.createdAt,
      kind: 'system',
      title: SYSTEM_ASKS.asked,
      detail: [what, stands, say].filter(Boolean).join(' · '),
      link: null,
      failed: ask.outcome === 'failed' || ask.outcome === 'not-here',
    };
  });
