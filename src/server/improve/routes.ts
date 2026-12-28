// The improvements' reviewer's routes (docs/improvements.md, "The reviewer" and "Deciding"), on
// the terminal bridge's app so they get the bridge's checks, as the routines' do: the reviewer's
// status and its batches for the page, one batch started by the owner by hand, and the owner's
// decisions on the changes it proposed. Starting and deciding are refused when the request is not
// a browser page's (Sec-Fetch-Site: same-origin, which every browser sends and a command does
// not): a run spends the owner's usage and a decision is the owner's alone, so a session's
// command (or the master's) can do neither. Starting is refused too while the setting
// improveReviewer (or improvements) is off; deciding is not, so a batch already drafted can be
// decided after the reviewer is turned off.
//
// Applying (POST /api/improve/apply) and Undo (POST /api/improve/apply/:id/undo, and
// /api/improve/apply/batch/:batch/undo for a whole Apply) write Claude Code's instructions and
// skills on this machine: only a browser page's request from this machine (the gate's local
// caller) may, never a paired device (they are on the Mac-only list), a session's command or the
// master. Applying is refused while improveApply is off; Undo is not, so a change can be taken back.
//
// The loop's rules (GET /api/improve/rules: each loop-added rule with its recurrence and cost, the
// files against their budgets, the prune's schedule) read the instruction files on this machine,
// and Prune now (POST /api/improve/prune) spends the owner's usage on a prune batch: both for this
// machine only (the Mac-only list); Prune now only for a browser page's request, refused with a
// sentence while improvePrune is off or a cap holds.
//
// Audit now (POST /api/improve/audit) starts one prompt audit by hand (audit.ts), as Review now
// starts a batch: only for a browser page's request, a paired device's too, refused while the
// setting promptAudit is off or an audit goes.
import type { Context, Hono } from 'hono';
import { readDecision } from '../../core/suggestion-decide.ts';
import { REVIEWER_OFF, runView } from '../../core/suggestion-review.ts';
import { suggestionView } from '../../core/suggestions.ts';
import type {
  ImproveApplyResponse,
  ImproveApprovedRest,
  ImproveBatchesResponse,
  ImproveBatchUndoResponse,
  ImproveDecided,
  ImproveRulesResponse,
  ImproveRunStarted,
  ImproveStatus,
  ImproveUndoResponse,
  PromptAuditStarted,
} from '../../shared/types.ts';
import { callerOf } from '../gate.ts';
import type { PromptAudit } from './audit.ts';
import type { Reviewer } from './service.ts';

export const IMPROVE_PREFIX = '/api/improve';

export const REVIEW_OWNER_ONLY =
  'A review batch is started by the owner on the Improvements page; a session cannot start one.';

export const DECIDE_OWNER_ONLY =
  'A proposed change is approved or rejected by the owner on the Improvements page; a session cannot decide one.';

export const AUDIT_OWNER_ONLY =
  'A prompt audit is started by the owner on the Improvements page; a session cannot start one.';

export const PRUNE_OWNER_ONLY =
  'A prune batch is started by the owner on the Improvements page of this machine; a session or another device cannot start one.';

export const APPLY_OWNER_ONLY =
  'Approved changes are applied and undone by the owner on the Improvements page of this machine; a session or another device cannot.';

const fromPage = (header: string | undefined): boolean => header === 'same-origin';

/** The owner at this machine: a browser page's request, and the gate's local caller. */
const ownerHere = (c: Context): boolean =>
  fromPage(c.req.header('sec-fetch-site')) && callerOf(c).kind === 'local';

const ID = /^[\w-]{1,40}$/;

/** POST /api/improve/apply's body: the changes to apply and those the owner ticked. */
export function readApply(body: unknown): { ids: string[]; agree: string[] } | { error: string } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { error: 'Apply takes a JSON object: { "ids": ["sg-..."], "agree": [] }.' };
  }
  const b = body as Record<string, unknown>;
  const list = (v: unknown): string[] | null =>
    Array.isArray(v) && v.length <= 50 && v.every((x) => typeof x === 'string' && ID.test(x))
      ? (v as string[])
      : null;
  const ids = list(b.ids);
  if (!ids || ids.length === 0) return { error: 'ids lists the changes to apply (1 to 50).' };
  const agree = b.agree === undefined ? [] : list(b.agree);
  if (!agree) return { error: 'agree lists the changes ticked "weakens a rule: I agree".' };
  return { ids, agree };
}

export function improveRoutes(app: Hono, reviewer: Reviewer, audit?: PromptAudit): void {
  // What waits, the last runs, the week's use against the caps, why nothing started; the audit.
  app.get(`${IMPROVE_PREFIX}/status`, (c) =>
    c.json({ ...reviewer.status(), audit: audit?.status() ?? null } satisfies ImproveStatus),
  );
  // Audit now: one prompt audit, by hand.
  if (audit) {
    app.post(`${IMPROVE_PREFIX}/audit`, (c) => {
      if (!fromPage(c.req.header('sec-fetch-site'))) {
        return c.json({ error: AUDIT_OWNER_ONLY }, 403);
      }
      const started = audit.start('owner');
      if ('error' in started) return c.json({ error: started.error }, started.status);
      return c.json({ audit: started.audit } satisfies PromptAuditStarted, 202);
    });
  }
  app.post(`${IMPROVE_PREFIX}/review`, (c) => {
    if (!reviewer.enabled()) return c.json({ error: REVIEWER_OFF }, 403);
    if (!fromPage(c.req.header('sec-fetch-site'))) {
      return c.json({ error: REVIEW_OWNER_ONLY }, 403);
    }
    const started = reviewer.start('owner');
    if ('error' in started) return c.json({ error: started.error }, started.status);
    return c.json({ run: runView(started.run) } satisfies ImproveRunStarted, 202);
  });
  // The last runs' batches with their changes, those with changes waiting first.
  app.get(`${IMPROVE_PREFIX}/batches`, (c) =>
    c.json({ batches: reviewer.batches() } satisfies ImproveBatchesResponse),
  );
  // The owner's decision on one change: approve (as drafted or edited), reject, or later.
  app.post(`${IMPROVE_PREFIX}/changes/:id`, async (c) => {
    if (!fromPage(c.req.header('sec-fetch-site'))) {
      return c.json({ error: DECIDE_OWNER_ONLY }, 403);
    }
    const body: unknown = await c.req.json().catch(() => null);
    const decision = readDecision(body);
    if ('error' in decision) return c.json({ error: decision.error }, 400);
    const result = reviewer.decide(c.req.param('id'), decision);
    if ('error' in result) return c.json({ error: result.error }, result.status);
    return c.json({ suggestion: suggestionView(result.row) } satisfies ImproveDecided);
  });
  // Every change of the batch still proposed, approved as drafted.
  app.post(`${IMPROVE_PREFIX}/batches/:run/approve-rest`, (c) => {
    if (!fromPage(c.req.header('sec-fetch-site'))) {
      return c.json({ error: DECIDE_OWNER_ONLY }, 403);
    }
    const result = reviewer.approveRest(c.req.param('run'));
    if ('error' in result) return c.json({ error: result.error }, result.status);
    return c.json({ approved: result.approved } satisfies ImproveApprovedRest);
  });
  // The loop-added rules with their recurrence and cost, the files against their budgets.
  app.get(`${IMPROVE_PREFIX}/rules`, (c) =>
    c.json(reviewer.rules() satisfies ImproveRulesResponse),
  );
  // Prune now: one prune batch of the rules past their review date.
  app.post(`${IMPROVE_PREFIX}/prune`, (c) => {
    if (!ownerHere(c)) return c.json({ error: PRUNE_OWNER_ONLY }, 403);
    const started = reviewer.prune();
    if ('error' in started) return c.json({ error: started.error }, started.status);
    return c.json({ run: runView(started.run) } satisfies ImproveRunStarted, 202);
  });
  // Applying approved changes: each through the server's checks, backed up, written, recorded.
  app.post(`${IMPROVE_PREFIX}/apply`, async (c) => {
    if (!ownerHere(c)) return c.json({ error: APPLY_OWNER_ONLY }, 403);
    const body: unknown = await c.req.json().catch(() => null);
    const req = readApply(body);
    if ('error' in req) return c.json({ error: req.error }, 400);
    const result = await reviewer.apply(req.ids, req.agree);
    if ('error' in result) return c.json({ error: result.error }, result.status);
    return c.json(result satisfies ImproveApplyResponse);
  });
  // Undo of one apply: put back, or (the file changed since) a preview to confirm with its base.
  app.post(`${IMPROVE_PREFIX}/apply/:id/undo`, async (c) => {
    if (!ownerHere(c)) return c.json({ error: APPLY_OWNER_ONLY }, 403);
    const body: unknown = await c.req.json().catch(() => ({}));
    const confirm =
      typeof body === 'object' && body !== null && 'confirm' in body
        ? (body as { confirm?: unknown }).confirm
        : undefined;
    const result = reviewer.undo(c.req.param('id'), typeof confirm === 'string' ? confirm : null);
    if ('error' in result) {
      // Not there, or undone already: an error. Anything else is the owner's to act on: why
      // nothing was written, and the backup to put back by hand.
      if (result.status === 404 || !('backupText' in result)) {
        return c.json({ error: result.error }, result.status);
      }
      return c.json({
        refused: result.error,
        backupText: result.backupText ?? null,
      } satisfies ImproveUndoResponse);
    }
    if ('preview' in result) {
      return c.json({ preview: result.preview, base: result.base } satisfies ImproveUndoResponse);
    }
    return c.json({ entry: result.entry } satisfies ImproveUndoResponse);
  });
  // Undo of a whole Apply, newest first.
  app.post(`${IMPROVE_PREFIX}/apply/batch/:batch/undo`, (c) => {
    if (!ownerHere(c)) return c.json({ error: APPLY_OWNER_ONLY }, 403);
    return c.json(reviewer.undoBatch(c.req.param('batch')) satisfies ImproveBatchUndoResponse);
  });
}
