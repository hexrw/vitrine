// Words with Markdown's inline code in them (`like this`), as the server writes a refusal's
// "what to do": split into plain parts and code parts, so a page draws the code as code instead of
// showing the backticks. Only a pair of backticks makes code; a lone one stays as typed.

export interface TextPart {
  text: string;
  code: boolean;
}

/** The plain and code parts of `words`, in order; empty parts are left out. */
export function codeParts(words: string): TextPart[] {
  const parts: TextPart[] = [];
  const add = (text: string, code: boolean) => {
    if (!text) return;
    const last = parts.at(-1);
    if (last && last.code === code && !code) last.text += text;
    else parts.push({ text, code });
  };
  let at = 0;
  while (at < words.length) {
    const open = words.indexOf('`', at);
    const close = open < 0 ? -1 : words.indexOf('`', open + 1);
    if (open < 0 || close < 0) {
      add(words.slice(at), false);
      break;
    }
    add(words.slice(at, open), false);
    const inside = words.slice(open + 1, close);
    // Two backticks with nothing between are no code: kept as typed.
    if (inside.trim()) add(inside, true);
    else add(words.slice(open, close + 1), false);
    at = close + 1;
  }
  return parts;
}
