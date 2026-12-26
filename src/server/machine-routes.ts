// GET /api/machine (docs/machine.md): what this computer is and whether its person is at it now,
// for the Settings page and the desktop app; `vitrine presence` reads the same by itself. Reading
// only: the system is asked when somebody asks here, at most once in five seconds, and nothing is
// kept in the store. A paired device and a Claude Code session may read it (src/server/mac-only.ts,
// tests/gate-routes.ts); a caller from outside as every other plain read.
import type { Hono } from 'hono';
import type { Db } from '../core/db.ts';
import { computerChoice, machineState } from '../core/machine.ts';
import { MachineReader } from '../core/machine-reads.ts';
import { getSettings } from '../core/settings.ts';
import type { KeepAwakeState, MachineResponse } from '../shared/types.ts';

export interface MachineRouteOptions {
  /** What reads this computer; the system's when not given. */
  reader?: MachineReader;
  /** Keep this Mac awake's keeper (src/server/awake/keeper.ts); without one nothing is held. */
  awake?: { state(): KeepAwakeState };
}

export function machineRoutes(
  app: Hono,
  db: Db,
  { reader = new MachineReader(), awake }: MachineRouteOptions = {},
): void {
  app.get('/api/machine', async (c) => {
    const { at, reads } = await reader.read();
    const keptAwake = awake?.state().holding ?? false;
    return c.json({
      machine: machineState(computerChoice(getSettings(db)), reads, { keptAwake, at }),
    } satisfies MachineResponse);
  });
}
