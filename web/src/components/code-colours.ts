// Asks the code worker (code-colours.worker.ts) for a block's colours, once the block comes on
// screen, and keeps the answers, so a block drawn again (the chat's window moving, a call opened
// twice) is coloured before it paints. The worker starts the first time a block needs it; when it
// cannot start or fails, blocks stay plain.
import type { CodeLanguage, Run } from '@/lib/code';
import type { ColourAnswer, ColourRequest } from './code-colours.worker';

let worker: Worker | null = null;
let broken = false;
let nextId = 0;
const waiting = new Map<number, (lines: Run[][] | null) => void>();

/** Answers kept, newest last; the oldest go past this many. */
const KEEP = 400;
const kept = new Map<string, Run[][] | null>();
const asked = new Map<string, Promise<Run[][] | null>>();

const keyOf = (code: string, lang: CodeLanguage) => `${lang}\u0000${code}`;

function start(): Worker | null {
  if (worker || broken) return worker;
  try {
    worker = new Worker(new URL('./code-colours.worker.ts', import.meta.url), {
      type: 'module',
      name: 'code-colours',
    });
  } catch {
    broken = true;
    return null;
  }
  worker.onmessage = (event: MessageEvent<ColourAnswer>) => {
    const { id, lines } = event.data;
    waiting.get(id)?.(lines);
    waiting.delete(id);
  };
  worker.onerror = () => {
    broken = true;
    worker?.terminate();
    worker = null;
    for (const done of waiting.values()) done(null);
    waiting.clear();
  };
  return worker;
}

/** The colours already known for this code, or undefined when they must be asked for. */
export function knownColours(code: string, lang: CodeLanguage): Run[][] | null | undefined {
  return kept.get(keyOf(code, lang));
}

/** The code's colours, line by line; null when it stays plain. */
export function colours(code: string, lang: CodeLanguage): Promise<Run[][] | null> {
  const key = keyOf(code, lang);
  if (kept.has(key)) return Promise.resolve(kept.get(key) ?? null);
  const pending = asked.get(key);
  if (pending) return pending;
  const w = start();
  if (!w) return Promise.resolve(null);
  const id = ++nextId;
  const answer = new Promise<Run[][] | null>((resolve) => {
    waiting.set(id, resolve);
    const request: ColourRequest = { id, code, lang };
    w.postMessage(request);
  }).then((lines) => {
    asked.delete(key);
    kept.set(key, lines);
    if (kept.size > KEEP) kept.delete(kept.keys().next().value ?? '');
    return lines;
  });
  asked.set(key, answer);
  return answer;
}

// ------------------------------------------------------------------ on screen

const seen = new WeakMap<Element, () => void>();
/** One observer per scrolling box that marks itself (`data-code-root`), and one for the window. */
let pageObserver: IntersectionObserver | null = null;
const boxObservers = new WeakMap<Element, IntersectionObserver>();

function observerFor(root: Element | null): IntersectionObserver {
  const existing = root ? boxObservers.get(root) : pageObserver;
  if (existing) return existing;
  const observer: IntersectionObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const run = seen.get(entry.target);
        observer.unobserve(entry.target);
        seen.delete(entry.target);
        run?.();
      }
    },
    // The margin reaches past the edge of the box the block scrolls in (the chat's scroller):
    // a margin on the window alone stops at the box's clip, so a block colours only once seen.
    { root, rootMargin: '200px 0px' },
  );
  if (root) boxObservers.set(root, observer);
  else pageObserver = observer;
  return observer;
}

/** Calls `then` once the element comes within 200 px of its scrolling box's edge; returns how to stop. */
export function whenSeen(element: Element, then: () => void): () => void {
  const observer = observerFor(element.parentElement?.closest('[data-code-root]') ?? null);
  seen.set(element, then);
  observer.observe(element);
  return () => {
    seen.delete(element);
    observer.unobserve(element);
  };
}
