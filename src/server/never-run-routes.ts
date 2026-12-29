// What the Settings page needs beside the never-run list (src/shared/never-run.ts) to show it:
// whether Claude Code's settings hold the hook that looks at it before each command, and this
// computer's home folder, so that a command can be tried on the page. The list itself is the setting
// `neverRun`, changed as every setting is; nothing here changes anything.
import { join } from 'node:path';
import type { Hono } from 'hono';
import { homeFolder } from '../core/auto-accept.ts';
import { claudeDir } from '../core/paths.ts';
import { neverRunHooked } from '../hooks/settings.ts';
import type { NeverRunResponse } from '../shared/types.ts';

export function neverRunRoutes(app: Hono): void {
  app.get('/api/never-run', (c) =>
    c.json({
      hooked: neverRunHooked(join(claudeDir(), 'settings.json')),
      home: homeFolder(),
    } satisfies NeverRunResponse),
  );
}
