// Two checks on what a long-living session writes into its memory (docs/long-living.md), both read
// from its own transcript:
//   ownerSaid        a proposal of the owner's words stands, exactly and as whole sentences, in a
//                    prompt they typed: not one another session, the master or Vitrine sent, and not
//                    in what Vitrine put beside their words in one of theirs.
//   copiedFromTools  a lesson repeats what a tool answered: a page or a file must not write a
//                    session's lessons for it.
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { ownerTyped } from '../../hooks/improve.ts';
import { withoutTicketTitle } from '../../shared/ticket-start.ts';
import { answerAlone } from '../answers.ts';
import type { Db } from '../db.ts';
import { locateTranscript } from '../indexer.ts';
import { withoutPlaces } from '../review-text.ts';
import { promptsNotSent } from '../session-sends.ts';
import { getSession } from '../store.ts';

const oneSpace = (text: string) => text.replace(/\s+/g, ' ').trim();

/** The transcript of a session on this computer, or null. */
export const transcriptOf = (db: Db, sessionId: string): string | null =>
  locateTranscript(sessionId, getSession(db, sessionId)?.cwd ?? process.cwd());

/** Where a quote stands. */
export interface Said {
  text: string;
  /** The prompt's item in the transcript. */
  source: string;
  at: number | null;
}

/** partly: the words are there, cut out of a sentence, which may turn round what it says. */
export type NotSaid = 'no-transcript' | 'not-said' | 'partly';

/** What may stand right before a quote: the end of a sentence, or a list's sign on its line. */
const BEFORE = /(^|[.!?;:\n"“”(•]|\n[^\S\n]*([-*]|\d+[.)]))$/;
const AFTER = /^($|[.!?;:\n"“”)])/;

/** Whether a quote is whole sentences or lines: cut out of one, "never merge it" reads "merge it". */
function wholeSentences(prompt: string, at: number, length: number): boolean {
  const before = `\n${prompt.slice(0, at)}`.replace(/[^\S\n]+$/, '');
  const after = prompt.slice(at + length).replace(/^[^\S\n]+/, '');
  return (
    BEFORE.test(before) && (AFTER.test(after) || /[.!?;:]$/.test(prompt.slice(at, at + length)))
  );
}

/** Finds a quote in a list of prompts, the newest first. */
export function findQuote(
  prompts: readonly { id: string; at: number | null; text: string }[],
  words: string,
): Said | 'not-said' | 'partly' {
  // Line ends count as the end of a sentence, so only runs of other spaces are made one.
  const lines = (text: string) => text.replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n');
  const quote = oneSpace(words);
  if (!quote) return 'not-said';
  const pattern = new RegExp(
    quote
      .split(' ')
      .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('\\s+'),
    'g',
  );
  let partly = false;
  for (const prompt of [...prompts].reverse()) {
    const text = lines(prompt.text);
    for (const match of text.matchAll(pattern)) {
      if (wholeSentences(text, match.index, match[0].length)) {
        return { text: quote, source: prompt.id, at: prompt.at };
      }
      partly = true;
    }
  }
  return partly ? 'partly' : 'not-said';
}

/** A text without what it quotes: lines marked with >, and what stands between two fences. */
function unquoted(text: string): string {
  let fence = '';
  return text
    .split('\n')
    .map((line) => {
      const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1] ?? '';
      if (fence) {
        if (mark.startsWith(fence) && line.trim() === mark) fence = '';
        return '';
      }
      fence = mark;
      return mark || /^\s*>/.test(line) ? '' : line;
    })
    .join('\n');
}

/**
 * What the owner wrote of a prompt of theirs. Vitrine puts an answer beside the question, a comment
 * under a file's lines and a ticket's title into a first prompt: those are others' words.
 */
const ownWords = (prompt: string): string =>
  unquoted(withoutPlaces(withoutTicketTitle(answerAlone(prompt))));

/** Whether the owner typed these words in the session, and where. */
export function ownerSaid(db: Db, sessionId: string, words: string): Said | NotSaid {
  const path = transcriptOf(db, sessionId);
  if (!path) return 'no-transcript';
  const prompts = promptsNotSent(db, sessionId, path)
    .filter((p) => ownerTyped(p.text, null))
    .map((p) => ({ ...p, text: ownWords(p.text) }));
  return findQuote(prompts, words);
}

// ------------------------------------------------------------------ copied from a tool

/** This many characters in a row from a tool's answer are a copy. */
export const COPY_MIN = 60;
/** How much of a long transcript is read, from its end. */
const TAIL_BYTES = 32 << 20;

function tailOf(path: string): string {
  const file = openSync(path, 'r');
  try {
    const { size } = fstatSync(file);
    const length = Math.min(size, TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    readSync(file, buffer, 0, length, size - length);
    return buffer.toString('utf8');
  } finally {
    closeSync(file);
  }
}

/** The words of the tool results in a transcript's text, one string a result. */
function* toolWords(transcript: string): Generator<string> {
  for (const line of transcript.split('\n')) {
    if (!line.includes('"tool_result"')) continue;
    let content: unknown;
    try {
      content = (JSON.parse(line) as { message?: { content?: unknown } }).message?.content;
    } catch {
      continue;
    }
    if (!Array.isArray(content)) continue;
    for (const block of content as { type?: unknown; content?: unknown }[]) {
      if (block?.type !== 'tool_result') continue;
      if (typeof block.content === 'string') yield oneSpace(block.content);
      else if (Array.isArray(block.content)) {
        for (const part of block.content as { text?: unknown }[]) {
          if (typeof part?.text === 'string') yield oneSpace(part.text);
        }
      }
    }
  }
}

/**
 * The longest run of COPY_MIN characters or more that `text` shares with a tool's answer; null for
 * none. `own`: texts it may repeat, such as the lessons it was made from.
 */
export function copiedRun(
  text: string,
  answers: Iterable<string>,
  own: readonly string[] = [],
): string | null {
  const line = oneSpace(text);
  if (line.length < COPY_MIN) return null;
  // Any run of COPY_MIN characters holds one of these whole.
  const step = COPY_MIN / 2;
  const blocks: [at: number, block: string][] = [];
  for (let at = 0; at + step <= line.length; at += step)
    blocks.push([at, line.slice(at, at + step)]);
  const known = own.map(oneSpace);
  for (const answer of answers) {
    for (const [at, block] of blocks) {
      for (
        let found = answer.indexOf(block);
        found >= 0;
        found = answer.indexOf(block, found + 1)
      ) {
        let [from, to] = [0, step];
        while (
          at + from > 0 &&
          found + from > 0 &&
          line[at + from - 1] === answer[found + from - 1]
        )
          from--;
        while (at + to < line.length && line[at + to] === answer[found + to]) to++;
        const run = line.slice(at + from, at + to);
        if (run.length >= COPY_MIN && !known.some((k) => k.includes(run))) return run;
      }
    }
  }
  return null;
}

/** Whether a session's text repeats what a tool answered it. */
export function copiedFromTools(
  db: Db,
  sessionId: string,
  text: string,
  own: readonly string[],
): boolean {
  const path = transcriptOf(db, sessionId);
  return path !== null && copiedRun(text, toolWords(tailOf(path)), own) !== null;
}
