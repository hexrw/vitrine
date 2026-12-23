// An iPhone's photo attached in the chat (docs/chat.md, "Attachments"): HEIC and HEIF, which
// Claude does not read, turned into a JPEG by the Mac's own `sips`, on a copy in the session's
// folder of attachments; the copy goes and the JPEG is what is kept. Told by its bytes, as every
// attachment is. Where there is no sips (another system), or it fails, the file is refused in words.
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROMPT_IMAGES } from '../shared/sdk-control.ts';
import {
  ATTACHMENT_MAX,
  AttachmentError,
  attachmentName,
  attachmentsDir,
  isJpeg,
} from './attachments.ts';
import { runCommand } from './run.ts';

/** The brands an HEIC or HEIF file names in its first box; AVIF shares the box, not these. */
const BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'hevm', 'hevs']);

const latin = (bytes: Uint8Array, from: number, to: number) =>
  Buffer.from(bytes.subarray(from, to)).toString('latin1');

/** Whether the bytes are an HEIC or HEIF picture: its file type box names one of their brands. */
export function isHeic(bytes: Uint8Array): boolean {
  if (bytes.length < 16 || latin(bytes, 4, 8) !== 'ftyp') return false;
  const size = Buffer.from(bytes.subarray(0, 4)).readUInt32BE(0);
  const end = Math.min(size, bytes.length, 256);
  // The major brand, its version, then the compatible brands, four letters each.
  for (let at = 8; at + 4 <= end; at += 4) {
    if (at !== 12 && BRANDS.has(latin(bytes, at, at + 4))) return true;
  }
  return false;
}

/** The Mac's image tool. VITRINE_SIPS_BIN is a test's stand-in for it. */
const sips = () => process.env.VITRINE_SIPS_BIN || '/usr/bin/sips';
/** A photo takes well under a second; one that takes this long is stopped. */
const DEADLINE_MS = 20_000;
/**
 * The long side (px) a photo is brought to when its JPEG is more than Claude takes as one image
 * (PROMPT_IMAGES.each): more than Claude looks at, and well under that size.
 */
const LONG_SIDE = 2576;

const REFUSED = {
  missing: 'HEIC photos can only be attached where Vitrine runs on a Mac: attach a JPEG or a PNG.',
  failed: 'This HEIC photo could not be turned into a JPEG: attach it as a JPEG or a PNG.',
  tooBig: `As a JPEG this photo is larger than ${ATTACHMENT_MAX >> 20} MB.`,
};

/** The photo as a JPEG's bytes, at most ATTACHMENT_MAX; refuses in words what it cannot turn. */
export async function heicToJpeg(
  hostedId: string,
  bytes: Uint8Array,
  timeoutMs = DEADLINE_MS,
): Promise<Buffer> {
  const dir = attachmentsDir(hostedId);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // Named as attachments are, so the hourly sweep takes what a stopped server left.
  const from = join(dir, attachmentName('heic'));
  const to = join(dir, attachmentName('jpg'));
  const turn = async (more: readonly string[]) => {
    const ran = await runCommand([sips(), '-s', 'format', 'jpeg', ...more, from, '--out', to], {
      timeoutMs,
    });
    if (ran.failed !== null) throw new AttachmentError(REFUSED.missing, 415);
    // sips may say it failed and still end with 0: the picture tells.
    if (ran.timedOut || ran.code !== 0) throw new AttachmentError(REFUSED.failed, 415);
    return statSync(to, { throwIfNoEntry: false })?.size ?? 0;
  };
  try {
    writeFileSync(from, bytes, { mode: 0o600, flag: 'wx' });
    let size = await turn([]);
    if (size > PROMPT_IMAGES.each) size = await turn(['-Z', String(LONG_SIDE)]);
    if (size > ATTACHMENT_MAX) throw new AttachmentError(REFUSED.tooBig, 413);
    const jpeg = size > 0 ? readFileSync(to) : Buffer.alloc(0);
    if (!isJpeg(jpeg)) throw new AttachmentError(REFUSED.failed, 415);
    return jpeg;
  } finally {
    rmSync(from, { force: true });
    rmSync(to, { force: true });
  }
}
