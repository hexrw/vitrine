// Which tool calls count as using a browser, and what each did, in a word.
//
// A call counts when it is
//   - a tool of an MCP server named for a browser: chrome, chromium, devtools, playwright, puppeteer,
//     selenium, webdriver, browserbase, stagehand, browser-use, claude-in-chrome, or "browser" as a
//     word of its name (Claude_Browser). The server is the part between `mcp__` and the last `__`;
//     the tool's own name does not count, so a GitHub or Datadog tool that mentions a browser
//     does not;
//   - a shell command whose program, past wrappers (env assignments, timeout, nice, npx, bunx,
//     pnpm exec, a script given by a path outside the system's bin folders...), is `vitrine shot`
//     or `vitrine record`, Playwright (not `playwright install`), Puppeteer, Chrome or Chromium,
//     chrome-headless-shell, agent-browser, shot-scraper or Lighthouse; or a node, bun, deno, tsx
//     or python run whose script is named for a browser (playwright, puppeteer, chromium,
//     headless, browser, screenshot), is Vitrine's capture/run.mjs, or whose inline code (-e, -c,
//     a heredoc) launches or connects to a browser.
// Commands that only mention one (grep, cat, git commit -m, echo, an install) do not count.

import type { BrowserAction, BrowserStep } from '../shared/types.ts';
import { clip, redact } from './redact.ts';

const BROWSER_SERVER =
  /chrome|chromium|devtools|playwright|puppeteer|selenium|webdriver|browserbase|stagehand|browser[_-]?use|(?:^|[_-])browser(?:[_-]|$)/i;

/** The MCP server and tool of a tool name, or null for a built-in tool. */
export function mcpParts(name: string): { server: string; tool: string } | null {
  const parts = name.split('__');
  if (parts.length < 3 || parts[0] !== 'mcp') return null;
  const tool = parts[parts.length - 1] ?? '';
  const server = parts.slice(1, -1).join('__');
  return server && tool ? { server, tool } : null;
}

export function isBrowserTool(name: string): boolean {
  const mcp = mcpParts(name);
  return mcp !== null && BROWSER_SERVER.test(mcp.server);
}

// ------------------------------------------------------------------ commands

const ENV = /^\w+=(?:"[^"]*"|'[^']*'|\S*)$/;
/** Words that run the next word: skipped with their own flags. */
const WRAPPERS = new Set([
  'env',
  'nice',
  'time',
  'command',
  'exec',
  'sudo',
  'caffeinate',
  'xvfb-run',
  'npx',
  'bunx',
  'pnpx',
  'uvx',
]);
/** Wrappers whose next word is a value, not the program. */
const WITH_VALUE = new Set(['timeout', 'gtimeout']);
const TWO_WORD_RUNNERS: Record<string, Set<string>> = {
  pnpm: new Set(['exec', 'dlx']),
  yarn: new Set(['dlx', 'exec']),
  npm: new Set(['exec']),
  bun: new Set(['x']),
  pipx: new Set(['run']),
  uv: new Set(['run']),
  poetry: new Set(['run']),
};
const SCRIPT_RUNNERS = /^(?:node|bun|deno|tsx|ts-node|python[\d.]*)$/;
const BROWSER_PROGRAM =
  /^(?:playwright|puppeteer|chromium(?:-browser)?|google-chrome(?:-stable|-beta|-canary)?|chrome|google chrome|chromium\.app|chrome-headless-shell|agent-browser|shot-scraper|lighthouse)$/i;
const BROWSER_SCRIPT = /playwright|puppeteer|chromium|headless|browser|screenshot/i;
const INLINE_BROWSER =
  /\b(?:chromium|firefox|webkit|puppeteer)\.(?:launch|connect)\w*\s*\(|connectOverCDP|\b(?:require|import)\s*\(\s*['"](?:playwright|puppeteer|@playwright\/test)[\w/-]*['"]|from\s+['"](?:playwright|puppeteer|@playwright\/test)[\w/-]*['"]|from\s+playwright\.(?:sync|async)_api\s+import/;

/** The words of a simple command, quotes taken off (no expansion). */
function words(segment: string): string[] {
  const out: string[] = [];
  const re = /"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g;
  for (const m of segment.matchAll(re)) out.push(m[1] ?? m[2] ?? m[3] ?? '');
  return out;
}

const base = (word: string) => word.replace(/\/+$/, '').split('/').pop() ?? word;

/** A program given by path (./x, ~/x, /x, scripts/x), not a scoped package (@playwright/test). */
const BY_PATH = /^(?:[.~]{0,2}\/|[\w.-]+\/)/;
/** The system's own programs (grep, cat...): never a wrapper, even given by path. */
const SYSTEM_BIN = /^\/(?:usr\/(?:local\/)?)?s?bin\/|^\/opt\/homebrew\/bin\//;
/** A program the rules below know by name: never taken for a wrapper. */
const known = (name: string) =>
  name === 'vitrine' || BROWSER_PROGRAM.test(name) || SCRIPT_RUNNERS.test(name);

/** The program a simple command runs and the words after it, past wrappers and runners. */
function programOf(segment: string): { program: string; rest: string[] } | null {
  const w = words(segment);
  let i = 0;
  for (let guard = 0; guard < 12 && i < w.length; guard++) {
    const word = w[i] ?? '';
    const name = base(word);
    if (ENV.test(word)) i++;
    else if (WRAPPERS.has(name)) {
      i++;
      while (i < w.length && (w[i] ?? '').startsWith('-')) {
        // -p <pkg> and -n <level> take a value.
        if (/^-(?:p|n|-package)$/.test(w[i] ?? '')) i++;
        i++;
      }
    } else if (WITH_VALUE.has(name)) {
      i++;
      while (i < w.length && (w[i] ?? '').startsWith('-')) i++;
      i++; // the duration
    } else if (TWO_WORD_RUNNERS[name]?.has(w[i + 1] ?? '')) {
      i += 2;
      while (i < w.length && (w[i] ?? '').startsWith('-')) i++;
    } else if (BY_PATH.test(word) && i + 1 < w.length && !SYSTEM_BIN.test(word) && !known(name)) {
      // A wrapper script given by path (a lock, a pinned runtime), then the real command.
      i++;
    } else break;
  }
  const program = w[i];
  if (program === undefined) return null;
  return { program: program.replace(/@[\w.^~-]+$/, ''), rest: w.slice(i + 1) };
}

/** The shell commands of a command line, heredoc bodies kept with the command they feed. */
function simpleCommands(command: string): string[] {
  const out: string[] = [];
  let quote: string | null = null;
  let current = '';
  for (let i = 0; i < command.length; i++) {
    const c = command[i] ?? '';
    if (quote) {
      current += c;
      if (c === '\\' && quote === '"' && i + 1 < command.length) current += command[++i] ?? '';
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    // A heredoc's body belongs to its command: take it whole, up to its end word.
    const heredoc =
      c === '<' && command[i + 1] === '<'
        ? /^<<-?\s*(['"]?)(\w+)\1[^\n]*\n/.exec(command.slice(i, i + 400))
        : null;
    if (heredoc) {
      const end = new RegExp(`\\n\\s*${heredoc[2]}(?=\\s|$)`).exec(
        command.slice(i + heredoc[0].length),
      );
      const length = heredoc[0].length + (end ? end.index + end[0].length : command.length);
      current += command.slice(i, i + length);
      i += length - 1;
      continue;
    }
    if (c === ';' || c === '\n' || c === '|' || (c === '&' && command[i + 1] === '&')) {
      out.push(current);
      current = '';
      if (command[i + 1] === c) i++;
      continue;
    }
    current += c;
  }
  out.push(current);
  return out.map((s) => s.trim()).filter((s) => s.length > 0);
}

function browserSegment(segment: string): boolean {
  const found = programOf(segment);
  if (!found) return false;
  const name = base(found.program).toLowerCase();
  const [first, second] = found.rest;
  if (name === 'vitrine') return first === 'shot' || first === 'record';
  if (/^(?:@playwright\/test|@playwright\/cli)$/.test(found.program)) return first !== 'install';
  if (BROWSER_PROGRAM.test(name)) {
    if (name === 'playwright' || name === 'puppeteer')
      return first !== 'install' && first !== 'uninstall';
    return true;
  }
  if (SCRIPT_RUNNERS.test(name)) {
    // bun run <script name> runs a package script: its name says nothing sure.
    const args = found.rest.filter((w) => !w.startsWith('-'));
    const script = name === 'bun' && first === 'run' ? second : args[0];
    if (script && /\.(?:[cm]?[jt]sx?|py)$/.test(script)) {
      if (script.endsWith('capture/run.mjs') || BROWSER_SCRIPT.test(base(script))) return true;
    }
    return INLINE_BROWSER.test(segment);
  }
  return false;
}

/** Whether a shell command drives a browser (see the header). */
export function isBrowserCommand(command: string): boolean {
  if (command.length > 64_000) return false;
  return simpleCommands(command).some(browserSegment);
}

// --------------------------------------------------------------------- steps

type Input = Record<string, unknown>;
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const LABEL = 120;
const shown = (v: string | null): string | null =>
  v ? clip(redact(v.replace(/\s+/g, ' ')), LABEL) : null;

const ACTIONS: [RegExp, BrowserAction][] = [
  [
    /^(?:navigate|navigate_page|navigate_back|navigate_forward|go_back|go_forward|goto|open|open_url|open_page|new_page|new_tab|tabs_create\w*|reload)$/,
    'open',
  ],
  [/^(?:click|double_click|dblclick|left_click|right_click|click_element|tap)$/, 'click'],
  [
    /^(?:type|type_text|fill|fill_form|form_input|select_option|select|upload_file|file_upload)$/,
    'type',
  ],
  [/^(?:press_key|press|key|keyboard_press|keypress)$/, 'key'],
  [/^(?:take_screenshot|screenshot|screencast_start|capture_screenshot)$/, 'screenshot'],
  [
    /^(?:take_snapshot|snapshot|read_page|get_page_text|get_text|find|list_pages|tabs_context\w*|list_console_messages|get_console_message|console_messages|read_console_messages|list_network_requests|get_network_request|network_requests|read_network_requests|get_content|content)$/,
    'read',
  ],
  [/^(?:evaluate_script|evaluate|javascript_tool|run_code|execute_script|run_script)$/, 'script'],
  [/^(?:wait_for|wait)$/, 'wait'],
  [/^(?:close_page|close|close_tab|tabs_close\w*)$/, 'close'],
];

/** The words of the computer tool's actions (claude-in-chrome). */
function computerAction(action: string | null): BrowserAction {
  if (!action) return 'other';
  if (/click/.test(action)) return 'click';
  if (action === 'type') return 'type';
  if (action === 'key') return 'key';
  if (action === 'screenshot' || action === 'zoom') return 'screenshot';
  if (action === 'wait') return 'wait';
  return 'other';
}

/** A first http(s) address in a command. */
const urlIn = (command: string): string | null =>
  /\bhttps?:\/\/[^\s'"<>`)]+/.exec(command)?.[0] ?? null;

/**
 * What a browser call did, or null when the call does not count as browser use.
 * `labelOf` names an element by the id a snapshot gave it (chrome-devtools' uid, Playwright's ref).
 */
export function browserStep(
  name: string,
  input: Input,
  labelOf: (id: string) => string | null = () => null,
): BrowserStep | null {
  if (name === 'Bash') {
    const command = text(input.command);
    if (!command || !isBrowserCommand(command)) return null;
    return { action: 'command', url: urlIn(command), label: shown(command.split('\n')[0] ?? null) };
  }
  if (!isBrowserTool(name)) return null;
  const tool = (mcpParts(name)?.tool ?? '')
    .toLowerCase()
    .replace(/^(?:browser|puppeteer|playwright)_/, '');
  let action: BrowserAction =
    tool === 'computer'
      ? computerAction(text(input.action))
      : (ACTIONS.find(([re]) => re.test(tool))?.[1] ?? 'other');
  const url = text(input.url) ?? text(input.uri);
  const navigation = text(input.type);
  if (action === 'other' && url) action = 'open';
  const firstField = Array.isArray(input.elements)
    ? (input.elements[0] as Input | undefined)
    : undefined;
  const id =
    text(input.uid) ??
    text(input.ref) ??
    (firstField ? (text(firstField.uid) ?? text(firstField.ref)) : null);
  const element =
    text(input.element) ??
    (firstField ? (text(firstField.name) ?? text(firstField.element)) : null) ??
    (id ? labelOf(id) : null) ??
    text(input.selector);
  let label: string | null = null;
  if (action === 'click' || action === 'type') label = element;
  else if (action === 'key')
    label = text(input.key) ?? (tool === 'computer' ? text(input.text) : null);
  else if (action === 'open' && !url && navigation && navigation !== 'url') label = navigation;
  else if (action === 'other' || action === 'read' || action === 'wait')
    label = tool.replace(/_/g, ' ');
  return {
    action,
    url: url && /^https?:|^file:|^about:/i.test(url) ? clip(redact(url), 600) : null,
    label: shown(label),
  };
}

/** chrome-devtools' snapshot lines (`uid=1_5 button "Save"`) and Playwright's (`- button "Save" [ref=e5]`). */
export function snapshotLabels(output: string, into: Map<string, string>, max = 4000): void {
  for (const m of output.matchAll(/uid=(\S+)\s+(\w[\w-]*)(?:\s+"((?:[^"\\]|\\.)*)")?/g)) {
    if (into.size >= max) break;
    const [, uid, role, name] = m;
    if (uid && role) into.set(uid, name ? `${name}` : role);
  }
  for (const m of output.matchAll(
    /-\s+(\w[\w-]*)(?:\s+"((?:[^"\\]|\\.)*)")?[^\n]*?\[ref=(\w+)\]/g,
  )) {
    if (into.size >= max) break;
    const [, role, name, ref] = m;
    if (ref && role) into.set(ref, name ? `${name}` : role);
  }
}
