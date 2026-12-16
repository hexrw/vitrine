#!/bin/sh
# Vitrine installer. Safe to run again: it changes only what differs from what it wants, and
# prints one "changed: ..." line per change ("would change: ..." with --dry-run).
#
#   ./install.sh                 build when the sources changed since the last build (packages,
#                                the UI and the vitrine binary), link the command and skills,
#                                add the Claude instructions and hooks, run the always-on server
#   ./install.sh --no-build      use what is already built (dist/, web/dist/)
#   ./install.sh --rebuild       build even when the sources did not change
#   ./install.sh --no-service    everything except the server and the session daemon
#   ./install.sh --no-sessions   everything except the session daemon
#   ./install.sh --restart-sessions
#                                restart the session daemon even when nothing requires it, so
#                                it runs the newly built code (running sessions end and come
#                                back sleeping)
#   ./install.sh --no-instructions
#                                leave ~/.claude/CLAUDE.md alone (no Vitrine block
#                                written, updated or removed)
#   ./install.sh --no-hooks      leave ~/.claude/settings.json alone (no Vitrine hooks
#                                added, updated or removed)
#   ./install.sh --dry-run       change nothing, print what would change
#   ./install.sh --uninstall     remove the links, the instructions, the hooks, the server and
#                                the session daemon of this folder (data is kept)
#
# Settings (environment; host, port, url, the allowed hosts and the classifier model are
# remembered in data/config.json):
#   VITRINE_HOST       address to listen on        default 127.0.0.1
#   VITRINE_PORT       port                        default 4747
#   VITRINE_URL        address you browse to       default http://localhost:<port>
#   VITRINE_ALLOWED_HOSTS
#                      more host names the server answers to, comma separated (behind a
#                      proxy of your own)          default none
#   VITRINE_HOME       database, files, secrets    default <this folder>/data
#   VITRINE_BIN_DIR    where `vitrine` is linked   default ~/.local/bin
#   VITRINE_CLASSIFIER_MODEL
#                      model that picks a session's task type, or off
#                                                  default haiku
#   CLAUDE_CONFIG_DIR  Claude Code's folder        default ~/.claude
set -eu

ROOT=$(cd "$(dirname "$0")" && pwd)
CLAUDE_DIR=${CLAUDE_CONFIG_DIR:-$HOME/.claude}
BIN_DIR=${VITRINE_BIN_DIR:-$HOME/.local/bin}
DATA=${VITRINE_HOME:-$ROOT/data}
BINARY=$ROOT/dist/vitrine
STAMP=$ROOT/dist/.built-from
LABEL=com.vitrine.server
PLIST=$HOME/Library/LaunchAgents/$LABEL.plist
UNIT=$HOME/.config/systemd/user/vitrine.service
# The session daemon: the terminals of hosted sessions, in a process of its own so the server can
# restart without ending them.
SLABEL=com.vitrine.sessions
SPLIST=$HOME/Library/LaunchAgents/$SLABEL.plist
SUNIT=$HOME/.config/systemd/user/vitrine-sessions.service
MEMORY=$CLAUDE_DIR/CLAUDE.md
SETTINGS=$CLAUDE_DIR/settings.json
START='<!-- vitrine:start (managed by vitrine/install.sh) -->'
END='<!-- vitrine:end -->'

UNINSTALL=
BUILD=auto
SERVICE=1
SESSIONS=1
RESTART_SESSIONS=
INSTRUCTIONS=1
HOOKS=1
DRY=
for arg in "$@"; do
  case $arg in
    --uninstall) UNINSTALL=1 ;;
    --no-build) BUILD= ;;
    --rebuild) BUILD=always ;;
    --no-service) SERVICE= ;;
    --no-sessions) SESSIONS= ;;
    --restart-sessions) RESTART_SESSIONS=1 ;;
    --no-instructions) INSTRUCTIONS= ;;
    --no-hooks) HOOKS= ;;
    --dry-run) DRY=1 ;;
    -h | --help)
      awk 'NR == 1 { next } /^#/ { sub(/^# ?/, ""); print; next } { exit }' "$0"
      exit 0
      ;;
    *)
      echo "install.sh: unknown option $arg (see ./install.sh --help)" >&2
      exit 2
      ;;
  esac
done

# The machine's Bun (1.3 or newer) runs this script's helpers and `bun install`. The build does not
# use it: scripts/build-bin builds with the Bun package.json pins, which that install fetches, and
# fails when it is missing or another version. The machine's Bun is always started from /, so a
# version manager such as Volta does not hand over to the checkout's own Bun (a devDependency)
# before the install has fetched it.
BUN=$(command -v bun || true)
[ -n "$BUN" ] || { echo "vitrine needs bun: https://bun.sh" >&2; exit 1; }

# One line per change. People read it, and so does the Ansible role (ansible/roles/vitrine).
CHANGES=0
change() {
  CHANGES=$((CHANGES + 1))
  if [ -n "$DRY" ]; then echo "would change: $*"; else echo "changed: $*"; fi
}
# Runs a command, except in a dry run.
apply() { [ -n "$DRY" ] || "$@"; }

# Tells the session daemon its next stop is on purpose, so it resumes nothing by itself when it
# starts again (src/daemon/restart.ts). A stop without this note (the machine shutting down, a
# crash, a kill) counts as forced.
mark_sessions_stop() {
  [ -n "$DRY" ] && return 0
  mkdir -p "$DATA/terminals" 2>/dev/null || return 0
  (umask 077 && printf '{"by":"install","at":%s000}\n' "$(date +%s)" >"$DATA/terminals/stop-intent") 2>/dev/null || true
}

# make_link <target> <link>
make_link() {
  [ -L "$2" ] && [ "$(readlink "$2")" = "$1" ] && return 0
  change "link $2 -> $1"
  apply ln -sfn "$1" "$2"
}

# remove_link <link> <target>: removes the link only when it points at target, so the links
# of another Vitrine folder stay.
remove_link() {
  { [ -L "$1" ] && [ "$(readlink "$1")" = "$2" ]; } || return 0
  change "link $1 removed"
  apply rm -f "$1"
}

# write_file <file> <content>: writes the file when its content differs; true when it did (or
# would).
write_file() {
  [ -f "$1" ] && [ "$(cat "$1")" = "$2" ] && return 1
  change "$1"
  if [ -z "$DRY" ]; then
    mkdir -p "$(dirname "$1")" || exit 1
    printf '%s\n' "$2" > "$1" || exit 1
  fi
}

# block add|remove <what>: the marked block in Claude's instructions.
block() {
  # shellcheck disable=SC2016 # JavaScript, not shell
  out=$(cd / && ACTION=$1 MEMORY=$MEMORY START=$START END=$END BODY=$ROOT/instructions.md DRY=$DRY "$BUN" -e '
    const fs = require("node:fs");
    const { ACTION, MEMORY: path, START: start, END: end, BODY, DRY } = process.env;
    const quote = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const block = new RegExp(`\\n*${quote(start)}[\\s\\S]*?${quote(end)}\\n?`, "g");
    let text = "";
    try {
      text = fs.readFileSync(path, "utf8");
    } catch {}
    const rest = text.replace(block, "\n").replace(/\n+$/, "");
    let next = text;
    if (ACTION === "add") {
      const body = fs.readFileSync(BODY, "utf8").replace(/\n*$/, "\n");
      next = `${rest ? `${rest}\n\n` : ""}${start}\n${body}${end}\n`;
    } else if (text.replace(block, "") !== text) {
      next = rest ? `${rest}\n` : "";
    }
    if (next !== text) {
      if (!DRY) fs.writeFileSync(path, next);
      console.log("changed");
    }
  ')
  [ -z "$out" ] || change "$2"
}

# hooks install|uninstall <what>: Vitrine's hooks in Claude Code's settings.json, through the
# binary (it edits the file in place and keeps a copy before its first change). A settings file
# it cannot read is left alone with a note.
hooks() {
  action=$1
  what=$2
  shift 2
  if [ ! -x "$BINARY" ]; then
    [ "$action" = uninstall ] || change "$what (once built)"
    return 0
  fi
  [ -z "$DRY" ] || set -- --dry-run
  if out=$("$BINARY" hooks "$action" --settings "$SETTINGS" --bin "$BIN_DIR/vitrine" "$@" 2>&1); then
    case $out in changed*) change "$what" ;; esac
  else
    echo "note: Vitrine hooks not changed: $out" >&2
  fi
}

# A hash of everything the build reads, the Bun that builds included (package.json pins it). The
# build is skipped while it matches the one saved after the last build.
fingerprint() (
  cd /
  # shellcheck disable=SC2016 # JavaScript, not shell
  ROOT=$ROOT "$BUN" -e '
    const fs = require("node:fs");
    const { join } = require("node:path");
    const root = process.env.ROOT;
    const hash = new Bun.CryptoHasher("sha256");
    const skip = new Set(["node_modules", "dist", ".DS_Store"]);
    const add = (rel) => {
      const path = join(root, rel);
      if (fs.statSync(path).isDirectory()) {
        for (const name of fs.readdirSync(path).sort()) if (!skip.has(name)) add(join(rel, name));
      } else {
        hash.update(`\0${rel}\0`).update(fs.readFileSync(path));
      }
    };
    for (const rel of ["package.json", "bun.lock", "tsconfig.json", "scripts", "src", "web"]) {
      if (fs.existsSync(join(root, rel))) add(rel);
    }
    console.log(hash.digest("hex"));
  '
)

# PATH for the server: the folders bun, node and ffmpeg were found in at install
# time, then the usual system ones (a service starts with almost none).
service_path() {
  dirs=$BIN_DIR
  for tool in bun node ffmpeg; do
    found=$(command -v "$tool" 2>/dev/null) || continue
    dirs=$dirs:$(dirname "$found")
  done
  printf '%s:/usr/local/bin:/usr/bin:/bin\n' "$dirs"
}

plist() {
  cat <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>$BINARY</string><string>serve</string></array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>VITRINE_ROOT</key><string>$ROOT</string>
    <key>VITRINE_HOME</key><string>$DATA</string>
    <key>CLAUDE_CONFIG_DIR</key><string>$CLAUDE_DIR</string>
    <key>PATH</key><string>$1</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ProcessType</key><string>Background</string>
  <key>StandardOutPath</key><string>$DATA/server.log</string>
  <key>StandardErrorPath</key><string>$DATA/server.log</string>
</dict></plist>
EOF
}

unit() {
  cat <<EOF
[Unit]
Description=Vitrine server

[Service]
ExecStart="$BINARY" serve
Environment="VITRINE_ROOT=$ROOT"
Environment="VITRINE_HOME=$DATA"
Environment="CLAUDE_CONFIG_DIR=$CLAUDE_DIR"
Environment="PATH=$1"
Restart=on-failure
RestartSec=5

[Install]
WantedBy=default.target
EOF
}

# The session daemon's launchd agent. Standard priority, not Background: the terminals and the
# claude processes in them inherit it.
sessions_plist() {
  cat <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$SLABEL</string>
  <key>ProgramArguments</key>
  <array><string>$BINARY</string><string>session</string><string>daemon</string></array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>VITRINE_ROOT</key><string>$ROOT</string>
    <key>VITRINE_HOME</key><string>$DATA</string>
    <key>CLAUDE_CONFIG_DIR</key><string>$CLAUDE_DIR</string>
    <key>PATH</key><string>$1</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ProcessType</key><string>Standard</string>
  <key>ExitTimeOut</key><integer>20</integer>
  <key>StandardOutPath</key><string>$DATA/sessions.log</string>
  <key>StandardErrorPath</key><string>$DATA/sessions.log</string>
</dict></plist>
EOF
}

# KillMode=mixed: a stop sends SIGTERM to the daemon alone, which hangs up its terminals itself
# and marks their sessions sleeping; whatever is left is killed after TimeoutStopSec.
sessions_unit() {
  cat <<EOF
[Unit]
Description=Vitrine session daemon (terminals for Claude Code sessions)

[Service]
ExecStart="$BINARY" session daemon
Environment="VITRINE_ROOT=$ROOT"
Environment="VITRINE_HOME=$DATA"
Environment="CLAUDE_CONFIG_DIR=$CLAUDE_DIR"
Environment="PATH=$1"
Restart=on-failure
RestartSec=5
KillMode=mixed
TimeoutStopSec=20

[Install]
WantedBy=default.target
EOF
}

launchd_loaded() { launchctl print "gui/$(id -u)/${1:-$LABEL}" >/dev/null 2>&1; }

# The running session daemon's protocol; empty when none answers.
daemon_protocol() {
  [ -x "$BINARY" ] || return 0
  VITRINE_HOME=$DATA VITRINE_ROOT=$ROOT CLAUDE_CONFIG_DIR=$CLAUDE_DIR \
    "$BINARY" session daemon --check 2>/dev/null |
    sed -n 's/^running: protocol \([0-9]*\),.*/\1/p'
}

# Why the session daemon must restart, or nothing. Never because the server or the binary changed
# alone: a restart ends every terminal (the sessions come back sleeping).
sessions_restart_reason() {
  if [ -n "$RESTART_SESSIONS" ]; then
    echo "of --restart-sessions"
    return 0
  fi
  running=$(daemon_protocol)
  [ -n "$running" ] && [ -x "$BINARY" ] || return 0
  wanted=$("$BINARY" session daemon --protocol 2>/dev/null || true)
  [ -z "$wanted" ] || [ "$running" = "$wanted" ] || echo "its protocol changed from $running to $wanted"
}

if [ -n "$UNINSTALL" ]; then
  # Only the server of this folder: its unit runs this folder's binary.
  if [ -z "$SERVICE" ]; then
    :
  elif [ "$(uname)" = Darwin ]; then
    if [ -f "$PLIST" ] && grep -qF "<string>$BINARY</string>" "$PLIST"; then
      change "server removed (launchd: $LABEL)"
      if [ -z "$DRY" ]; then
        launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
        rm -f "$PLIST"
      fi
    fi
  elif [ -f "$UNIT" ] && grep -qF "\"$BINARY\"" "$UNIT"; then
    change "server removed (systemd user unit: vitrine.service)"
    if [ -z "$DRY" ]; then
      systemctl --user disable --now vitrine.service 2>/dev/null || true
      rm -f "$UNIT"
      systemctl --user daemon-reload 2>/dev/null || true
    fi
  fi
  if [ -z "$SERVICE" ] || [ -z "$SESSIONS" ]; then
    :
  elif [ "$(uname)" = Darwin ]; then
    if [ -f "$SPLIST" ] && grep -qF "<string>$BINARY</string>" "$SPLIST"; then
      change "session daemon removed (launchd: $SLABEL; its terminals end, the sessions are kept)"
      if [ -z "$DRY" ]; then
        mark_sessions_stop
        launchctl bootout "gui/$(id -u)/$SLABEL" 2>/dev/null || true
        rm -f "$SPLIST"
      fi
    fi
  elif [ -f "$SUNIT" ] && grep -qF "\"$BINARY\"" "$SUNIT"; then
    change "session daemon removed (systemd user unit: vitrine-sessions.service; its terminals end, the sessions are kept)"
    if [ -z "$DRY" ]; then
      mark_sessions_stop
      systemctl --user disable --now vitrine-sessions.service 2>/dev/null || true
      rm -f "$SUNIT"
      systemctl --user daemon-reload 2>/dev/null || true
    fi
  fi
  remove_link "$BIN_DIR/vitrine" "$BINARY"
  remove_link "$ROOT/data" "$DATA"
  for skill in "$ROOT"/skills/*/; do
    skill=${skill%/}
    remove_link "$CLAUDE_DIR/skills/$(basename "$skill")" "$skill"
  done
  [ -z "$INSTRUCTIONS" ] || block remove "Vitrine block removed from $MEMORY"
  [ -z "$HOOKS" ] || hooks uninstall "Vitrine hooks removed from $SETTINGS"
  [ "$CHANGES" -gt 0 ] || echo "nothing to remove"
  echo "data is kept in $DATA"
  exit 0
fi

# packages, the UI (web/dist) and the single binary (dist/vitrine), when the sources changed
BUILT=
if [ -n "$BUILD" ]; then
  want=$(fingerprint)
  if [ "$BUILD" = always ] || [ ! -x "$BINARY" ] || [ ! -f "$ROOT/web/dist/index.html" ] ||
    [ "$(cat "$STAMP" 2>/dev/null)" != "$want" ]; then
    change "build (web/dist, dist/vitrine)"
    if [ -z "$DRY" ]; then
      # build output goes to stderr, so stdout keeps only the lines about changes
      {
        (cd / && "$BUN" install --cwd "$ROOT" --frozen-lockfile)
        (cd / && "$BUN" install --cwd "$ROOT/web" --frozen-lockfile)
        (cd "$ROOT" && scripts/pinned-bun run build)
      } >&2
      printf '%s\n' "$want" > "$STAMP"
    fi
    BUILT=1
  fi
fi
if [ ! -x "$BINARY" ] && { [ -z "$DRY" ] || [ -z "$BUILT" ]; }; then
  echo "$BINARY is missing: run ./install.sh without --no-build" >&2
  exit 1
fi
[ -f "$ROOT/web/dist/index.html" ] || [ -n "$BUILT" ] ||
  echo "note: the UI is not built (web/dist); the board shows a notice until it is" >&2

apply mkdir -p "$BIN_DIR" "$CLAUDE_DIR/skills" "$DATA"

# a data folder elsewhere (VITRINE_HOME): data/ here links to it, so the vitrine command finds it
# without the variable
if [ "$DATA" != "$ROOT/data" ]; then
  if [ -e "$ROOT/data" ] && [ ! -L "$ROOT/data" ]; then
    echo "note: $ROOT/data is a folder, so the vitrine command uses it unless VITRINE_HOME=$DATA is set" >&2
  else
    make_link "$DATA" "$ROOT/data"
  fi
fi

# settings: environment first, then what was saved last time, then defaults
# shellcheck disable=SC2016 # JavaScript, not shell
CONFIG=$(cd / && VITRINE_CONFIG=$DATA/config.json DRY=$DRY "$BUN" -e '
  const fs = require("node:fs");
  const env = process.env;
  let old = null;
  let saved = {};
  try {
    old = fs.readFileSync(env.VITRINE_CONFIG, "utf8");
    saved = JSON.parse(old) ?? {};
  } catch {}
  const config = {
    host: env.VITRINE_HOST || saved.host || "127.0.0.1",
    port: Number(env.VITRINE_PORT || saved.port || 4747),
  };
  const url = env.VITRINE_URL || saved.url;
  if (url) config.url = url;
  const hosts = env.VITRINE_ALLOWED_HOSTS
    ? env.VITRINE_ALLOWED_HOSTS.split(/[\s,]+/).filter(Boolean)
    : saved.allowedHosts;
  if (hosts && hosts.length > 0) config.allowedHosts = hosts;
  const model = env.VITRINE_CLASSIFIER_MODEL || saved.classifierModel;
  if (model) config.classifierModel = model;
  const text = `${JSON.stringify(config, null, 2)}\n`;
  if (text !== old && !env.DRY) fs.writeFileSync(env.VITRINE_CONFIG, text);
  console.log(`${config.host}:${config.port} ${config.url ?? "-"} ${text === old ? "same" : "changed"}`);
')
LISTEN=${CONFIG%% *}
RESTART=$BUILT
if [ "${CONFIG##* }" = changed ]; then
  URL=${CONFIG#* }
  URL=${URL% *}
  [ "$URL" != - ] || URL=
  change "$DATA/config.json (listen on $LISTEN${URL:+, url $URL})"
  RESTART=1
fi

# the command and the skills
make_link "$BINARY" "$BIN_DIR/vitrine"
for skill in "$ROOT"/skills/*/; do
  skill=${skill%/}
  target=$CLAUDE_DIR/skills/$(basename "$skill")
  if [ -e "$target" ] && [ ! -L "$target" ]; then
    echo "skipped $target: it exists and is not a link" >&2
    continue
  fi
  make_link "$skill" "$target"
done

# the block in the global Claude instructions
if [ -n "$INSTRUCTIONS" ]; then
  block add "Vitrine block in $MEMORY"
else
  echo "left $MEMORY alone (--no-instructions)"
fi

# the hooks in Claude Code's settings: the session's card, the task-type classifier, reminders
# to record changes made outside version control; the heavy slot's two while "Coordinate heavy
# commands" is on (vitrine hooks install reads the setting, and takes them out once it is off)
if [ -n "$HOOKS" ]; then
  hooks install "Vitrine hooks in $SETTINGS"
else
  echo "left $SETTINGS alone (--no-hooks)"
fi

# the always-on server: (re)started when its unit, the binary or the settings changed, or when
# it is not running
SERVICE_PATH=$(service_path)
if [ -z "$SERVICE" ]; then
  echo "no server installed (--no-service). Run it with: vitrine serve"
elif [ "$(uname)" = Darwin ]; then
  write_file "$PLIST" "$(plist "$SERVICE_PATH")" && RESTART=1
  launchd_loaded || RESTART=1
  if [ -n "$RESTART" ]; then
    change "server restart (launchd: $LABEL)"
    if [ -z "$DRY" ]; then
      launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
      launchctl bootstrap "gui/$(id -u)" "$PLIST" 2>/dev/null ||
        { sleep 1; launchctl bootstrap "gui/$(id -u)" "$PLIST"; }
    fi
  fi
elif command -v systemctl >/dev/null 2>&1; then
  if write_file "$UNIT" "$(unit "$SERVICE_PATH")"; then
    RESTART=1
    apply systemctl --user daemon-reload
  fi
  if [ "$(systemctl --user is-enabled vitrine.service 2>/dev/null)" != enabled ]; then
    change "server enabled at login (systemd user unit: vitrine.service)"
    [ -n "$DRY" ] || systemctl --user enable vitrine.service >/dev/null 2>&1 || true
  fi
  systemctl --user is-active --quiet vitrine.service 2>/dev/null || RESTART=1
  if [ -n "$RESTART" ]; then
    change "server restart (systemd user unit: vitrine.service)"
    apply systemctl --user restart vitrine.service
  fi
  [ -e "/var/lib/systemd/linger/$(id -un)" ] ||
    echo "to keep it running while logged out: sudo loginctl enable-linger $(id -un)"
else
  echo "no launchd or systemd here. Run the server yourself: vitrine serve"
fi

# The session daemon: (re)started only when its unit changed, it is not running, its protocol
# changed, or with --restart-sessions. A rebuilt binary alone never restarts it: it keeps running
# the code it started with until then.
SRESTART=
if [ -z "$SERVICE" ]; then
  :
elif [ -z "$SESSIONS" ]; then
  echo "no session daemon installed (--no-sessions). Run it with: vitrine session daemon"
elif [ "$(uname)" = Darwin ]; then
  write_file "$SPLIST" "$(sessions_plist "$SERVICE_PATH")" && SRESTART="its launchd agent changed"
  launchd_loaded "$SLABEL" || SRESTART=${SRESTART:-"it was not running"}
  SRESTART=${SRESTART:-$(sessions_restart_reason)}
  if [ -n "$SRESTART" ]; then
    change "session daemon restart (launchd: $SLABEL) because $SRESTART; running sessions end and come back sleeping"
    if [ -z "$DRY" ]; then
      mark_sessions_stop
      launchctl bootout "gui/$(id -u)/$SLABEL" 2>/dev/null || true
      launchctl bootstrap "gui/$(id -u)" "$SPLIST" 2>/dev/null ||
        { sleep 1; launchctl bootstrap "gui/$(id -u)" "$SPLIST"; }
    fi
  fi
elif command -v systemctl >/dev/null 2>&1; then
  if write_file "$SUNIT" "$(sessions_unit "$SERVICE_PATH")"; then
    SRESTART="its systemd unit changed"
    apply systemctl --user daemon-reload
  fi
  if [ "$(systemctl --user is-enabled vitrine-sessions.service 2>/dev/null)" != enabled ]; then
    change "session daemon enabled at login (systemd user unit: vitrine-sessions.service)"
    [ -n "$DRY" ] || systemctl --user enable vitrine-sessions.service >/dev/null 2>&1 || true
  fi
  systemctl --user is-active --quiet vitrine-sessions.service 2>/dev/null ||
    SRESTART=${SRESTART:-"it was not running"}
  SRESTART=${SRESTART:-$(sessions_restart_reason)}
  if [ -n "$SRESTART" ]; then
    change "session daemon restart (systemd user unit: vitrine-sessions.service) because $SRESTART; running sessions end and come back sleeping"
    mark_sessions_stop
    apply systemctl --user restart vitrine-sessions.service
  fi
else
  echo "no launchd or systemd here. Run the session daemon yourself: vitrine session daemon"
fi
if [ -n "$SERVICE" ] && [ -n "$SESSIONS" ] && [ -z "$SRESTART" ] && [ -n "$BUILT" ]; then
  echo "note: the session daemon keeps running the code it started with; ./install.sh --restart-sessions applies the new build (running sessions end and come back sleeping)"
fi

[ "$CHANGES" -gt 0 ] || echo "nothing to change"
case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *) echo "note: $BIN_DIR is not on PATH; add it so agents can call 'vitrine'" ;;
esac
echo "listening on $LISTEN, data in $DATA"
echo "for record and shot, run once: vitrine setup-browser"
[ "$(uname)" = Darwin ] ||
  echo "on Linux, Chromium's system libraries need an admin once: sudo npx playwright install-deps chromium (in $ROOT)"
echo "check the install with: vitrine doctor"
