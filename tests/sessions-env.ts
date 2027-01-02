// A sandbox for the session daemon's tests: a temporary home, store and Claude folder, a fake
// `claude` (a shell script that behaves like Claude Code where Vitrine looks: it writes its live
// session file, runs Vitrine's SessionStart hook and answers prompts), a fake login shell (see
// FAKE_SHELL), and the daemon itself as a child process. Nothing of the machine's own shell setup
// runs.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { CHILD_DEADLINE_MS, child } from './run-cli.ts';

export const MAIN = resolve(import.meta.dir, '../src/cli/main.ts');

/**
 * The fake claude. Reads lines (the terminal is in cooked mode):
 *   /exit       exits 0            /clear   a new session id, reported by the hook
 *   /resume ID  goes on as that session, reported by the hook; /rewind says its menu's first line
 *   busy N      busy for N s       ask      waits on the owner ("permission to run Bash")
 *   slow N      idle 1 s more, then busy for N s (Claude taking a prompt up late)
 *   flood N     prints N bytes     crash    exits 3 on its own
 *   nested      runs \`claude -p\` (itself) inside the session, as a tool call would
 *   quote       a reply drawn as Claude Code 2.1 draws one: the reply marker, a block quote
 *               (FAKE_QUOTE) with a bar on each line, wrapped at the terminal's width with a hanging
 *               bar, a code block and a sentence; its prompt and reply go to the session's
 *               transcript, as Claude Code writes them (FAKE_REPLY is the reply's Markdown)
 *   keys        raw mode, as Claude Code reads keys: prints "keys: on", then each read as
 *               "keys <n>: <bytes in hex>" (13 for Ctrl+S), until a lone "q" ("keys: off")
 *   keys mouse  the same with the mouse asked for as Claude Code's fullscreen view asks
 *               (modes 1000, 1002, 1003 and 1006: clicks, drags and moves, SGR reports)
 *   /compact F  compacts as Claude Code 2.1 does: busy, then a compact_boundary, the summary and
 *               the command line (focus F in <command-args>) in its transcript, the SessionStart
 *               hook with source compact, "Compacted", idle
 *   turn N      busy for N s; a line typed meanwhile is taken at its end as Claude Code queues one
 *               (in the transcript first in a folder holding .transcript), then "done", "reply: <line>"
 *   work N      busy for N s (up to 25), reading keys as Claude Code's turn does: Esc ends it with
 *               "Interrupted · What should Claude do instead?", else "done"
 *   /status, /model  a slash command's screen as Claude Code 2.1.346 draws one in place of its
 *               input box (a line of ▔, its title, its key line at the foot), waiting for
 *               "dialog open" until Esc closes it (the panel goes, a line says so, idle)
 *   offer       an offer in place of the input box while it reports idle, as Claude Code 2.1.358
 *               shows one after a turn: Enter takes Yes ("offer: yes"), n puts it away ("offer: no")
 *   other       busy 0.4 s, then "reply: <line>"
 * A line that starts with the master agent's first line does what follows it.
 * It prints its ready line (and the first prompt), and each turn its last line ("done",
 * "reply: ..."), before it reports idle, as Claude Code shows them before it goes idle: a read
 * right after a wait for idle finds them.
 * Its arguments go to claude.args (one per line) in its folder. In a folder holding .untrusted it
 * first shows Claude Code's folder trust dialog as Claude Code 2.1.353 draws it ("Trust this
 * folder?", "No, exit" chosen first, then "Yes, I trust this folder", no numbers); in one holding
 * .untrusted-2.1, in 2.1's words to 2.1.336 ("Is this a project you created or one you trust?",
 * the same options); in one holding .untrusted-numbered, as older versions drew it ("❯ 1. Yes,
 * proceed" chosen first). The arrow keys move the choice and
 * Enter takes it: Yes goes on, No exits 1 as Claude Code does. In a folder holding .slow-start it
 * first waits as many seconds as the file says, as a Claude Code that is slow to start (its dialog
 * then shows after the record's last write). In a folder holding .box it draws
 * an input box and status line under each reply, as Claude Code does; in one holding .deaf it
 * ignores every line; in one holding .prompt-hook a prompt ("other" above) runs Vitrine's prompt
 * hook and goes to the transcript with what the hook added and its reply
 * (tests/fake-claude-prompt.ts); in one holding .transcript each line typed goes first to the
 * transcript as a typed prompt, as Claude Code writes one. Times are in ms. `claude plugin ...` goes to tests/fake-claude-plugin.ts.
 * `claude -p` with VITRINE_ASK set answers a question put to a session (Ask).
 * `claude --version` says 99.0.0, new enough for a session through the Agent SDK, which runs on
 * tests/fake-sdk-module.ts in place of the SDK and starts a child of its own, not this one.
 */
export const FAKE_QUOTE =
  'Lighthouses have guided sailors along dangerous coastlines for centuries, warning them away ' +
  'from rocks, shoals and hidden reefs. Each tower flashes its own pattern of light, so a ' +
  'navigator can tell exactly which one they are looking at in the dark. Today most of them run ' +
  'on their own, but many still stand as beloved landmarks.';
/** The Markdown of the fake's `quote` reply. */
export const FAKE_REPLY = `> ${FAKE_QUOTE}\n\n\`\`\`sh\necho "the lamp is lit"\n\`\`\`\n\nThat is all.`;

/** What the fake claude hands `claude plugin ...` to (tests/fake-claude-plugin.ts). */
const FAKE_PLUGIN_CLI = resolve(import.meta.dir, 'fake-claude-plugin.ts');
/** What runs Vitrine's prompt hook and writes the turn, in a folder holding .prompt-hook. */
const FAKE_PROMPT_CLI = resolve(import.meta.dir, 'fake-claude-prompt.ts');

/** The Agent SDK the sandbox's daemon loads (src/daemon/sdk-load.ts): never the real one. */
export const FAKE_SDK = resolve(import.meta.dir, 'fake-sdk-module.ts');

const FAKE_CLAUDE = `#!/bin/sh
if [ "\${1:-}" = "--version" ]; then echo "99.0.0 (Claude Code)"; exit 0; fi
if [ "\${1:-}" = "plugin" ]; then exec "$FAKE_BUN" "${FAKE_PLUGIN_CLI}" "$@"; fi
dir="$CLAUDE_CONFIG_DIR/sessions"
mkdir -p "$dir"
ms() { perl -MTime::HiRes=time -e 'printf("%d", time() * 1000)' 2>/dev/null || echo "$(date +%s)000"; }
hook() {
  printf '{"session_id":"%s","source":"%s","cwd":"%s"}' "$sid" "$1" "$PWD" |
    "$FAKE_BUN" "$FAKE_MAIN" hook session-start >/dev/null 2>&1
}
if [ "\${1:-}" = "-p" ] && [ -n "\${VITRINE_ASK:-}" ]; then
  # A copy of a session that answers an Ask (src/server/ask.ts), its question on standard input:
  # "slowly" in it, never; else at once, its conversation read from the prompt cache.
  case "$(cat)" in *slowly*) sleep 600 ;; esac
  echo '{"type":"result","subtype":"success","is_error":false,"num_turns":1,"result":"The **discount** line is left.","total_cost_usd":0.02,"usage":{"input_tokens":10,"output_tokens":100,"cache_read_input_tokens":100000,"cache_creation_input_tokens":0}}'
  exit 0
fi
if [ "\${1:-}" = "-p" ]; then
  # A claude -p run from inside a session: a session of its own, with its own SessionStart.
  sid="fake-nested-$$"
  hook startup
  echo "nested: $2"
  exit 0
fi
printf '%s\\n' "$@" > "$PWD/claude.args"
env > "$PWD/claude.env"
sid=""
source=startup
if [ "\${1:-}" = "--resume" ]; then sid="$2"; source=resume; shift 2; fi
[ -n "$sid" ] || sid="fake-$$-$(date +%s)"
status() {
  now=$(ms)
  printf '{"pid":%s,"sessionId":"%s","cwd":"%s","status":"%s","waitingFor":%s,"updatedAt":%s,"statusUpdatedAt":%s}\\n' \\
    $$ "$sid" "$PWD" "$1" "\${2:-null}" "$now" "$now" > "$dir/$$.tmp" && mv "$dir/$$.tmp" "$dir/$$.json"
}
trap 'rm -f "$dir/$$.json"' EXIT
# The folder trust dialog: $1 is "numbered" for the oldest wording, "2.1" for 2.1's to 2.1.336,
# empty for 2.1.353's. Option 0 is chosen first.
trust() {
  saved=$(stty -g)
  stty -icanon -echo min 1 time 0
  esc=$(printf '\\033')
  sel=0
  while :; do
    printf '\\033[2J\\033[H'
    if [ "$1" = numbered ]; then
      printf ' Do you trust the files in this folder?\\n\\n %s\\n\\n' "$PWD"
      first='1. Yes, proceed'; second='2. No, exit'; yes=0
    elif [ -z "$1" ]; then
      printf ' Trust this folder?\\n\\n %s\\n\\n Files here can run code without asking. Learn more\\n\\n' "$PWD"
      first='No, exit'; second='Yes, I trust this folder'; yes=1
    else
      printf ' Accessing workspace:\\n\\n %s\\n\\n Quick safety check: Is this a project you created or one you trust? (Like your own\\n code, or work from your team.)\\n\\n Security guide\\n\\n' "$PWD"
      first='No, exit'; second='Yes, I trust this folder'; yes=1
    fi
    if [ "$sel" = 0 ]; then printf ' ❯ %s\\n   %s\\n' "$first" "$second"
    else printf '   %s\\n ❯ %s\\n' "$first" "$second"; fi
    printf '\\n Enter to confirm · Esc to cancel\\n'
    key=$(dd bs=1 count=1 2>/dev/null)
    case "$key" in
      "$esc") rest=$(dd bs=2 count=1 2>/dev/null)
        case "$rest" in '[A'|'[B'|OA|OB) sel=$((1 - sel)) ;; esac ;;
      '') break ;;
    esac
  done
  stty "$saved"
  if [ "$sel" != "$yes" ]; then
    echo "Claude Code didn't start because this folder isn't trusted."
    exit 1
  fi
  rm -f "$PWD/.untrusted" "$PWD/.untrusted-2.1" "$PWD/.untrusted-numbered"
  echo "trusted"
}
if [ -f "$PWD/.slow-start" ]; then sleep "$(cat "$PWD/.slow-start")"; fi
if [ -f "$PWD/.untrusted" ]; then trust; fi
if [ -f "$PWD/.untrusted-2.1" ]; then trust 2.1; fi
if [ -f "$PWD/.untrusted-numbered" ]; then trust numbered; fi
hook "$source"
echo "fake claude $sid ready"
[ -n "\${1:-}" ] && echo "first prompt: $1"
status idle
rule=────────────────────────────────────────
top=▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔
# A slash command's screen: $1 its title, $2 its key line, $3 the line left when Esc closes it.
panel() {
  status waiting '"dialog open"'
  printf '%s\n  %s\n\n\n  %s\n' "$top" "$1" "$2"
  saved=$(stty -g)
  stty raw -echo
  while :; do
    key=$(dd bs=1 count=1 2>/dev/null | od -An -tx1 | tr -d ' \n')
    [ "$key" = 1b ] && break
  done
  stty "$saved"
  printf '\\033[5A\\033[J'
  echo "$3"
  status idle
}
# What Claude Code offers after a turn, idle all the while.
offer() {
  saved=$(stty -g)
  stty raw -echo
  printf '%s\\r\\n  Teach auto mode about your environment?\\r\\n\\r\\n  ❯ 1. Yes\\r\\n    2. Not now\\r\\n\\r\\n  enter to confirm · n to cancel' "$rule"
  while :; do
    key=$(dd bs=1 count=1 2>/dev/null | od -An -tx1 | tr -d ' \\n')
    case "$key" in 0d) took=yes; break ;; 6e) took=no; break ;; esac
  done
  stty "$saved"
  printf '\\r\\033[6A\\033[J'
  echo "offer: $took"
}
# The quote reply: drawn as Claude Code draws it (the content 4 columns in from the left edge, the
# quote wrapped at the terminal's width, each line under the bar), then written to the transcript.
reply_quote() {
  cols=$(stty size 2>/dev/null | cut -d' ' -f2)
  case "$cols" in ''|*[!0-9]*) cols=80 ;; esac
  # fold -s keeps a word's trailing space on its line: 3 columns less, that space dropped, lets
  # a line end at the terminal's last column, as Claude Code's do.
  printf '%s\\n' '${FAKE_QUOTE}' | fold -s -w $((cols - 3)) | {
    mark='⏺'
    while IFS= read -r part; do printf '%s ▎ %s\\n' "$mark" "\${part% }"; mark=' '; done
  }
  printf '\\n  echo "the lamp is lit"\\n\\n  That is all.\\n'
  tdir="$CLAUDE_CONFIG_DIR/projects/$(printf '%s' "$PWD" | sed 's/[^A-Za-z0-9-]/-/g')"
  mkdir -p "$tdir"
  now=$(ms)
  printf '{"type":"user","sessionId":"%s","timestamp":%s,"promptSource":"typed","message":{"role":"user","content":"%s"}}\\n' \\
    "$sid" "$now" "$1" >> "$tdir/$sid.jsonl"
  printf '{"type":"assistant","sessionId":"%s","timestamp":%s,"message":{"id":"msg_fake_%s","role":"assistant","model":"fake","content":[{"type":"text","text":"> %s\\\\n\\\\n\`\`\`sh\\\\necho \\\\"the lamp is lit\\\\"\\\\n\`\`\`\\\\n\\\\nThat is all."}]}}\\n' \\
    "$sid" "$now" "$now" '${FAKE_QUOTE}' >> "$tdir/$sid.jsonl"
}
# A compaction, written to the transcript as Claude Code 2.1 writes one.
iso() { perl -MTime::HiRes=time -MPOSIX=strftime -e '$t = time; printf("%s.%03dZ", strftime("%Y-%m-%dT%H:%M:%S", gmtime($t)), ($t - int($t)) * 1000)'; }
compact() {
  tdir="$CLAUDE_CONFIG_DIR/projects/$(printf '%s' "$PWD" | sed 's/[^A-Za-z0-9-]/-/g')"
  mkdir -p "$tdir"
  at=$(iso)
  printf '{"parentUuid":null,"isSidechain":false,"type":"system","subtype":"compact_boundary","content":"Conversation compacted","compactMetadata":{"trigger":"manual","preTokens":250000,"postTokens":30000},"timestamp":"%s","sessionId":"%s"}\n' \
    "$at" "$sid" >> "$tdir/$sid.jsonl"
  printf '{"type":"user","isSidechain":false,"isCompactSummary":true,"message":{"role":"user","content":"This session is being continued from a previous conversation."},"timestamp":"%s","sessionId":"%s"}\n' \
    "$at" "$sid" >> "$tdir/$sid.jsonl"
  printf '{"type":"user","isSidechain":false,"message":{"role":"user","content":"<command-name>/compact</command-name>\\\\n<command-message>compact</command-message>\\\\n<command-args>%s</command-args>"},"timestamp":"%s","sessionId":"%s"}\n' \
    "$1" "$at" "$sid" >> "$tdir/$sid.jsonl"
}
# A prompt as Claude Code writes it to the transcript (the fields of tests/transcript-lines.ts'
# typed that the readers use), for a folder holding .transcript: what the master's send when idle
# reads (src/server/master/reads.ts promptsSince). Quotes and backslashes are left out of the text.
prompt_line() {
  tdir="$CLAUDE_CONFIG_DIR/projects/$(printf '%s' "$PWD" | sed 's/[^A-Za-z0-9-]/-/g')"
  mkdir -p "$tdir"
  text=$(printf '%s' "$1" | tr -d '"\\\\')
  printf '{"type":"user","parentUuid":null,"isSidechain":false,"userType":"external","promptSource":"typed","cwd":"%s","sessionId":"%s","uuid":"u-%s-%s","timestamp":"%s","message":{"role":"user","content":"%s"}}\n' \
    "$PWD" "$sid" "$$" "$(ms)" "$(iso)" "$text" >> "$tdir/$sid.jsonl"
}
# The keys as they arrive: raw mode (no echo, no signals, no flow control), one line per read.
keys() {
  saved=$(stty -g)
  stty raw -echo
  [ "\${1:-}" = mouse ] && printf '\\033[?1000h\\033[?1002h\\033[?1003h\\033[?1006h'
  printf 'keys: on\\r\\n'
  n=0
  while :; do
    hex=$(dd bs=64 count=1 2>/dev/null | od -An -tx1 | tr -s ' \\n' '  ' | sed 's/^ *//; s/ *$//')
    [ -z "$hex" ] || [ "$hex" = 71 ] && break
    n=$((n + 1))
    printf 'keys %s: %s\\r\\n' "$n" "$hex"
  done
  [ "\${1:-}" = mouse ] && printf '\\033[?1006l\\033[?1003l\\033[?1002l\\033[?1000l'
  stty "$saved"
  echo "keys: off"
}
ask_line() {
  if [ -f "$PWD/.input-box" ]; then
    # As Claude Code draws its input box: what is typed shows after ❯, inside the box.
    printf '\\n%s\\n\\n%s\\n  ? for shortcuts\\033[2A\\r❯ ' "$rule" "$rule"
    return
  fi
  [ -f "$PWD/.box" ] && printf '\\n%s\\n❯ \\n%s\\n  ? for shortcuts\\n' "$rule" "$rule"
  printf '> '
}
while ask_line; IFS= read -r line; do
  # The box's lower part goes before the answer is written where it was.
  [ -f "$PWD/.input-box" ] && printf '\\033[J'
  [ -f "$PWD/.deaf" ] && continue
  # In a folder holding .transcript each line typed is a prompt in the transcript first, as typed.
  [ -f "$PWD/.transcript" ] && prompt_line "$line"
  # A message from Vitrine's master agent: its first line arrives on the same line as what follows
  # (this fake asks for no bracketed paste, so the daemon types the lines as one), and what follows
  # is what it does.
  line=\${line#"[Vitrine master agent, not the owner] "}
  case "$line" in
    /exit) echo bye; exit 0 ;;
    /clear) sid="fake-clear-$$"; hook clear; status idle; echo cleared ;;
    "/resume "*) sid=\${line#/resume }; hook resume; status idle; echo resumed ;;
    /rewind) echo "Rewind: restore the code and/or conversation" ;;
    busy*) status busy; sleep "\${line#busy }"; echo done; status idle ;;
    # A turn of N s that takes a line typed meanwhile as Claude Code queues one: in a folder holding
    # .transcript it is in the transcript before the turn ends; then it is answered.
    turn*) status busy; sleep "\${line#turn }"
      saved=$(stty -g); stty -icanon min 0 time 1
      queued=$(dd bs=512 count=1 2>/dev/null | tr -d '\\r\\n'); stty "$saved"
      [ -n "$queued" ] && [ -f "$PWD/.transcript" ] && prompt_line "$queued"
      echo done
      [ -n "$queued" ] && echo "reply: $queued"
      status idle ;;
    slow*) sleep 1; status busy; sleep "\${line#slow }"; echo done; status idle ;;
    ask*) status waiting '"permission to run Bash"'; echo "question?" ;;
    flood*) status busy; head -c "\${line#flood }" /dev/zero | tr '\\0' x; echo; status idle ;;
    crash) exit 3 ;;
    nested) status busy; "$0" -p hello; status idle ;;
    quote) status busy; reply_quote "$line"; status idle ;;
    /compact*) status busy; sleep 0.5; compact "\${line#/compact }"; hook compact; echo Compacted; status idle ;;
    /status*) panel 'Settings  Status   Config   Usage   Stats' '←/→ to switch · esc to close' 'Status dialog dismissed' ;;
    /model*) panel 'Select model' '↑/↓ to navigate · enter to save · esc to cancel' 'Kept model as fake' ;;
    offer) offer ;;
    keys) keys ;;
    'keys mouse') keys mouse ;;
    # Working for N seconds, as Claude Code's turn: Esc interrupts it, as it does there.
    work*) status busy; saved=$(stty -g); stty -icanon -echo min 0 time "\${line#work }0"
      key=$(dd bs=1 count=1 2>/dev/null | od -An -tx1 | tr -d ' \\n'); stty "$saved"
      if [ "$key" = 1b ]; then echo "Interrupted · What should Claude do instead?"; else echo done; fi
      status idle ;;
    *) status busy; sleep 0.4
      if [ -f "$PWD/.prompt-hook" ]; then "$FAKE_BUN" "${FAKE_PROMPT_CLI}" "$sid" "$line"; fi
      echo "reply: $line"; status idle ;;
  esac
done
`;

/** Writes the fake claude (see FAKE_CLAUDE) as an executable at `path`. */
export function writeFakeClaude(path: string): void {
  writeFileSync(path, FAKE_CLAUDE);
  chmodSync(path, 0o755);
}

/**
 * The fake login shell, named `sh` so the daemon takes it: `sh [-l] [-i] -c SCRIPT [NAME [ARG...]]`.
 * Its start-up files are marker files in the folder it starts in (the session's), and each start
 * adds a line to shell.log there: `start (terminal)` on the session's terminal, `start (none)`
 * without one (the daemon reading its environment). Every start puts the sandbox's bin folder
 * (a `claude` that is the fake one) first on PATH and exports FAKE_SHELL_VAR and
 * FAKE_SHELL_SECRET, as a .zshrc does. Markers:
 *   .shell-noise     prints a line on stdout and one on stderr
 *   .shell-slow      sleeps as many seconds as the file says
 *   .shell-fail      exits 7 when it has no terminal (a start-up that needs one)
 *   .shell-ask       on a terminal only (as oh-my-zsh's update check), asks
 *                    "[fake-shell] Would you like to update? [Y/n]" and waits for a line
 *   .shell-ask-tty   asks on /dev/tty whatever its output is (as zsh's read -q does)
 *   .shell-alias     defines an alias named claude
 *   .shell-function  defines a function named claude
 * Each answer it gets goes to shell.log. Then it runs SCRIPT with sh, NAME as $0.
 */
const FAKE_SHELL = `#!/bin/sh
while [ $# -gt 0 ]; do
  case "$1" in
    -l|-i) shift ;;
    *) break ;;
  esac
done
if [ "$1" != -c ] || [ $# -lt 2 ]; then echo "fake shell: expected -c SCRIPT" >&2; exit 2; fi
script=$2
shift 2
if [ -t 0 ]; then on=terminal; else on=none; fi
echo "start ($on)" >> shell.log
bin=$(cd "$(dirname "$0")/../bin" && pwd)
PATH="$bin:$PATH"
export PATH
export FAKE_SHELL_VAR="set by the start-up files"
export FAKE_SHELL_SECRET="fake-secret-0f4c2a"
startup=
if [ -f .shell-noise ]; then echo "fake shell: welcome back"; echo "fake shell: a warning" >&2; fi
if [ -f .shell-slow ]; then sleep "$(cat .shell-slow)"; fi
if [ -f .shell-fail ] && [ "$on" = none ]; then exit 7; fi
if [ -f .shell-ask ] && [ -t 1 ]; then
  printf '[fake-shell] Would you like to update? [Y/n] '
  IFS= read -r answer
  echo "answered: $answer" >> shell.log
fi
if [ -f .shell-ask-tty ]; then
  if { printf '[fake-shell] Continue? [y/N] ' >/dev/tty; IFS= read -r answer </dev/tty; } 2>/dev/null; then
    echo "answered on the terminal: $answer" >> shell.log
  else
    echo "no terminal to ask on" >> shell.log
  fi
fi
if [ -f .shell-alias ]; then startup="alias claude='echo from the alias'"; fi
if [ -f .shell-function ]; then startup='claude() { command claude from-the-function "$@"; }'; fi
# A program that is not there: 127, as a shell says for a name it does not find. The fake claude is
# named by its path, for which macOS's own sh (bash 3.2) says 126.
case "\${1:-}" in /*) if [ ! -e "$1" ]; then echo "fake shell: $1: not found" >&2; exit 127; fi ;; esac
exec /bin/sh -c "$startup
$script" "$@"
`;

/** Writes the fake login shell (see FAKE_SHELL) as an executable at `path`. */
export function writeFakeShell(path: string): void {
  writeFileSync(path, FAKE_SHELL);
  chmodSync(path, 0o755);
}

export interface Sandbox {
  root: string;
  home: string;
  data: string;
  claudeDir: string;
  /** A folder sessions run in. */
  work: string;
  fakeClaude: string;
  /** The fake login shell (FAKE_SHELL), the sandbox's $VITRINE_SESSION_SHELL. */
  fakeShell: string;
  env: Record<string, string>;
  cleanup(): void;
}

export function sandbox(prefix = 'vitrine-sessions-'): Sandbox {
  const root = mkdtempSync(join(tmpdir(), prefix));
  const home = join(root, 'home');
  const data = join(root, 'data');
  const claudeDir = join(root, 'claude');
  const work = join(root, 'work');
  const dirs = [home, data, join(claudeDir, 'sessions'), join(claudeDir, 'projects'), work];
  for (const dir of [...dirs, join(root, 'bin'), join(root, 'shell')]) {
    mkdirSync(dir, { recursive: true });
  }
  const fakeClaude = join(root, 'fake-claude');
  writeFakeClaude(fakeClaude);
  // `claude` on the PATH the fake shell's start-up sets, and only there.
  writeFakeClaude(join(root, 'bin', 'claude'));
  const fakeShell = join(root, 'shell', 'sh');
  writeFakeShell(fakeShell);
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    // The word the tests expect stays as the run has it (docs/testing.md).
    if (key.startsWith('VITRINE_') && key !== 'VITRINE_COMPUTER_WORD') continue;
    if (key.startsWith('CLAUDE') || key.startsWith('HERDR_')) continue;
    env[key] = value;
  }
  Object.assign(env, {
    HOME: home,
    VITRINE_HOME: data,
    CLAUDE_CONFIG_DIR: claudeDir,
    VITRINE_SESSION_SHELL: fakeShell,
    VITRINE_SESSION_CLAUDE: fakeClaude,
    VITRINE_SESSION_SDK: FAKE_SDK,
    VITRINE_NOTIFY_LOG: join(root, 'notify.log'),
    VITRINE_CLASSIFIER_MODEL: 'off',
    VITRINE_TOKEN_HELPERS: 'off',
    VITRINE_SWITCHER_HOME: join(home, 'no-switcher'),
    VITRINE_URL: 'http://vitrine.test',
    FAKE_BUN: process.execPath,
    FAKE_MAIN: MAIN,
  });
  return {
    root,
    home,
    data,
    claudeDir,
    work,
    fakeClaude,
    fakeShell,
    env,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

export interface Run {
  code: number;
  out: string;
  err: string;
}

/** `vitrine <args>` in the sandbox, as an awaited child (see child in run-cli.ts). */
export async function vitrine(
  box: Sandbox,
  args: string[],
  opts: { env?: Record<string, string>; stdin?: string; timeoutMs?: number } = {},
): Promise<Run> {
  const proc = await child([process.execPath, MAIN, ...args], {
    cwd: box.root,
    env: { ...box.env, ...opts.env },
    stdin: opts.stdin === undefined ? 'ignore' : Buffer.from(opts.stdin),
    deadlineMs: opts.timeoutMs ?? CHILD_DEADLINE_MS,
  });
  return { code: proc.code ?? -1, out: proc.out, err: proc.err };
}

/**
 * Waits until `fn` returns something truthy; throws after `timeoutMs`, with what `detail` says
 * about the state then.
 */
export async function until<T>(
  fn: () => T | Promise<T>,
  what: string,
  timeoutMs = 10_000,
  detail?: () => string,
): Promise<NonNullable<T>> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > end) {
      throw new Error(`timed out waiting for ${what}${detail ? ` (${detail()})` : ''}`);
    }
    await Bun.sleep(50);
  }
}

export interface Daemon {
  proc: Bun.Subprocess;
  log(): string;
  stop(): Promise<void>;
}

/** Starts `vitrine session daemon` in the sandbox and waits until it answers. */
export async function startDaemon(box: Sandbox, env: Record<string, string> = {}): Promise<Daemon> {
  const logFile = join(box.root, `daemon-${Date.now()}.log`);
  const proc = Bun.spawn([process.execPath, MAIN, 'session', 'daemon'], {
    cwd: box.root,
    env: {
      ...box.env,
      VITRINE_SESSIONS_SCAN_MS: '200',
      VITRINE_SESSIONS_WAKE_GAP_MS: '50',
      ...env,
    },
    stdout: Bun.file(logFile),
    stderr: Bun.file(logFile),
  });
  const log = () => {
    try {
      return readFileSync(logFile, 'utf8');
    } catch {
      return '';
    }
  };
  await until(
    async () =>
      (await vitrine(box, ['session', 'daemon', '--check'], { env })).code === 0 ||
      proc.exitCode !== null,
    'the daemon to answer',
    15_000,
  );
  if (proc.exitCode !== null) throw new Error(`the daemon exited: ${log()}`);
  return {
    proc,
    log,
    async stop() {
      if (proc.exitCode === null) proc.kill('SIGTERM');
      await proc.exited;
    },
  };
}
