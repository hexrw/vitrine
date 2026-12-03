// Just enough of a shell parser to see which commands a Bash call runs: words
// with quotes and escapes, the operators that separate commands, redirection
// targets, and here-documents left out. It never runs anything and does not
// expand variables; what it cannot read it leaves as a plain word.

/** One simple command: its words, and the files its output is redirected to. */
export interface Simple {
  argv: string[];
  writes: string[];
}

type Token = { word: string } | { op: string };

/** Removes here-document bodies, which are data, not commands. */
export function stripHeredocs(text: string): string {
  const out: string[] = [];
  const pending: { tag: string; dash: boolean }[] = [];
  for (const line of text.split('\n')) {
    const open = pending[0];
    if (open) {
      const probe = open.dash ? line.replace(/^\t+/, '') : line;
      if (probe.trim() === open.tag) pending.shift();
      continue;
    }
    out.push(line);
    for (const m of line.matchAll(/<<(-?)\s*(['"]?)([A-Za-z_][\w-]*)\2/g)) {
      pending.push({ tag: m[3] ?? '', dash: m[1] === '-' });
    }
  }
  return out.join('\n');
}

/** The end of a $( ... ) or ` ... ` starting at `i` (the index after the opener). */
function closing(text: string, i: number, close: string): number {
  let depth = 1;
  for (let k = i; k < text.length; k++) {
    const c = text[k];
    if (c === '\\') {
      k++;
      continue;
    }
    if (close === ')' && c === '(') depth++;
    if (c === close && --depth === 0) return k;
  }
  return text.length - 1;
}

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let word = '';
  let has = false;
  const push = () => {
    if (has) tokens.push({ word });
    word = '';
    has = false;
  };
  let i = 0;
  while (i < text.length) {
    const c = text[i] ?? '';
    const next = text[i + 1] ?? '';
    if (c === '\\') {
      if (next !== '\n') {
        word += next;
        has = true;
      }
      i += 2;
      continue;
    }
    if (c === "'") {
      const end = text.indexOf("'", i + 1);
      const stop = end < 0 ? text.length : end;
      word += text.slice(i + 1, stop);
      has = true;
      i = stop + 1;
      continue;
    }
    if (c === '"') {
      i++;
      while (i < text.length && text[i] !== '"') {
        const d = text[i] ?? '';
        if (d === '\\' && '"\\$`\n'.includes(text[i + 1] ?? 'x')) {
          word += text[i + 1];
          i += 2;
        } else if (d === '$' && text[i + 1] === '(') {
          const end = closing(text, i + 2, ')');
          word += text.slice(i, end + 1);
          i = end + 1;
        } else {
          word += d;
          i++;
        }
      }
      i++;
      has = true;
      continue;
    }
    if (c === '$' && next === '(') {
      const end = closing(text, i + 2, ')');
      word += text.slice(i, end + 1);
      has = true;
      i = end + 1;
      continue;
    }
    if (c === '`') {
      const end = closing(text, i + 1, '`');
      word += text.slice(i, end + 1);
      has = true;
      i = end + 1;
      continue;
    }
    if (c === '#' && !has) {
      const nl = text.indexOf('\n', i);
      i = nl < 0 ? text.length : nl;
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\r') {
      push();
      i++;
      continue;
    }
    if (c === '\n' || c === ';' || c === '(' || c === ')') {
      push();
      tokens.push({ op: ';' });
      i++;
      continue;
    }
    if (c === '&' && next === '>') {
      push();
      i += text[i + 2] === '>' ? 3 : 2;
      tokens.push({ op: '>' });
      continue;
    }
    if (c === '&' || c === '|') {
      push();
      if (next === c || (c === '|' && next === '&')) i += 2;
      else i++;
      tokens.push({ op: ';' });
      continue;
    }
    if (c === '>' || c === '<') {
      // A number written against the operator is the file descriptor: 2>err.log.
      if (has && /^\d+$/.test(word)) {
        word = '';
        has = false;
      } else push();
      let op = c;
      i++;
      while (text[i] === c && op.length < 3) {
        op += c;
        i++;
      }
      if (text[i] === '&') {
        op += '&';
        i++;
      } else if (c === '>' && text[i] === '|') i++;
      tokens.push({ op });
      continue;
    }
    word += c;
    has = true;
    i++;
  }
  push();
  return tokens;
}

const KEYWORDS = new Set([
  'if',
  'then',
  'else',
  'elif',
  'fi',
  'do',
  'done',
  'while',
  'until',
  'esac',
  '!',
  '{',
  '}',
]);

/** The simple commands of a command line, in order. */
export function parseShell(command: string): Simple[] {
  const tokens = tokenize(stripHeredocs(command));
  const out: Simple[] = [];
  let current: Simple = { argv: [], writes: [] };
  const flush = () => {
    while (current.argv.length > 0 && KEYWORDS.has(current.argv[0] ?? '')) current.argv.shift();
    if (current.argv[0] === 'for' || current.argv[0] === 'case') current.argv = [];
    if (current.argv.length > 0 || current.writes.length > 0) out.push(current);
    current = { argv: [], writes: [] };
  };
  for (let k = 0; k < tokens.length; k++) {
    const token = tokens[k];
    if (!token) continue;
    if ('word' in token) {
      current.argv.push(token.word);
      continue;
    }
    const after = tokens[k + 1];
    const target = after && 'word' in after ? after.word : null;
    const { op } = token;
    if (op === '>' || op === '>>' || op === '>&' || op === '>>&') {
      if (target !== null) {
        // >&2 and >&- duplicate a descriptor; they write no file.
        if (!(op.endsWith('&') && /^(\d+|-)$/.test(target))) current.writes.push(target);
        k++;
      }
      continue;
    }
    if (op.startsWith('<')) {
      if (target !== null) k++;
      continue;
    }
    flush();
  }
  flush();
  return out;
}

const WRAPPERS_WITH_VALUE: Record<string, readonly string[]> = {
  sudo: ['-u', '-g', '-C', '-p', '-r', '-t', '-U', '-D', '-h'],
  doas: ['-u', '-C'],
  env: ['-u', '-C', '-S'],
  nice: ['-n'],
  ionice: ['-c', '-n', '-p'],
  stdbuf: ['-i', '-o', '-e'],
  timeout: ['-s', '-k', '--signal', '--kill-after'],
  gtimeout: ['-s', '-k', '--signal', '--kill-after'],
  nohup: [],
  time: [],
  command: [],
  exec: [],
  caffeinate: ['-t', '-w'],
  unbuffer: [],
};

export const baseName = (word: string) => word.slice(word.lastIndexOf('/') + 1);

/**
 * The command a simple command really runs: without leading VAR=value
 * assignments and wrappers such as sudo, env, nohup and timeout. `sudo` says
 * whether it runs as root.
 */
export function unwrap(argv: string[]): { argv: string[]; sudo: boolean } {
  let i = 0;
  let sudo = false;
  for (;;) {
    while (i < argv.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(argv[i] ?? '')) i++;
    const word = argv[i];
    if (word === undefined) break;
    const name = baseName(word);
    const valued = WRAPPERS_WITH_VALUE[name];
    if (!valued) break;
    if (name === 'sudo' || name === 'doas') sudo = true;
    i++;
    while ((argv[i] ?? '').startsWith('-')) {
      const option = argv[i] ?? '';
      i++;
      if (option === '--') break;
      if (valued.includes(option)) i++;
    }
    // timeout DURATION command
    if ((name === 'timeout' || name === 'gtimeout') && /^\d/.test(argv[i] ?? '')) i++;
  }
  return { argv: argv.slice(i), sudo };
}

/** The value of an option: `-h db`, `-hdb`, `--host db` or `--host=db`. */
export function optionValue(argv: string[], ...names: string[]): string | null {
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i] ?? '';
    for (const name of names) {
      if (a === name) return argv[i + 1] ?? null;
      if (name.startsWith('--') && a.startsWith(`${name}=`)) return a.slice(name.length + 1);
      if (!name.startsWith('--') && name.length === 2 && a.startsWith(name) && a.length > 2) {
        return a.slice(2);
      }
    }
  }
  return null;
}

/**
 * Words that are not options, skipping the values of the options listed (and
 * `--opt=value` forms). Everything after `--` is positional.
 */
export function positionals(args: string[], withValue: ReadonlySet<string> = new Set()): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    if (a === '--') {
      out.push(...args.slice(i + 1));
      break;
    }
    if (a.startsWith('-') && a.length > 1) {
      if (withValue.has(a)) i++;
      continue;
    }
    out.push(a);
  }
  return out;
}
