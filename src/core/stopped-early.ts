// Whether a turn's last message only promises work: "I'll run the tests now." and nothing after it
// (docs/sessions.md, "Stopped before the end"). Plain rules on the words, no model: a wrong word on
// a session that finished costs more trust than a missed one saves, so whenever a sentence could
// mean anything else the answer is no. Text in, yes or no out; what else the turn did (a call after
// the words, work left running) is for src/core/last-turn.ts and src/core/hosted-rows.ts.

/** Verbs of work done now, in the session. Waiting, telling and leaving are not among them. */
const WORK =
  'add|adjust|apply|begin|build|change|check|clean|commit|compare|complete|continue|convert|create|debug|delete|dig|draft|edit|examine|explore|extract|finish|fix|generate|implement|inspect|install|investigate|look (?:at|into|through|for|up|over|closer)|make|measure|merge|migrate|move|open|patch|port|proceed|pull|push|read|rebase|refactor|remove|rename|replace|rerun|re-run|restart|restore|review|revise|rewrite|run|search|set|split|start|switch|tackle|take (?:a|another|one) (?:\\w+ )?look|test|trace|try|tidy|update|verify|wire|write';

/** What may stand between "I'll" and the verb. */
const BETWEEN =
  '(?:(?:now|next|then|also|first|just|quickly|carefully|immediately|go ahead and|move on (?:to|and)|start by|begin by) )*';

/** "I'll now run ...", "Next, I will add ...", "Let me check ...", "I'm going to fix ...". */
const PROMISE = new RegExp(
  `^(?:(?:ok|okay|good|great|right|alright|now|next|then|so|first|and|perfect)[,:]? )*(?:i['’]ll|i will|i['’]m going to|i am going to|let me) ${BETWEEN}(?:${WORK})\\b`,
  'i',
);

/**
 * Words that make a promise something else: a condition, a later time, a word to the reader,
 * something it waits for, or work it says it will not do.
 */
const NOT_NOW =
  /\b(?:if|when|whenever|once|unless|until|till|after|before|while|as soon as|you|your|yours|later|tomorrow|tonight|afterwards?|eventually|someday|future|follow-up|next (?:time|session|week|turn|run)|in (?:a|an|one|two|\d+) (?:sec|second|minute|min|hour|day|bit|moment)s?|at \d|not|never|would|could|might|wait|waiting|notif\w*|background|finish(?:es)|completes|reports? back|wakes?|wake-up|monitor|only|always|from now on|going forward|separate(?:ly)?|make sure|push back|try to be|here(?=\W*$))\b/i;

/** Czech, only with a word for "now" and a verb of work together: "Teď spustím testy." */
const PROMISE_CS =
  /^(?:(?:dobře|výborně|ok)[,.]? )?(?:teď|nyní|dále|jako další|v dalším kroku) (?:(?:ještě|tedy|to|je|ho|ji|si|se) )*(?:spustím|opravím|přidám|zkontroluj[iu]|ověřím|upravím|doplním|napíšu|vytvořím|projdu|otevřu|přečtu|odstraním|přejmenuj[iu]|začnu|dokončím|podívám|pustím)(?![\p{L}])/iu;
const NOT_NOW_CS =
  /(?<![\p{L}])(?:pokud|jestli|jestliže|když|kdyby|až|jakmile|dokud|zda|později|zítra|vám|vás|váš|ti|tě|tvůj|ne|počkám|po)(?![\p{L}])/iu;

/** A fenced block at the very end: what was shown is the message's end, not a promise. */
const ENDS_IN_CODE = /(?:```|~~~)\s*$/;
/** A list item, a quote, a heading or a table row. */
const NOT_PROSE = /^\s*(?:[-*+•]\s|\d{1,3}[.)]\s|>|#{1,6}\s|\|)/;

/** Where a sentence ends: its mark, a space, and a start that is no lower-case letter. */
const SENTENCE_END = /[.!…](?:["”’)\]*_]*)\s+(?=[^\p{Ll}\s])/gu;

/** A message's last sentence, when it ends in prose; null when it ends in anything else. */
function lastSentence(text: string): string | null {
  const body = text.trimEnd();
  if (body === '' || ENDS_IN_CODE.test(body)) return null;
  const line = body.slice(body.lastIndexOf('\n') + 1);
  if (NOT_PROSE.test(line)) return null;
  const plain = line
    .replace(/`[^`]*`/g, 'code')
    .replace(/(\*\*|__|\*|_)(?=\S)(.*?\S)\1/g, '$2')
    .replace(/\s+/g, ' ')
    .trim();
  let from = 0;
  for (const end of plain.matchAll(SENTENCE_END)) from = end.index + end[0].length;
  return plain.slice(from).trim() || null;
}

/**
 * Whether the message ends in a promise of work and nothing else. No for a message that asks
 * anything, ends in a list, a quote or code, speaks to the reader ("let me know"), or ties the
 * work to something else ("once the build is done").
 */
export function promisesWork(text: string): boolean {
  // A question anywhere outside code may be what it waits for.
  if (
    text
      .replace(/(```|~~~)[\s\S]*?(?:\1|$)/g, '')
      .replace(/`[^`\n]*`/g, '')
      .includes('?')
  )
    return false;
  const last = lastSentence(text);
  if (!last || last.length > 300) return false;
  // "Let me start with the cause: ..." has said what it promised.
  if (/:\s+\S/.test(last)) return false;
  if (PROMISE.test(last)) return !NOT_NOW.test(last);
  return PROMISE_CS.test(last) && !NOT_NOW_CS.test(last);
}
