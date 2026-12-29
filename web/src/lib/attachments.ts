// Files attached in the chat's prompt box (docs/chat.md, "Attachments"): the server keeps each
// under the data folder by a name it makes (src/core/attachments.ts) and the prompt names it as
// `@path`; a prompt read back from the transcript shows them again as attachments. To a session
// through the Agent SDK an image goes as an image instead (withImages). Plain data.
import { imagesRefusal, PROMPT_IMAGE_TYPES } from '@shared/sdk-control';
import { BOX } from './glossary-chat';

/** The server's limit (src/core/attachments.ts ATTACHMENT_MAX), checked before a file is sent. */
export const ATTACH_MAX = 10 * 1024 * 1024;

export const tooBig = (bytes: number): boolean => bytes > ATTACH_MAX;

/**
 * Whether a failed upload may go through when it is tried again: the connection or the server
 * failed (no status, 408, 429, 5xx). A file the server refused, too large or of another kind,
 * would be refused again.
 */
export const uploadAgain = (error: { status?: number }): boolean =>
  !error.status || error.status === 408 || error.status === 429 || error.status >= 500;

/** A size as people read it. */
export function sizeWords(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} kB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** A file as Claude Code takes it in a prompt. */
export const mention = (path: string) => (/\s/.test(path) ? `@"${path}"` : `@${path}`);

/**
 * The prompt sent: what is written, then each attachment as @path, and a space. Claude Code opens
 * its own file menu while a path after @ is being typed, and that menu takes the Enter that would
 * send the prompt: the space after the last path closes it (seen with Claude Code 2.1.346).
 */
export function withAttachments(text: string, paths: readonly string[]): string {
  if (paths.length === 0) return text;
  const words = text.trim();
  return `${[words, ...paths.map(mention)].filter(Boolean).join(' ')} `;
}

/** A prompt that ends with an @path typed by hand gets the space that closes Claude Code's @ menu. */
export const closesMenu = (text: string): string => (/(^|\s)@\S+$/.test(text) ? `${text} ` : text);

/** An attachment as the server names it, in its session's folder of the data folder's attachments. */
const KEPT =
  /\s*@(?:"([^"]*\/attachments\/([\w-]{1,100})\/(\d{8}-\d{6}-[a-z0-9]{8}\.([a-z0-9]{1,8})))"|(\S*\/attachments\/([\w-]{1,100})\/(\d{8}-\d{6}-[a-z0-9]{8}\.([a-z0-9]{1,8}))))(?=\s|$)/g;
const IMAGES = new Set(['png', 'jpg', 'gif', 'webp']);

/** A name the server made for an image (its thumbnail can be asked for). */
export const isImageName = (name: string): boolean =>
  IMAGES.has(name.slice(name.lastIndexOf('.') + 1).toLowerCase());

/** A prompt's attachments, found by the names the server makes, and its words without them. */
export function attachmentsIn(text: string): {
  text: string;
  files: { hosted: string; name: string; image: boolean }[];
} {
  const files: { hosted: string; name: string; image: boolean }[] = [];
  const rest = text.replace(KEPT, (_all, _q, qHosted, qName, qExt, _p, pHosted, pName, pExt) => {
    const hosted = (qHosted ?? pHosted) as string;
    const name = (qName ?? pName) as string;
    const ext = (qExt ?? pExt) as string;
    files.push({ hosted, name, image: IMAGES.has(ext) });
    return '';
  });
  return files.length === 0 ? { text, files } : { text: rest.trim(), files };
}

/** A file's type is one that goes to Claude as an image. */
export const goesAsImage = (type: string): boolean =>
  PROMPT_IMAGE_TYPES.some((image) => image === type);

/** What the phone's Attach an image picks: those, and an iPhone's own photos, which the server
 * turns into a JPEG (src/core/heic.ts). */
export const PICKED_IMAGES = [...PROMPT_IMAGE_TYPES, 'image/heic', 'image/heif'] as const;

/** The server kept an image Claude reads where another type was sent: a photo it turned into one. */
export const turned = (sent: { type: string }, kept: { type: string }): boolean =>
  !goesAsImage(sent.type) && goesAsImage(kept.type);

/**
 * Why a file cannot be attached, before it is sent to the server; null when it can. `images`: the
 * sizes of the images attached already, where images go as such (null: every file goes by its path).
 */
export function attachRefusal(
  file: { type: string; size: number },
  images: readonly number[] | null,
): string | null {
  if (images && goesAsImage(file.type)) return imagesRefusal([...images, file.size]);
  return tooBig(file.size) ? BOX.attach.tooBig : null;
}

/**
 * A prompt as a session through the Agent SDK takes it: the images attached in its box (`hosted`)
 * out of the text, by the names the server gave them, in their order. Any other file stays in the
 * text as @path, as does an image of another session's.
 */
export function withImages(text: string, hosted: string): { text: string; images: string[] } {
  const images: string[] = [];
  const rest = text.replace(KEPT, (all, _q, qHosted, qName, qExt, _p, pHosted, pName, pExt) => {
    if ((qHosted ?? pHosted) !== hosted || !IMAGES.has(qExt ?? pExt)) return all;
    images.push(qName ?? pName);
    return '';
  });
  return images.length === 0 ? { text, images } : { text: rest.trim(), images };
}
