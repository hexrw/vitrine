// `vitrine worktrees`: a project's worktrees, which of them can go, and the files two of them change
// (docs/worktrees.md). It reads git and the store itself, so it answers with the server down, and
// changes nothing: the owner removes one on the project's page.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { type Db, open } from '../core/db.ts';
import { projectHolding } from '../core/hosted-rows.ts';
import * as t from '../core/schema.ts';
import { Slot } from '../core/slot.ts';
import { slotDir } from '../core/slot-config.ts';
import { mergedByForge } from '../core/worktree-forge.ts';
import { conflictLines, worktreeLines } from '../core/worktree-lines.ts';
import { overlapsOf, readChanging } from '../core/worktree-overlaps.ts';
import { listProjectWorktrees, projectCheckouts, readerDeps } from '../core/worktrees.ts';
import { type CommandSpec, die, type Input } from './args.ts';
import { insideSession } from './common.ts';

/** The project named: its id, its name, or `.` for the one that holds this folder. */
function projectOf(db: Db, said: string | undefined): string | undefined {
  if (said === undefined) return undefined;
  const all = db.select({ id: t.projects.id, name: t.projects.name }).from(t.projects).all();
  const found =
    said === '.'
      ? projectHolding(db, process.cwd())
      : (all.find((p) => p.id === said) ?? all.find((p) => p.name === said));
  if (!found) {
    die(said === '.' ? 'no project Vitrine knows holds this folder' : `no such project: ${said}`);
  }
  return found.id;
}

/** What the heavy slot's holders run now; nothing when the slot was never used. */
function heavyNow(): { cwd: string | null; phrase: string }[] {
  if (!existsSync(join(slotDir(), 'slot.db'))) return [];
  const slot = new Slot();
  try {
    return slot.state().holds.map(({ cwd, phrase }) => ({ cwd, phrase }));
  } finally {
    slot.close();
  }
}

async function run(input: Input): Promise<void> {
  const db = open();
  const json = input.flag('json');
  const project = projectOf(db, input.str('project'));
  const deps = readerDeps();
  if (input.flag('conflicts')) {
    const changing = await readChanging(db, deps.git);
    if (project) {
      const paths = new Set(projectCheckouts(db, project).map((c) => c.path));
      changing.checkouts = changing.checkouts.filter((c) => paths.has(c.path));
    }
    if (json) {
      console.log(JSON.stringify({ sessions: overlapsOf(changing), at: changing.at }, null, 2));
    } else console.log(conflictLines(changing).join('\n'));
    return;
  }
  const checkouts = await listProjectWorktrees(
    db,
    // The forge is asked for the person who types it, not for a session.
    { ...deps, heavy: heavyNow, merged: insideSession() ? null : mergedByForge() },
    project,
  );
  console.log(json ? JSON.stringify({ checkouts }, null, 2) : worktreeLines(checkouts).join('\n'));
}

export const WORKTREES: CommandSpec[] = [
  {
    name: 'worktrees',
    group: 'look',
    summary: 'Your projects’ git worktrees, which can go, and files two sessions change',
    details: [
      'One word for each worktree: safe to remove (merged, clean, nobody in it), has work (commits ' +
        'or files that are nowhere else), in use (a session, a dev server or a lock holds it) or ' +
        'unknown. Whether a squashed branch was merged is asked of GitHub through its command line ' +
        'tool, gh, when a person runs this; a session is told unknown.',
      'With --conflicts: the files that two or more worktrees with a live session change, by name.',
      'It changes nothing. The owner removes a worktree on the project’s page, under Worktrees.',
    ],
    examples: [
      'vitrine worktrees',
      'vitrine worktrees --project shop',
      'vitrine worktrees --project . --conflicts',
    ],
    options: [
      {
        name: 'project',
        type: 'string',
        metavar: 'NAME',
        help: 'one project: its name or id, or . for this folder’s',
      },
      { name: 'conflicts', type: 'boolean', help: 'the files changed in more than one worktree' },
      { name: 'json', type: 'boolean', help: 'one JSON object' },
    ],
    run,
  },
];
