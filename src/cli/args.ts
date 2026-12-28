// Command specs, parsing on top of node:util parseArgs, and argparse-style help.
import { parseArgs } from 'node:util';

/** A failure to report as `vitrine: <message>` with a non-zero exit code. */
export class CliError extends Error {
  constructor(
    message: string,
    readonly code = 2,
    /** A usage line to print before the message. */
    readonly usage: string | null = null,
  ) {
    super(message);
  }
}

export function die(message: string, code = 2): never {
  throw new CliError(message, code);
}

export interface OptionSpec {
  /** Long name, without the dashes. */
  name: string;
  short?: string;
  type: 'string' | 'boolean' | 'int' | 'float';
  /** Placeholder shown in help; defaults to the name in capitals. */
  metavar?: string;
  help: string;
  default?: string | number;
  required?: boolean;
  choices?: readonly string[];
  /** A string option that may be given more than once; read with Input.strs. */
  multiple?: boolean;
}

export interface ArgumentSpec {
  name: string;
  help: string;
  /** '?' optional, '+' one or more, '*' any number; exactly one when left out. */
  count?: '?' | '+' | '*';
  type?: 'string' | 'int';
}

export type Group = 'publish' | 'records' | 'look' | 'run' | 'slot' | 'sessions';

export interface CommandSpec {
  name: string;
  group: Group;
  summary: string;
  /** Paragraphs shown under the summary in --help. */
  details?: string[];
  examples?: string[];
  /** Takes --session. */
  session?: boolean;
  args?: ArgumentSpec[];
  options?: OptionSpec[];
  run(input: Input): void | Promise<void>;
}

type Value = string | number | boolean | Array<string | number>;

/** Parsed values of one command line, read by name. */
export class Input {
  constructor(
    readonly command: string,
    private readonly values: Record<string, Value | undefined>,
    /** Every string option as given, in order (the parts of one `--option` follow it). */
    private readonly order: readonly { name: string; value: string }[] = [],
  ) {}

  /** The named string options in the order they were given. */
  sequence(names: readonly string[]): { name: string; value: string }[] {
    return this.order.filter((o) => names.includes(o.name));
  }

  str(name: string): string | undefined {
    const value = this.values[name];
    return typeof value === 'string' ? value : undefined;
  }

  num(name: string): number | undefined {
    const value = this.values[name];
    return typeof value === 'number' ? value : undefined;
  }

  flag(name: string): boolean {
    return this.values[name] === true;
  }

  strs(name: string): string[] {
    const value = this.values[name];
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
  }

  nums(name: string): number[] {
    const value = this.values[name];
    return Array.isArray(value) ? value.filter((v): v is number => typeof v === 'number') : [];
  }
}

const SESSION: OptionSpec = {
  name: 'session',
  type: 'string',
  metavar: 'ID',
  help:
    'session id (default: $VITRINE_SESSION, then $CLAUDE_CODE_SESSION_ID); inside a Claude Code ' +
    'session another one’s only for a command that reads',
};
const HELP: OptionSpec = {
  name: 'help',
  short: 'h',
  type: 'boolean',
  help: 'show this help and exit',
};

function allOptions(spec: CommandSpec): OptionSpec[] {
  return [...(spec.options ?? []), ...(spec.session ? [SESSION] : []), HELP];
}

const metavar = (o: OptionSpec) => o.metavar ?? o.name.toUpperCase().replace(/-/g, '_');

function convert(spec: CommandSpec, label: string, type: OptionSpec['type'], text: string): number {
  const value = Number(text);
  const ok =
    text.trim() !== '' &&
    Number.isFinite(value) &&
    (type === 'float' || /^\s*[-+]?\d+\s*$/.test(text));
  if (!ok) {
    const kind = type === 'float' ? 'number' : 'whole number';
    throw new CliError(`${spec.name}: ${label} expects a ${kind}, got '${text}'`, 2, usage(spec));
  }
  return value;
}

/** Parses a command's arguments; 'help' when -h or --help was given. */
export function parse(spec: CommandSpec, argv: string[]): Input | 'help' {
  const options = allOptions(spec);
  const config: Record<string, { type: 'string' | 'boolean'; short?: string; multiple?: boolean }> =
    {};
  for (const o of options) {
    config[o.name] = {
      type: o.type === 'boolean' ? 'boolean' : 'string',
      ...(o.short ? { short: o.short } : {}),
      ...(o.multiple ? { multiple: true } : {}),
    };
  }
  const fail = (message: string): never => {
    throw new CliError(`${spec.name}: ${message}`, 2, usage(spec));
  };
  const read = () => {
    try {
      return parseArgs({
        args: argv,
        options: config,
        allowPositionals: true,
        strict: true,
        tokens: true,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const first = message.split(/\.\s/)[0] ?? message;
      return fail(first.charAt(0).toLowerCase() + first.slice(1));
    }
  };
  const parsed = read();
  if (parsed.values.help === true) return 'help';

  const values: Record<string, Value | undefined> = {};
  for (const o of options) {
    if (o.name === 'help') continue;
    const raw = parsed.values[o.name];
    const label = `--${o.name}`;
    if (o.type === 'boolean') {
      values[o.name] = raw === true;
      continue;
    }
    if (Array.isArray(raw)) {
      const texts = raw.filter((v): v is string => typeof v === 'string');
      for (const text of texts) {
        if (o.choices && !o.choices.includes(text)) {
          fail(`${label} must be one of ${o.choices.join(', ')}, got '${text}'`);
        }
      }
      values[o.name] = texts;
      continue;
    }
    if (typeof raw !== 'string') {
      if (o.required) fail(`${label} is required`);
      values[o.name] = o.default;
      continue;
    }
    if (o.choices && !o.choices.includes(raw)) {
      fail(`${label} must be one of ${o.choices.join(', ')}, got '${raw}'`);
    }
    values[o.name] = o.type === 'string' ? raw : convert(spec, label, o.type, raw);
  }

  const rest = [...parsed.positionals];
  for (const a of spec.args ?? []) {
    const take = (text: string) => (a.type === 'int' ? convert(spec, a.name, 'int', text) : text);
    if (a.count === '+' || a.count === '*') {
      if (a.count === '+' && rest.length === 0) fail(`missing ${a.name}`);
      values[a.name] = rest.splice(0).map(take);
    } else if (rest.length > 0) {
      values[a.name] = take(rest.shift()!);
    } else if (a.count !== '?') {
      fail(`missing ${a.name}`);
    }
  }
  if (rest.length > 0) fail(`unexpected argument${rest.length > 1 ? 's' : ''}: ${rest.join(' ')}`);
  const order = (parsed.tokens ?? []).flatMap((token) =>
    token.kind === 'option' && typeof token.value === 'string'
      ? [{ name: token.name, value: token.value }]
      : [],
  );
  return new Input(spec.name, values, order);
}

// ---------------------------------------------------------------------- help

const WIDTH = 88;

function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line && line.length + 1 + word.length > width) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(line);
  return lines.length > 0 ? lines : [''];
}

/** Lays tokens out after a prefix, wrapping under the first token. */
function flow(prefix: string, tokens: string[]): string {
  const indent = ' '.repeat(Math.min(prefix.length + 1, 32));
  const lines: string[] = [];
  let line = prefix.trimEnd();
  for (const token of tokens) {
    if (line.length + 1 + token.length > WIDTH && line.trim() !== prefix.trim()) {
      lines.push(line);
      line = indent + token;
    } else {
      line = `${line} ${token}`;
    }
  }
  lines.push(line);
  return lines.join('\n');
}

export function usage(spec: CommandSpec): string {
  const tokens: string[] = [];
  for (const o of [HELP, ...(spec.session ? [SESSION] : []), ...(spec.options ?? [])]) {
    const flag = o.short ? `-${o.short}` : `--${o.name}`;
    const shown = o.type === 'boolean' ? flag : `${flag} ${metavar(o)}`;
    tokens.push(o.required ? shown : `[${shown}]`);
  }
  for (const a of spec.args ?? []) {
    if (a.count === '?') tokens.push(`[${a.name}]`);
    else if (a.count === '+') tokens.push(`${a.name} [${a.name} ...]`);
    else if (a.count === '*') tokens.push(`[${a.name} ...]`);
    else tokens.push(a.name);
  }
  return flow(`usage: vitrine ${spec.name}`, tokens);
}

/** Where the help column of a table starts. */
const columnFor = (rows: [string, string][]) =>
  Math.min(Math.max(...rows.map(([left]) => left.length)) + 4, 30);

/** Two columns: names on the left, wrapped help text on the right. */
function table(rows: [string, string][], column = columnFor(rows)): string[] {
  const out: string[] = [];
  for (const [left, help] of rows) {
    const text = wrap(help, WIDTH - column);
    const head = `  ${left}`;
    if (head.length + 2 > column) {
      out.push(head);
      for (const line of text) out.push(' '.repeat(column) + line);
    } else {
      out.push(head.padEnd(column) + text[0]);
      for (const line of text.slice(1)) out.push(' '.repeat(column) + line);
    }
  }
  return out;
}

export function commandHelp(spec: CommandSpec): string {
  const parts = [usage(spec), '', ...wrap(spec.summary, WIDTH)];
  for (const paragraph of spec.details ?? []) parts.push('', ...wrap(paragraph, WIDTH));
  const args = (spec.args ?? []).map((a): [string, string] => [a.name, a.help]);
  const options = allOptions(spec).map((o): [string, string] => {
    const names = o.short ? `-${o.short}, --${o.name}` : `--${o.name}`;
    const left = o.type === 'boolean' ? names : `${names} ${metavar(o)}`;
    let help = o.help;
    if (o.multiple) help += ' (repeatable)';
    if (o.choices) help += ` (one of: ${o.choices.join(', ')})`;
    if (o.required) help += ' (required)';
    return [left, help];
  });
  const column = columnFor([...args, ...options]);
  if (args.length > 0) parts.push('', 'arguments:', ...table(args, column));
  parts.push('', 'options:', ...table(options, column));
  if (spec.examples?.length) {
    parts.push('', 'examples:', ...spec.examples.map((e) => `  ${e}`));
  }
  return parts.join('\n');
}

/**
 * The help of a command with verbs (`vitrine mail --help`): its usage, what it is, each verb on one
 * line with its summary, examples, and where each verb's own help is.
 */
export function groupHelp(
  name: string,
  about: string,
  commands: readonly CommandSpec[],
  examples: readonly string[],
): string {
  const rows = commands.map((c): [string, string] => [c.name.slice(name.length + 1), c.summary]);
  return [
    `usage: vitrine ${name} <command> [options]`,
    '',
    ...wrap(about, WIDTH),
    '',
    'commands:',
    ...table(rows),
    '',
    'examples:',
    ...examples.map((e) => `  ${e}`),
    '',
    ...wrap(
      `Run \`vitrine ${name} <command> --help\` for a command's arguments, options and examples.`,
      WIDTH,
    ),
  ].join('\n');
}

/**
 * What a person runs first, in this order, above everything: the groups under it are mostly what
 * sessions run. Each command is listed once, so these are left out of their own groups.
 */
const START_HERE = ['open', 'doctor', 'import-history', 'setup-browser', 'serve'];

const GROUPS: [Group, string][] = [
  ['publish', "for sessions: publish to this session's page:"],
  [
    'records',
    "for sessions: keep this session's card (goal, checks, decisions, changes, questions):",
  ],
  ['look', 'look and tidy up:'],
  ['run', 'run and maintain Vitrine:'],
  [
    'slot',
    'share the heavy slot: a limited number of heavy processes at a time across sessions (vitrine slot <command>):',
  ],
  ['sessions', 'run Claude Code sessions in terminals Vitrine keeps (vitrine session <command>):'],
];

export function mainHelp(commands: CommandSpec[]): string {
  const parts = [
    'usage: vitrine <command> [options]',
    '',
    ...wrap(
      'Vitrine: a page on this computer that runs your Claude Code sessions and shows what each ' +
        'one did (videos, screenshots, diagrams, files). `vitrine open` opens it; ' +
        '`vitrine guide <words>` finds how to do something.',
      WIDTH,
    ),
  ];
  const row = (c: CommandSpec): [string, string] => [c.name, c.summary];
  const column = columnFor(commands.map(row));
  const first = START_HERE.flatMap((name) => commands.filter((c) => c.name === name));
  parts.push('', 'start here (for you, in a terminal):', ...table(first.map(row), column));
  for (const [group, title] of GROUPS) {
    const rest = commands.filter((c) => c.group === group && !first.includes(c));
    parts.push('', title, ...table(rest.map(row), column));
  }
  parts.push(
    '',
    ...wrap(
      'Every publishing command prints one `added #N kind "title" (detail)` line per item, ' +
        "then the `view:` URL of the session's page; --for REF also makes what it publishes " +
        'evidence of a record. Record commands print the short name (g1, c2, v1) later ' +
        'commands take. Before reporting, `vitrine ls` names what the page and the card still ' +
        'lack. The session id comes from --session, $VITRINE_SESSION or $CLAUDE_CODE_SESSION_ID.',
      WIDTH,
    ),
    '',
    ...wrap(
      "Run `vitrine <command> --help` for a command's arguments, options and examples, and " +
        '`vitrine --version` for the commit and the Bun this vitrine was built with.',
      WIDTH,
    ),
  );
  return parts.join('\n');
}
