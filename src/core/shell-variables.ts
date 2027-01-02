// The variables a shell line sets and uses, as far as the heavy slot's hook can know them
// (slot-config.ts): `T=tests/a.test.ts; bun test $T`, and a loop's, which takes each of its words in
// turn (`for f in a b; do bun test tests/$f.test.ts; done`). Nothing is asked of a shell.
import { dropLeading } from '../shared/shell-line.ts';

type Vars = Map<string, readonly string[]>;

/** `$X`, `${X}`, `${X[@]}`, `${X:-else}`. */
const USE = /\$(?:\{(\w+)(?:\[[@*\d]+\])?(?::?-([^}]*))?\}|(\w+))/g;
/** A word that is one variable and nothing else: unquoted, the shell splits its value into words. */
const ALONE = /^\$(?:\{\w+(?:\[[@*]\])?\}|\w+)$/;

/**
 * How many readings one command gets. A loop over more is read as one command with every value in
 * it: `bun test tests/$f.test.ts` names all the files then.
 */
const MAX_VARIANTS = 32;

/** Words that set variables for what follows them: `export S=/opt/x`, a bare `S=/opt/x`. */
const DECLARE = new Set(['export', 'local', 'declare', 'typeset', 'readonly']);

const put = (word: string, values: ReadonlyMap<string, string>): string =>
  word.includes('$')
    ? word.replace(USE, (whole, braced?: string, other?: string, bare?: string) => {
        const name = braced ?? bare ?? '';
        // `${1:-x}`: an argument, which nobody here knows.
        return values.get(name) ?? (/^\d/.test(name) ? null : other) ?? whole;
      })
    : word;

/** One reading of a command: its words, and those with a variable's own words apart. */
export interface Variant {
  whole: string[];
  split: string[];
}

/** A command with the variables known here put in where it uses them: once for each value. */
export function variants(words: readonly string[], vars: Vars): Variant[] {
  let sets: Map<string, string>[] = [new Map()];
  const wide = new Map<string, readonly string[]>();
  for (const word of words) {
    if (!word.includes('$')) continue;
    for (const [, braced, , bare] of word.matchAll(USE)) {
      const name = braced ?? bare ?? '';
      const values = vars.get(name);
      if (values === undefined || wide.has(name) || sets[0]?.has(name)) continue;
      if (sets.length * values.length > MAX_VARIANTS) wide.set(name, values);
      else sets = sets.flatMap((known) => values.map((v) => new Map([...known, [name, v]])));
    }
  }
  if (wide.size > 0) {
    const all = words.flatMap((word) => {
      const used = [...word.matchAll(USE)].map(([, braced, , bare]) => braced ?? bare ?? '');
      const name = used.find((one) => wide.has(one));
      return name === undefined
        ? [word]
        : (wide.get(name) ?? []).map((value) => put(word, new Map([[name, value]])));
    });
    return variants(all, new Map([...vars].filter(([name]) => !wide.has(name))));
  }
  return sets.map((values) => ({
    whole: words.map((word) => put(word, values)),
    split: words.flatMap((word) => {
      const text = put(word, values);
      return ALONE.test(word) && /\s/.test(text) ? text.split(/\s+/).filter(Boolean) : [text];
    }),
  }));
}

const valuesOf = (words: readonly string[], vars: Vars): string[] =>
  variants(words, vars).map(({ whole }) => whole.join(' '));

/**
 * Whether a command only sets variables, which are then kept: `S=/opt/x`, `export S=/opt/x`, a
 * loop's `for f in a b`. `read f` takes its value from the input: what was known of it is dropped.
 */
export function setsVariables(words: readonly string[], vars: Vars): boolean {
  const first = words.findIndex(
    (word) => !/^(?:if|then|else|elif|do|while|until|!|\{)$/.test(word),
  );
  if (first > 0) return setsVariables(words.slice(first), vars);
  const own = dropLeading(words);
  if ((own[0] === 'for' || own[0] === 'select') && own[1] !== undefined) {
    if (own[2] !== 'in') vars.delete(own[1]);
    else {
      const all = variants(own.slice(3), vars).flatMap(({ split }) => split);
      vars.set(own[1], [...new Set(all)]);
    }
    return true;
  }
  if (own[0] === 'read') {
    for (const name of own.slice(1)) vars.delete(name);
    return true;
  }
  const sets = words.filter((w, i) => !(i === 0 && DECLARE.has(w)) && !w.startsWith('-'));
  if (sets.length === 0 || !sets.every((w) => /^\w+\+?=/.test(w))) return false;
  for (const word of sets) {
    const [, name = '', more, value = ''] = /^(\w+)(\+?)=([\s\S]*)$/.exec(word) ?? [];
    const values = valuesOf([value], vars);
    const before = more ? (vars.get(name) ?? []) : [];
    vars.set(name, [...new Set([...before, ...values])]);
  }
  return true;
}

/** `case $1 in`, `case "$cmd" in` after `cmd=$1`: what runs depends on a script's arguments. */
export function isChoice(words: readonly string[], vars: Vars): boolean {
  if (words[0] !== 'case') return false;
  return valuesOf([words[1] ?? ''], vars).some((text) => /^\$(?:\{[\d@*#]|[\d@*#])/.test(text));
}
