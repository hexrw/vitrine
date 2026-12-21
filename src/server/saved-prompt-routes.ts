// Saved prompts' routes (docs/chat.md, "Prepared and saved prompts"; the contract in
// src/shared/types.ts, "saved prompts"). On the terminal bridge with the chat's writes
// (chatBridgeRoutes): its checks (Origin, Sec-Fetch-Site, this machine, a paired device or the
// board access token) and the terminal token. A paired device may list, use, save, change and
// delete them: they are the owner's own texts, as a prompt typed from the device is
// (src/server/mac-only.ts, DEVICE_MAY's /api/hosted-sessions/*). No command, hook or tool of a
// session calls them.
import type { Context, Hono } from 'hono';
import type { Db } from '../core/db.ts';
import {
  changeSavedPrompt,
  countSavedPromptUse,
  createSavedPrompt,
  deleteSavedPrompt,
  listSavedPrompts,
  SavedPromptError,
} from '../core/saved-prompts.ts';
import type {
  SavedPromptPatch,
  SavedPromptResponse,
  SavedPromptsResponse,
} from '../shared/types.ts';

export const SAVED_PROMPTS_PATH = '/api/hosted-sessions/chat/saved-prompts';

const ID = /^[\w-]{1,64}$/;

/** The fields a body gives for a saved prompt; anything else is left out. */
function fieldsOf(input: Record<string, unknown>): SavedPromptPatch {
  const out: Record<string, unknown> = {};
  for (const key of ['name', 'text', 'scope'] as const) {
    if (key in input) out[key] = input[key];
  }
  return out as SavedPromptPatch;
}

export function savedPromptRoutes(
  app: Hono,
  db: Db,
  body: (req: Request) => Promise<Record<string, unknown>>,
): void {
  const refused = (c: Context, error: unknown) => {
    if (error instanceof SavedPromptError) return c.json({ error: error.message }, error.status);
    throw error;
  };
  const idOf = (c: Context): string | null => {
    const id = c.req.param('id') ?? '';
    return ID.test(id) ? id : null;
  };

  // Everywhere's and one project's (?project=<id>); without it, every one.
  app.get(SAVED_PROMPTS_PATH, (c) => {
    const project = c.req.query('project') || null;
    if (project !== null && !ID.test(project)) return c.json({ error: 'bad project id' }, 400);
    return c.json({ prompts: listSavedPrompts(db, project) } satisfies SavedPromptsResponse);
  });

  app.post(SAVED_PROMPTS_PATH, async (c) => {
    try {
      const prompt = createSavedPrompt(db, fieldsOf(await body(c.req.raw)));
      return c.json({ prompt } satisfies SavedPromptResponse, 201);
    } catch (error) {
      return refused(c, error);
    }
  });

  app.patch(`${SAVED_PROMPTS_PATH}/:id`, async (c) => {
    const id = idOf(c);
    if (!id) return c.json({ error: 'no such saved prompt' }, 404);
    try {
      const prompt = changeSavedPrompt(db, id, fieldsOf(await body(c.req.raw)));
      return c.json({ prompt } satisfies SavedPromptResponse);
    } catch (error) {
      return refused(c, error);
    }
  });

  app.delete(`${SAVED_PROMPTS_PATH}/:id`, (c) => {
    const id = idOf(c);
    if (!id) return c.json({ error: 'no such saved prompt' }, 404);
    try {
      deleteSavedPrompt(db, id);
      return c.json({ ok: true as const });
    } catch (error) {
      return refused(c, error);
    }
  });

  // Put into a box: counted once.
  app.post(`${SAVED_PROMPTS_PATH}/:id/used`, (c) => {
    const id = idOf(c);
    if (!id) return c.json({ error: 'no such saved prompt' }, 404);
    try {
      return c.json({ prompt: countSavedPromptUse(db, id) } satisfies SavedPromptResponse);
    } catch (error) {
      return refused(c, error);
    }
  });
}
