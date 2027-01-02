// Markdown as plain text, for a line that has no room for more: a reply's result, a still on the map.

/** One line of Markdown as plain text: no quote, heading, list or emphasis marks; a link as its text. */
export function plainLine(line: string): string {
  // Code keeps the marks inside it: set aside, and put back once the rest is plain.
  const code: string[] = [];
  return line
    .replace(/^\s*(?:>\s*)*(?:#{1,6}\s+)?(?:(?:[-*+]|\d{1,3}[.)])\s+)?(?:\[[ xX]\]\s+)?/, '')
    .replace(
      /(`+)(.+?)\1(?!`)/g,
      (_m, _ticks, inner: string) => `\uE000${code.push(inner) - 1}\uE001`,
    )
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|~~)(?=\S)(.*?\S)\1/g, '$2')
    .replace(/(^|[^\w])__(?=\S)(.*?\S)__(?!\w)/g, '$1$2')
    .replace(/(^|[^\w*])\*(?=[^\s*])([^*]*?[^\s*])\*(?![\w*])/g, '$1$2')
    .replace(/(^|[^\w])_(?=[^\s_])([^_]*?[^\s_])_(?!\w)/g, '$1$2')
    .replace(/\\([\\`*_{}[\]()#+\-.!|>~])/g, '$1')
    .replace(/\uE000(\d+)\uE001/g, (_m, at: string) => code[Number(at)] ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}
