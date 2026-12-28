// Improvements from the pages (docs/improvements.md): every suggestion (filtered by state), one
// session's, and the owner's Withdraw and Delete. Nothing here applies a suggestion; sessions file them with
// `vitrine suggest` (src/core/suggestions.ts).
import type { Hono } from 'hono';
import type { Db } from '../core/db.ts';
import { loadAudits } from '../core/prompt-audit.ts';
import {
  deleteSuggestion,
  getSuggestion,
  isState,
  listSuggestions,
  type SuggestionRow,
  suggestionView,
  withdrawSuggestion,
} from '../core/suggestions.ts';
import type {
  SuggestionEntry,
  SuggestionSaved,
  SuggestionState,
  SuggestionsResponse,
} from '../shared/types.ts';

const ID = /^sg-[0-9a-f]{4,32}$/;
const SESSION = /^[\w.-]{1,200}$/;

export function suggestionRoutes(
  app: Hono,
  db: Db,
  { notify, now = Date.now }: { notify: (sessions?: string[]) => void; now?: () => number },
): void {
  // The prompt audit's own say how many audits found them (src/core/prompt-audit.ts).
  const view = (row: SuggestionRow): SuggestionEntry => {
    const known =
      row.source === 'audit' ? loadAudits().known.find((k) => k.id === row.id) : undefined;
    return {
      ...suggestionView(row),
      ...(known ? { found: { times: known.times, lastAt: known.lastAt } } : {}),
    };
  };

  app.get('/api/suggestions', (c) => {
    const states: SuggestionState[] = [];
    for (const word of (c.req.query('state') ?? '').split(',')) {
      const state = word.trim();
      if (!state) continue;
      if (!isState(state)) return c.json({ error: `unknown state: ${state}` }, 400);
      states.push(state);
    }
    return c.json({
      suggestions: listSuggestions(db, { states }).map(view),
    } satisfies SuggestionsResponse);
  });

  app.get('/api/sessions/:id/suggestions', (c) => {
    const id = c.req.param('id');
    if (!SESSION.test(id)) return c.json({ error: 'not a session id' }, 400);
    return c.json({
      suggestions: listSuggestions(db, { sessionId: id }).map(suggestionView),
    } satisfies SuggestionsResponse);
  });

  app.post('/api/suggestions/:id/withdraw', (c) => {
    const id = c.req.param('id');
    if (!ID.test(id) || !getSuggestion(db, id)) return c.json({ error: 'no such suggestion' }, 404);
    const result = withdrawSuggestion(db, id, 'owner', now());
    if ('error' in result) return c.json({ error: result.error }, result.status);
    notify(result.row.sessionId ? [result.row.sessionId] : undefined);
    return c.json({ suggestion: suggestionView(result.row) } satisfies SuggestionSaved);
  });

  // The owner's Delete of a withdrawn or rejected suggestion: the same checks as Withdraw.
  app.delete('/api/suggestions/:id', (c) => {
    const id = c.req.param('id');
    if (!ID.test(id) || !getSuggestion(db, id)) return c.json({ error: 'no such suggestion' }, 404);
    const result = deleteSuggestion(db, id);
    if ('error' in result) return c.json({ error: result.error }, result.status);
    notify(result.row.sessionId ? [result.row.sessionId] : undefined);
    return c.json({ ok: true });
  });
}
