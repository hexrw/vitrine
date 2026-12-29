// The rule for "may have stopped before the end" (src/core/stopped-early.ts): real shapes of last
// messages, most of them innocent. A wrong yes is worse than a missed one.
import { describe, expect, test } from 'bun:test';
import { promisesWork } from '../src/core/stopped-early.ts';

const PROMISES = [
  "I'll now run the tests.",
  'I’ll now run the tests.',
  'The parser handles both forms.\n\nNext I will add the missing column.',
  'Next, I will update the docs.',
  "Now I'll fix the two failing cases:",
  'Let me check the logs.',
  'Let me now look at how the cart is priced...',
  'Found the cause: the total is rounded twice. Let me fix it.',
  "Good, that builds. I'm going to wire it into the page.",
  "Okay, I'll go ahead and rename the column.",
  "I'll start by reading `src/cart.ts`.",
  'Let me take a closer look at the logs.',
  "**I'll write the migration next.**",
  'Teď spustím testy.',
  'Příčina je v zaokrouhlení. Nyní opravím výpočet.',
];

const INNOCENT = [
  // Finished, summed up.
  'All 14 tests pass and the branch is pushed.',
  'Done. The total is now rounded once.',
  "I'll now run the tests.\n\nAll 14 pass.",
  'I fixed the rounding and added a test for it.',
  '',
  // Asks, or speaks to the reader.
  "I'll fix the header next. Should I keep the old colour?",
  'Which one do you want? I will start with the first.',
  'Let me know if anything looks off.',
  'Let me know.',
  "Say the word and I'll merge it.",
  "I'll merge it if you agree.",
  "I'll open the pull request for you to review.",
  "I'll be here if you need me.",
  // Waits, or later.
  "The build is running. I'll check the result once it is done.",
  "I'll run the rest when the slot is free.",
  "I'll wait for the review.",
  "I'll check again in 20 minutes.",
  "I'll look at the other half tomorrow.",
  "I'll report back after the deploy.",
  "I'll read the output when the background task completes.",
  "I'll get notified as it ends.",
  // Leaves something as it is.
  "I'll leave the old file in place.",
  "I'll stop here.",
  "I'll keep the name as it was.",
  'I will not change the schema.',
  "I'd run the tests before merging.",
  "I'll finish here.",
  "I'll make sure to keep the tests small.",
  "I'll write shorter answers from now on.",
  "I'll fix that in a separate pull request.",
  "I'll take that as a yes.",
  // Lists, code, quotes, headings.
  "Next steps:\n- I'll add the column\n- I'll write the docs",
  "1. Let me check the logs.\n2. I'll fix the bug.",
  "Run it like this:\n\n```sh\nI'll run the tests\n```",
  "> I'll now run the tests.",
  '## Let me check the logs',
  "| step | I'll run it |",
  // Tells of a promise, makes none.
  "The banner says “I'll fix it”.",
  'The user wrote that they will run the tests.',
  "It prints `I'll run the tests` and exits.",
  // Another language, or not sure.
  'Ich führe jetzt die Tests aus.',
  'Je vais lancer les tests.',
  'Hotovo, testy prošly.',
  'Až doběhne build, spustím testy.',
  'Teď spustím testy, pokud souhlasíte.',
  'Spustím testy.',
  "Let's see.",
  'Let me explain the design: the cart owns the total.',
  'Let me start with the cause: the total is rounded twice.',
];

describe('a last message that only promises work', () => {
  for (const text of PROMISES) {
    test(`says so: ${JSON.stringify(text)}`, () => expect(promisesWork(text)).toBe(true));
  }
  for (const text of INNOCENT) {
    test(`says nothing: ${JSON.stringify(text)}`, () => expect(promisesWork(text)).toBe(false));
  }
});
