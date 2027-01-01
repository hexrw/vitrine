// What Vitrine tells a Claude Code session: one function composes the text, and everything that
// gives, shows or measures it uses it (the hooks in src/hooks/instructions-note.ts, `vitrine
// instructions`, `vitrine doctor`, the block of `vitrine instructions --as-block`). The texts are
// files of the checkout or the release, read when a session starts:
//   instructions.md, instructions-short.md   a session Vitrine runs, by the setting `instructions`
//   instructions-outside.md                  a session started elsewhere (`instructionsOutside`)
//   instructions-subagent.md                 a subagent of either
// A part that only fits an install with a feature on is marked, `<!-- if vault -->...<!-- end vault
// -->`, and is in the text only while that feature is on. docs/dev/claude-setup.md.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { AppSettings } from '../../shared/types.ts';
import { programDir } from '../paths.ts';

/** The texts, by what the settings call them, and the file of each. */
export const TEXT_FILES = {
  full: 'instructions.md',
  short: 'instructions-short.md',
  pointer: 'instructions-outside.md',
  subagent: 'instructions-subagent.md',
} as const;
export type TextName = keyof typeof TEXT_FILES;

/**
 * The most characters each may have with every feature on: every session pays for them, so one that
 * grows past its limit gets shorter words, never a higher limit.
 */
export const TEXT_MAX: Record<TextName, number> = {
  full: 2400,
  short: 1000,
  pointer: 320,
  subagent: 220,
};

/** The session asked about: one Vitrine runs, one started elsewhere, a subagent of either. */
export type SessionKind = 'hosted' | 'outside' | 'subagent';

/** The features a marked part follows, by the name in its markers. */
export interface TextFlags {
  vault: boolean;
  /** Reading mailboxes: the `mailboxes` setting, and the vault on (mailboxes live in it). */
  mailboxes: boolean;
  slot: boolean;
  improvements: boolean;
  questionTool: boolean;
  /** Composio's apps as tools of the vitrine MCP server: the `composio` setting. */
  composio: boolean;
  /** Sessions may write to the master: `masterTalk`, with the master on. */
  masterTalk: boolean;
}

/** Every marked part in. */
export const ALL_ON: TextFlags = {
  vault: true,
  mailboxes: true,
  slot: true,
  improvements: true,
  questionTool: true,
  composio: true,
  masterTalk: true,
};

/** Every marked part out. */
export const ALL_OFF: TextFlags = {
  vault: false,
  mailboxes: false,
  slot: false,
  improvements: false,
  questionTool: false,
  composio: false,
  masterTalk: false,
};

/** The settings the text follows: its form, and its marked parts' features. */
export type TextSettings = Pick<
  AppSettings,
  | 'instructions'
  | 'instructionsOutside'
  | 'vault'
  | 'mailboxes'
  | 'improvements'
  | 'questionTool'
  | 'composio'
  | 'master'
  | 'masterTalk'
>;

/** The features from the settings (each at its default when unset) and the slot's switch. */
export const textFlags = (settings: TextSettings, slot: boolean): TextFlags => ({
  vault: settings.vault === true,
  // The mailboxes' sentence needs the vault on too: they live in it.
  mailboxes: settings.vault === true && settings.mailboxes === true,
  slot,
  improvements: settings.improvements !== false,
  questionTool: settings.questionTool !== false,
  composio: settings.composio === true,
  masterTalk: settings.master !== false && settings.masterTalk !== false,
});

/**
 * The text a session gets, or null for none. `instructions` off is off for every session;
 * `instructionsOutside` decides for those started elsewhere and their subagents (`hosted` false).
 */
export function textFor(
  kind: SessionKind,
  settings: TextSettings,
  { hosted = kind === 'hosted' }: { hosted?: boolean } = {},
): TextName | null {
  const rules = settings.instructions ?? 'full';
  const outside = settings.instructionsOutside ?? 'pointer';
  if (rules === 'off' || (!hosted && outside === 'off')) return null;
  if (kind === 'subagent') return 'subagent';
  return hosted ? rules : outside;
}

const MARKED = /<!-- if (\w+) -->([\s\S]*?)<!-- end \1 -->/g;

/** A text with each marked part kept while its feature is on. */
export function render(source: string, flags: TextFlags): string {
  const on: Partial<Record<string, boolean>> = { ...flags };
  // A name no setting answers keeps its part: only a known feature that is off takes one out.
  return source
    .replace(MARKED, (_, name: string, part: string) => (on[name] === false ? '' : part))
    .trimEnd();
}

/**
 * Where the texts are: the folder the running program is in, or from source the one this code is in,
 * so that they are always those that go with it, whatever VITRINE_ROOT names.
 */
const textsDir = (): string =>
  import.meta.dir.startsWith('/$bunfs') || import.meta.dir.startsWith('B:\\~BUN')
    ? programDir()
    : resolve(import.meta.dir, '../../..');

/** One of the texts as a session reads it, from the checkout or release `root`. */
export const textOf = (name: TextName, flags: TextFlags, root = textsDir()): string =>
  render(readFileSync(join(root, TEXT_FILES[name]), 'utf8'), flags);

export interface Composed {
  /** Which text it is; null, with no text, when the settings say none. */
  name: TextName | null;
  text: string;
}

/** What a session is told. */
export function composeInstructions(
  kind: SessionKind,
  settings: TextSettings,
  { slot, hosted, root }: { slot: boolean; hosted?: boolean; root?: string },
): Composed {
  const name = textFor(kind, settings, { hosted });
  return { name, text: name === null ? '' : textOf(name, textFlags(settings, slot), root) };
}

/** What a session was told, kept as this: the same text has the same mark. */
export const markOf = (text: string): string =>
  createHash('sha256').update(text).digest('hex').slice(0, 16);
