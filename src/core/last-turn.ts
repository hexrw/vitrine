// How a session's last turn ended, from its transcript's end: the first sentence of the last
// message, for the Sessions list's row, and whether that message only promised work
// (docs/sessions.md, "What a resting row says"). Read once per turn: a list asks only for a session
// that rests, and a transcript is read again only when its size or time changed. Only what Claude
// itself wrote in the session's own conversation counts: no subagent's words, no tool's output, no
// error Claude Code put in a reply's place.
import { statSync } from 'node:fs';
import { plainLine } from '../shared/plain-line.ts';
import { tail } from './compact.ts';
import { redact } from './redact.ts';
import { promisesWork } from './stopped-early.ts';
import { parseLine, type TranscriptRecord } from './transcript.ts';

/** A row's line holds about this many characters. */
export const WORDS_CHARS = 90;
/** How much of the end is read, and how much when no message was in it. */
const FIRST_READ = 64 << 10;
const LAST_READ = 1 << 20;
/** Transcripts whose reading is kept. */
const KEPT = 1000;

export interface LastTurn {
  /** The last message's first sentence, plain, at most WORDS_CHARS characters; null for no words. */
  words: string | null;
  /** When the last message was written. */
  at: number | null;
  /**
   * The turn ended on a message that only promises work: nothing was called, asked or typed after
   * it, and nothing was left running by the turn's own calls.
   */
  promises: boolean;
}

/** Marks a sentence's end, unless a shortened word stands before it ("e.g. this"). */
const SENTENCE_END = /[.!?…](?:["”’)\]]*)(?=\s+[^\p{Ll}\s])/gu;
const SHORTENED = /(?:^|[\s(])(?:e\.g|i\.e|etc|vs|cf|no|approx|např|tj|tzn|atd|resp|\p{L})\.$/iu;

/** A message's first sentence as plain text; its first heading only when it has nothing else. */
export function firstWords(markdown: string): string | null {
  const prose = markdown
    .replace(/(^|\n)[ \t]*(```|~~~)[\s\S]*?(?:\n[ \t]*\2[^\n]*|$)/g, '\n')
    .replace(/<!--[\s\S]*?-->/g, '')
    .split('\n')
    .filter((line) => !/^\s*\|/.test(line));
  const spoken = (lines: readonly string[]) =>
    lines.map(plainLine).find((line) => /[\p{L}\p{N}]/u.test(line));
  const line = spoken(prose.filter((l) => !/^\s*#{1,6}\s/.test(l))) ?? spoken(prose);
  if (!line) return null;
  let sentence = line;
  for (const end of line.matchAll(SENTENCE_END)) {
    const upTo = line.slice(0, end.index + end[0].length);
    if (SHORTENED.test(upTo)) continue;
    sentence = upTo;
    break;
  }
  return short(redact(sentence).replace(/:$/, '').trim());
}

function short(text: string): string | null {
  const chars = [...text];
  if (chars.length <= WORDS_CHARS) return text || null;
  const cut = chars.slice(0, WORDS_CHARS - 1).join('');
  const space = cut.lastIndexOf(' ');
  return `${(space > WORDS_CHARS * 0.7 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** Tools whose work goes on, or comes back, after the turn has ended. */
const GOES_ON = new Set(['Monitor', 'ScheduleWakeup', 'CronCreate', 'Workflow', 'SendMessage']);
/** What a session asks Vitrine for before it ends its turn (a wake-up, a compaction, a question). */
const ASKS_VITRINE = /\bvitrine\s+(?:wake|compact|question|action|remind|session)\b/;

function goesOn(rec: Extract<TranscriptRecord, { kind: 'tool' }>): boolean {
  if (rec.input.run_in_background === true || GOES_ON.has(rec.name)) return true;
  const command = rec.input.command;
  return typeof command === 'string' && ASKS_VITRINE.test(command);
}

interface Scan extends LastTurn {
  found: boolean;
  /** The prompt that began the turn was reached. */
  begun: boolean;
}

/** Reads the lines from the newest back to the prompt the last message answers. */
export function scanTurn(lines: readonly string[]): Scan {
  let message: { id: string | null; at: number | null; texts: string[] } | null = null;
  // Anything after the message, or work the turn left going: the message's promise says nothing.
  let more = false;
  let begun = false;
  for (let i = lines.length - 1; i >= 0 && !begun; i--) {
    const text = lines[i] ?? '';
    if (!/"(?:assistant|user|queued_command|compact_boundary)"/.test(text)) continue;
    const line = parseLine(text);
    if (!line || line.sidechain) continue;
    // Claude Code's own words in a reply's place: an error, a limit reached.
    const made = line.records.some((r) => r.kind === 'assistant' && r.model === '<synthetic>');
    if (made) {
      if (!message) more = true;
      continue;
    }
    for (const rec of line.records.toReversed()) {
      if (rec.kind === 'text') {
        if (!message) message = { id: rec.messageId, at: line.at, texts: [rec.text] };
        else if (rec.messageId !== null && rec.messageId === message.id)
          message.texts.unshift(rec.text);
      } else if (rec.kind === 'prompt' || rec.kind === 'command') {
        if (message) begun = true;
        else more = true;
      } else if (!message) {
        if (rec.kind !== 'assistant') more = true;
      } else if (rec.kind === 'tool' && goesOn(rec)) more = true;
    }
  }
  if (!message) return { words: null, at: null, promises: false, found: false, begun };
  const said = message.texts.join('\n\n');
  return {
    words: firstWords(said),
    at: message.at,
    promises: !more && promisesWork(said),
    found: true,
    begun,
  };
}

const linesOf = (read: { text: Buffer; whole: boolean }): string[] => {
  const lines = read.text.toString('utf8').split('\n');
  // Read from the middle of the file, the first line is a piece of one.
  return read.whole ? lines : lines.slice(1);
};

/** How the last turn ended, from the transcript's last 64 KB, 1 MB at most; null for no message. */
export function readLastTurn(path: string): LastTurn | null {
  const first = tail(path, FIRST_READ);
  if (!first) return null;
  let scan = scanTurn(linesOf(first));
  // Further back when the message is, or when a promise's turn may have left work running there.
  if (!first.whole && (!scan.found || (scan.promises && !scan.begun))) {
    const more = tail(path, LAST_READ);
    if (more) scan = scanTurn(linesOf(more));
  }
  return scan.found ? { words: scan.words, at: scan.at, promises: scan.promises } : null;
}

/**
 * Whether the conversation ends on Claude's own words, so that the turn it was in came to its end:
 * false after a call, a tool's answer, a prompt nobody answered, or an error in a reply's place.
 */
export function endsOnReply(path: string): boolean {
  const read = tail(path, FIRST_READ);
  for (const text of read ? linesOf(read).reverse() : []) {
    if (!/"(?:assistant|user)"/.test(text)) continue;
    const line = parseLine(text);
    if (!line || line.sidechain || line.records.length === 0) continue;
    if (line.records.some((r) => r.kind === 'assistant' && r.model === '<synthetic>')) return false;
    const last = line.records.findLast((r) => r.kind !== 'assistant');
    if (last) return last.kind === 'text';
  }
  return false;
}

const readings = new Map<string, { size: number; mtime: number; turn: LastTurn | null }>();

/** readLastTurn, kept until the file changes. */
export function lastTurn(path: string | null): LastTurn | null {
  if (!path) return null;
  let size = 0;
  let mtime = 0;
  try {
    const stat = statSync(path);
    size = stat.size;
    mtime = stat.mtimeMs;
  } catch {
    return null;
  }
  const kept = readings.get(path);
  if (kept && kept.size === size && kept.mtime === mtime) return kept.turn;
  const turn = readLastTurn(path);
  readings.delete(path);
  readings.set(path, { size, mtime, turn });
  if (readings.size > KEPT) {
    const oldest = readings.keys().next().value;
    if (oldest !== undefined) readings.delete(oldest);
  }
  return turn;
}
