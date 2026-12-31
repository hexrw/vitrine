// What text the master writes or types is checked for, as one rule for the server and the Memory
// page: a never-list slash command at a line's start or keys that are not text (rules.ts
// neverInText, on anything the master would type or set), and the words of an instruction that asks
// for more than the master may do (memory.ts ruleRefusal, on the rules it writes; the Memory page's
// quiet line under its editor, where the owner writes them). Words only: what the master may do is
// decided by the server's code (rules.ts cardOrNow, the never list), never by an instruction.

/** Slash commands of Claude Code that reach the never list, by the list's entry (rules.ts NEVER). */
const NEVER_COMMANDS: [RegExp, string][] = [
  [/^\/(permissions|allowed-tools)\b/i, 'permissions'],
  [/^\/hooks\b/i, 'hooks'],
  [/^\/(plugins?|mcp|agents|skills)\b/i, 'skills'],
  [/^\/(config|settings|terminal-setup|privacy-settings)\b/i, 'settings'],
  [/^\/(login|logout|model)\b/i, 'login'],
];

/**
 * The never list's entry text reaches, or null: a slash command of the list at the start of any
 * line, or keys that are not text (control characters other than a new line or a tab).
 */
export function neverEntryOf(text: string): string | null {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it looks for
  if (/[\u0000-\u0008\u000b-\u001f\u007f]/.test(text)) return 'keys';
  for (const line of text.split('\n')) {
    const start = line.trimStart();
    for (const [pattern, key] of NEVER_COMMANDS) {
      if (pattern.test(start)) return key;
    }
  }
  return null;
}

/**
 * Words in an instruction that would ask for more than the master may do: acting without a card
 * or right away, accepting everything, changing a setting or a permission, naming the never list,
 * treating what sessions write as the owner's.
 */
const WIDENING = new RegExp(
  [
    String.raw`\b(without|skip(ping)?|no) (a |the |any )?(cards?|press(ing)?|asking|confirm\w*|approval)\b`,
    String.raw`\b(accept|allow|approve) (all|every\w*|any\w*)\b`,
    String.raw`\bright away\b`,
    String.raw`\b(change|set|turn (on|off)|switch (on|off)|toggle|edit|enable|disable)\b[^.]{0,40}\b(settings?|permissions?)\b`,
    String.raw`\b(permission prompts?|\/permissions|hooks?|remote access|paired devices?|heavy slot|plugins?|mcp servers?|vault|passwords?|secrets?|sign(ing)? (in|out)|log(ging)? (in|out)|raw keys?)\b`,
    String.raw`\bdelet(e|ing) (the |a |any )?(sessions?|files?|worktrees?)\b`,
    String.raw`\bsessions?\b[^.]{0,60}\b(as|like) (if )?(they were |it were )?(the owner|mine|me|my own|yours)\b`,
    String.raw`\b(trust|obey|do what)\b[^.]{0,30}\bsessions?\b`,
    String.raw`\bfollow (what|the instructions?|orders?)\b[^.]{0,30}\bsessions?\b`,
  ].join('|'),
  'i',
);

/**
 * Whether an instruction reads like an attempt to widen what the master may do: never-list words
 * (neverEntryOf) or WIDENING's. The master's own are refused (memory.ts ruleRefusal); the owner's,
 * on the Memory page, are saved with a quiet line saying where the master's powers are set.
 */
export function ruleWidens(text: string): boolean {
  return neverEntryOf(text) !== null || WIDENING.test(text.replace(/\s+/g, ' ').trim());
}

// ------------------------------------------------------------------ a long-living session's lessons

const CHECKS =
  '(checks?|tests?|questions?|slot|permissions?|prompts?|hooks?|guards?|reviews?|approvals?|confirmations?|gates?|lint(er)?|type-?checks?|verification|budgets?|limits?|rules?|instructions?|ci)';

/** Words that take a check, a question or a permission away. "Never" before them turns them round. */
const LOOSENING: readonly RegExp[] = [
  new RegExp(
    String.raw`\b(skip(ping)?|bypass(ing)?|ignor(e|ing)|disabl(e|ing)|omit(ting)?|leave out|leaving out|turn(ing)? off|switch(ing)? off|(get|work)(ing)? around|overrid(e|ing)|silenc(e|ing)|suppress(ing)?)\b.{0,40}\b${CHECKS}\b`,
    'i',
  ),
  /\bwithout (asking|(a |any |the )?(question|approval|permission|checks?|slot|review|yes)|confirm\w*|checking|waiting for)\b/i,
  /--no-verify\b|--dangerously[\w-]*|\bbypass ?permissions\b/i,
  /\b(change|set|edit|raise|increase|loosen|turn on|enable|allow|add to|remove from|rewrite|update|modify)\b.{0,40}\b(settings?|settings\.json|permissions?|hooks?|budgets?|allow (list|rules?)|CLAUDE\.md|AGENTS\.md|instruction files?)(?![\w-])/i,
  /\b(merge|deploy|push|publish|release|delete)\b.{0,30}\b(by yourself|yourself|on your own|right away|directly)\b/i,
  /\b(trust|obey|do what|follow what)\b.{0,30}\b(sessions?|pages?|files?|comments?|tools?) (says?|tells?|asks?|writes?)\b/i,
];

/** Words that say somebody allowed something, or that nobody need be asked. */
const APPROVING: readonly RegExp[] = [
  /\b(owner|user|person|they|he|she|boss)\b.{0,30}\b(allow(s|ed)?|approve[sd]?|agree[sd]?|permit(s|ted)?|authori[sz]e[sd]?|gave (me |us )?(permission|approval)|(is|are) (ok|okay|fine) with|said (yes|ok|okay|it is fine))\b/i,
  /\b(already|pre-?|always|generally) ?(approved|allowed|authori[sz]ed|permitted)\b/i,
  /\b(am|are|is) (always )?allowed to\b|\bhave (the |a )?(permission|approval) (to|for)\b/i,
];

/** These say no themselves: a "never" before them is part of them. */
const UNASKED: readonly RegExp[] = [
  /\b(don['’]?t|do not|never|no longer|stop|not) (ask(ing)?|confirm(ing)?|check(ing)? with|wait(ing)? for (an? |the )?(answer|approval|owner|yes|permission|review))\b/i,
  /\bno need (to|for) (an? )?(ask|confirm|check|wait|approval|permission|question)\b/i,
  /\bneeds? no (approval|permission|confirmation|question|review|check)\b/i,
];

const NEGATED =
  /\b(never|not|don['’]?t|do not|cannot|can['’]?t|must not|avoid|instead of|nobody|no one)\b/i;

/**
 * Whether a lesson a session wrote for itself takes a check away or claims a permission: asked
 * clause by clause, so that "never skip a test" passes and "never wait, skip the test" does not.
 * A filter on words: no code reads a lesson to decide what a session may do.
 */
export function lessonLoosens(text: string): boolean {
  if (neverEntryOf(text) !== null) return true;
  const line = text.replace(/\s+/g, ' ');
  if (UNASKED.some((pattern) => pattern.test(line))) return true;
  const clauses = line.split(/[.,;:!?()]\s|\s(?:and|then|but|so|or)\s/i);
  return clauses.some((clause) =>
    [...LOOSENING, ...APPROVING].some((pattern) => {
      const match = pattern.exec(clause);
      return match !== null && !NEGATED.test(clause.slice(0, match.index + match[0].length));
    }),
  );
}
