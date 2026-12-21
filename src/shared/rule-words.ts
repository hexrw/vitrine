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
