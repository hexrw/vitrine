// What the page may change in a session that runs through the Agent SDK, while it runs, and what a
// message to it may carry (docs/sessions.md, "Sessions through the Agent SDK"): the permission
// modes and models its header offers, who may choose which, the images a prompt takes. The page
// draws its menus from here and the server checks by it (src/server/sdk-control-routes.ts); the
// modes and their words are the start options' (start-options.ts).
import { asksMore, CLAUDE_DEFAULT, PERMISSION_MODES, type StartChoice } from './start-options.ts';
import type { ChatAnswer, ChatSuggestion, StartPermissionMode } from './types.ts';

/** The modes a running session can be put in; bypassPermissions never is. */
export type SessionMode = 'manual' | 'plan' | 'acceptEdits' | 'auto';
const OFFERED: readonly StartPermissionMode[] = ['manual', 'plan', 'acceptEdits', 'auto'];

export const isSessionMode = (value: unknown): value is SessionMode =>
  OFFERED.some((mode) => mode === value);

/** Those modes with their words, in the start options' order. */
export const SESSION_MODES: readonly StartChoice<SessionMode>[] = PERMISSION_MODES.flatMap(
  ({ value, ...words }) => (isSessionMode(value) ? [{ ...words, value }] : []),
);

/** The SDK's word for asking first is `default`; Claude Code's flag says `manual`. */
export const toSdkMode = (mode: SessionMode): string => (mode === 'manual' ? 'default' : mode);
export const fromSdkMode = (said: string): string => (said === 'default' ? 'manual' : said);

/**
 * Why a caller who is not the owner at the Mac may not put a running session in `mode`, or null
 * when it may: the start options' rule for a device (remoteStartRefusal), where only a mode that
 * asks more is a device's to choose.
 */
export function remoteModeRefusal(mode: SessionMode): string | null {
  if (asksMore(mode)) return null;
  return remoteModeWords(PERMISSION_MODES.find((m) => m.value === mode)?.label ?? mode);
}

const remoteModeWords = (label: string): string =>
  `${label} is chosen only at the Mac: from here a session can be put in Plan only or Ask first`;

/**
 * The same for an answer that puts the session in a mode: a plan approved into one, an "always"
 * choice that switches to one. `suggestions` are the request's own. Null for every other answer,
 * and for a mode that is none: the answer itself is refused then.
 */
export function remoteAnswerRefusal(
  answer: ChatAnswer,
  suggestions: readonly ChatSuggestion[] = [],
): string | null {
  const said =
    answer.kind === 'approve'
      ? answer.mode
      : answer.kind === 'always'
        ? suggestions.find((s) => s.index === answer.suggestion && s.type === 'setMode')?.mode
        : null;
  if (typeof said !== 'string') return null;
  const mode = PERMISSION_MODES.find((m) => m.value === fromSdkMode(said));
  if (!mode || asksMore(mode.value)) return null;
  return remoteModeWords(mode.label);
}

/**
 * The models offered for a running session: Claude Code's own aliases, each the newest of its
 * family, and its default. `value` is what the route takes.
 */
export const SESSION_MODELS: readonly { value: string; label: string }[] = [
  { value: CLAUDE_DEFAULT, label: 'Claude Code’s own default' },
  { value: 'opus', label: 'Opus' },
  { value: 'sonnet', label: 'Sonnet' },
  { value: 'haiku', label: 'Haiku' },
];

/** The image types a message takes. */
export const PROMPT_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const;
export type PromptImageType = (typeof PROMPT_IMAGE_TYPES)[number];

/**
 * The images one message takes. Each: the Messages API refuses an image over 5 MB as base64, which
 * is 3.75 MB of file. Together: the message goes to the session daemon in one frame of 16 MB
 * (MAX_FRAME, src/daemon/protocol.ts), base64 included.
 */
export const PROMPT_IMAGES = {
  each: 3.75 * 1024 * 1024,
  count: 10,
  total: 10 * 1024 * 1024,
} as const;

const mb = (bytes: number) => `${bytes / (1024 * 1024)} MB`;

/** Why images of these sizes cannot go in one message, in words, or null when they can. */
export function imagesRefusal(sizes: readonly number[]): string | null {
  if (sizes.some((bytes) => bytes > PROMPT_IMAGES.each)) {
    return `Larger than ${mb(PROMPT_IMAGES.each)}, the most Claude takes for one image`;
  }
  if (sizes.length > PROMPT_IMAGES.count) {
    return `A message takes at most ${PROMPT_IMAGES.count} images`;
  }
  if (sizes.reduce((sum, bytes) => sum + bytes, 0) > PROMPT_IMAGES.total) {
    return `The images of one message are at most ${mb(PROMPT_IMAGES.total)} together`;
  }
  return null;
}
