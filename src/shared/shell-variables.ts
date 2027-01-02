// The variables a shell line sets and uses, as far as the hook before a shell command can know them,
// for the heavy slot (src/core/slot-config.ts) and the never-run list (never-run.ts):
// `T=tests/a.test.ts; bun test $T`, and a loop's, which takes each of its words in turn
// (`for f in a b; do bun test tests/$f.test.ts; done`). Nothing is asked of a shell.
import { dropLeading, type Room, take } from './shell-line.ts';

export type Vars = Map<string, readonly string[]>;

/** `$X`, `${X}`, `${X[@]}`, `${X:-else}`, `${X:?why}`, `${X%/}`. */
const USE = /\$(?:\{(\w+)(?:\[[@*\d]+\])?(?::?([-=?+])([^{}]*)|(%%?\/))?\}|(\w+))/g;
const namesIn = (word: string): string[] =>
  [...word.matchAll(USE)].flatMap(([, braced, , other = '', , bare]) => [
    braced ?? bare ?? '',
    ...namesIn(other),
  ]);
/** A word that is one variable and nothing else: unquoted, the shell splits its value into words. */
const ALONE = /^\$(?:\{\w+(?:\[[@*]\])?\}|\w+)$/;
/** One that is a list's words, each apart in quotes too. */
const LIST = /^\$\{\w+\[@\]\}$/;

/**
 * How many readings one command gets. A loop over more is read as one command with every value in
 * it: `bun test tests/$f.test.ts` names all the files then.
 */
const MAX_VARIANTS = 32;

/** Words that set variables for what follows them: `export S=/opt/x`, a bare `S=/opt/x`. */
const DECLARE = new Set(['export', 'local', 'declare', 'typeset', 'readonly']);

function put(word: string, values: ReadonlyMap<string, string>, room: Room): string {
  take(room, word.length + 1);
  if (!word.includes('$')) return word;
  return word.replace(
    USE,
    (whole, braced?: string, sign?: string, other = '', slash?: string, bare?: string) => {
      const name = braced ?? bare ?? '';
      const known = values.get(name);
      const instead = sign === '-' || sign === '=';
      // `${1:-x}`: an argument, which nobody here knows.
      if (known === undefined && (!instead || /^\d/.test(name))) return whole;
      if (!known && instead) return put(other, values, room);
      take(room, known?.length ?? 0);
      if (slash) return (known ?? '').replace(/\/$/, '');
      return sign === '+' ? put(other, values, room) : (known ?? '');
    },
  );
}

/** One reading of a command: its words, and those with a variable's own words apart. */
export interface Variant {
  whole: string[];
  split: string[];
}

/**
 * A command with the variables known here put in where it uses them: once for each value. `quoted`:
 * which words had quotes (`PlacedCommand`), which the shell does not split; without it each is split.
 */
export function variants(
  words: readonly string[],
  vars: Vars,
  room: Room,
  quoted: readonly boolean[] = [],
): Variant[] {
  let sets: Map<string, string>[] = [new Map()];
  const wide = new Map<string, readonly string[]>();
  for (const word of words) {
    if (!word.includes('$')) continue;
    for (const name of namesIn(word)) {
      const values = vars.get(name);
      if (values === undefined || wide.has(name) || sets[0]?.has(name)) continue;
      const [only] = values;
      if (sets.length * values.length > MAX_VARIANTS) wide.set(name, values);
      else if (values.length === 1 && only !== undefined) {
        for (const known of sets) known.set(name, only);
      } else sets = sets.flatMap((known) => values.map((v) => new Map([...known, [name, v]])));
    }
  }
  if (wide.size > 0) {
    const all: string[] = [];
    const quotes: boolean[] = [];
    for (const [i, word] of words.entries()) {
      const name = namesIn(word).find((one) => wide.has(one));
      for (const value of name === undefined ? [null] : (wide.get(name) ?? [])) {
        const one =
          name === undefined || value === null ? word : put(word, new Map([[name, value]]), room);
        all.push(one);
        quotes.push(quoted[i] ?? false);
      }
    }
    return variants(all, new Map([...vars].filter(([name]) => !wide.has(name))), room, quotes);
  }
  return sets.map((values) => {
    const whole = words.map((word) => put(word, values, room));
    const split = whole.flatMap((text, i) => {
      const word = words[i] ?? '';
      const apart = ALONE.test(word) && (!quoted[i] || LIST.test(word));
      return apart && (text === '' || /\s/.test(text)) ? text.split(/\s+/).filter(Boolean) : [text];
    });
    return { whole, split };
  });
}

const valuesOf = (words: readonly string[], vars: Vars, room: Room): string[] =>
  variants(words, vars, room).map(({ whole }) => whole.join(' '));

/**
 * Whether a command only sets variables, which are then kept: `S=/opt/x`, `export S=/opt/x`, a
 * loop's `for f in a b`. `read f` takes its value from the input: what was known of it is dropped.
 */
export function setsVariables(words: readonly string[], vars: Vars, room: Room): boolean {
  const first = words.findIndex(
    (word) => !/^(?:if|then|else|elif|do|while|until|!|\{)$/.test(word),
  );
  if (first > 0) return setsVariables(words.slice(first), vars, room);
  const own = dropLeading(words);
  if ((own[0] === 'for' || own[0] === 'select') && own[1] !== undefined) {
    if (own[2] !== 'in') vars.delete(own[1]);
    else {
      const all = variants(own.slice(3), vars, room).flatMap(({ split }) => split);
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
    const values = valuesOf([value], vars, room);
    const before = more ? (vars.get(name) ?? []) : [];
    vars.set(name, [...new Set([...before, ...values])]);
  }
  return true;
}

/** `case $1 in`, `case "$cmd" in` after `cmd=$1`: what runs depends on a script's arguments. */
export function isChoice(words: readonly string[], vars: Vars, room: Room): boolean {
  if (words[0] !== 'case') return false;
  return valuesOf([words[1] ?? ''], vars, room).some((text) =>
    /^\$(?:\{[\d@*#]|[\d@*#])/.test(text),
  );
}
