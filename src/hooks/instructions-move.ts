// From the block in Claude Code's global instructions to the hooks that carry the same text, and
// back (docs/architecture.md, "What a session is told"). `vitrine hooks install` runs the first once
// its hooks are written, so every install and update does; the block goes only when those hooks are
// in the settings, hooks are not turned off and the installed command answers. Until then it stays,
// and with it what sessions read. `vitrine instructions --as-block` is the way back: a mark in the
// data folder says so, and every install then keeps the block.
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { composeInstructions, type TextSettings, textFor } from '../core/instructions/compose.ts';
import { homeDir } from '../core/paths.ts';
import { readConfig } from '../core/slot-config.ts';
import { type BlockState, blockIn, putBlock, takeOutBlock } from './instructions.ts';
import { currentSettings } from './instructions-note.ts';
import { allHooksOff, instructionsHooked } from './settings.ts';

const markFile = () => join(homeDir(), 'instructions', 'as-block');

/** Whether the owner keeps the text in a block (`vitrine instructions --as-block`). */
export const keptAsBlock = (): boolean => existsSync(markFile());

export function keepAsBlock(on: boolean): void {
  if (on) {
    mkdirSync(dirname(markFile()), { recursive: true });
    writeFileSync(markFile(), '');
  } else rmSync(markFile(), { force: true });
}

/** The block's text, which every session reads: the one of a session Vitrine runs; empty for none. */
export const blockBody = (
  settings: TextSettings = currentSettings(),
  slot: boolean = readConfig().enabled,
  root?: string,
): string => composeInstructions('hosted', settings, { slot, root }).text;

/** Why the hooks cannot carry the text with these settings; null when they can. */
export function notCarried(settings: string): string | null {
  if (!instructionsHooked(settings)) return 'the hooks that carry the text are not installed';
  if (allHooksOff(settings)) return 'Claude Code’s hooks are turned off (disableAllHooks)';
  return null;
}

export const CHANGED_BY_HAND = (memory: string): string =>
  `the markers of the Vitrine block in ${memory} were changed by hand, so it is left alone: take out by hand what is left of it`;

export interface Moved {
  /** What was done, or would be; null: nothing. */
  did: string | null;
  /** What was left as it is, and why; null: nothing to say. */
  kept: string | null;
}

/**
 * After the hooks were written: takes the old block out of `memory`, or says why it stays. `settings`
 * is the text of settings.json as it is now, `answers` asks the installed command (hookAnswers).
 */
export async function moveBlock(
  memory: string,
  {
    settings,
    answers,
    asBlock = keptAsBlock(),
    dryRun = false,
  }: {
    settings: string;
    answers: () => Promise<string | null>;
    asBlock?: boolean;
    dryRun?: boolean;
  },
): Promise<Moved> {
  const state: BlockState = blockIn(memory);
  if (state === 'changed') return { did: null, kept: CHANGED_BY_HAND(memory) };
  if (asBlock) return { did: dryRun ? null : writeBlock(memory, blockBody()), kept: null };
  if (state === 'none') return { did: null, kept: null };
  const told = 'a hook tells sessions the same when they start';
  // Nothing is written yet, so nothing can answer yet.
  if (dryRun) {
    const did = `take the Vitrine block out of ${memory}: ${told} (a copy of the file is kept beside it)`;
    return { did, kept: null };
  }
  const why = notCarried(settings) ?? (await answers());
  if (why) return { did: null, kept: `the Vitrine block in ${memory} stays: ${why}` };
  const { copy } = takeOutBlock(memory);
  const did = `the Vitrine block taken out of ${memory}: ${told} (copy of the file before: ${copy})`;
  return { did, kept: null };
}

/** Writes the block that holds `body`, or takes it out for an empty one; what that did, if anything. */
export function writeBlock(memory: string, body: string): string | null {
  if (body === '') {
    return takeOutBlock(memory).changed ? `the Vitrine block taken out of ${memory}` : null;
  }
  return putBlock(memory, body) ? `the Vitrine block in ${memory} written` : null;
}

/** The same where a block is, and only there: nothing puts one into a file without it. */
export const refreshBlock = (memory: string, body: string): string | null =>
  blockIn(memory) === 'whole' ? writeBlock(memory, body) : null;

/** `vitrine doctor`'s line: where sessions get the text from, which one, and what to do about it. */
export function toldLine({
  memory,
  state,
  asBlock,
  notCarried: why,
  settings,
}: {
  memory: string;
  state: BlockState;
  asBlock: boolean;
  /** notCarried of the settings file. */
  notCarried: string | null;
  settings: TextSettings;
}): string {
  const rules = textFor('hosted', settings);
  if (state === 'whole') {
    return asBlock
      ? `from the block in ${memory}, as you chose (back to the hooks: vitrine instructions --as-hook)`
      : `from an old block in ${memory}, and the hooks stay quiet; take it out (vitrine hooks install)`;
  }
  const left = state === 'changed' ? `; ${CHANGED_BY_HAND(memory)}` : `; no block in ${memory}`;
  if (rules === null) return `off: sessions are told nothing${left}`;
  if (why) return `NONE: ${why} (vitrine hooks install)${left}`;
  const outside = textFor('outside', settings) ?? 'nothing';
  return `from the hooks: ${rules} for sessions Vitrine runs, ${outside} for those started elsewhere${left}`;
}
