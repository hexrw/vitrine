#!/bin/sh
# Vitrine installer. Safe to run again after every update or move.
#
#   ./install.sh                 install packages, build the UI and the vitrine binary,
#                                link the command and skills, add the Claude
#                                instructions, start the always-on server
#   ./install.sh --no-build      the same with what is already built (dist/, web/dist/)
#   ./install.sh --no-service    everything except the server
#   ./install.sh --no-instructions
#                                leave ~/.claude/CLAUDE.md alone (no Vitrine block
#                                written or updated)
#   ./install.sh --uninstall     remove the links, the instructions and the server
#                                (data is kept)
#
# Settings (environment, remembered in data/config.json):
#   VITRINE_HOST  address to listen on    default 127.0.0.1
#   VITRINE_PORT  port                    default 4747
#   VITRINE_URL   address you browse to   default http://localhost:<port>
set -eu

ROOT=$(cd "$(dirname "$0")" && pwd)
CLAUDE_DIR=${CLAUDE_CONFIG_DIR:-$HOME/.claude}
BIN_DIR=${VITRINE_BIN_DIR:-$HOME/.local/bin}
DATA=${VITRINE_HOME:-$ROOT/data}
BINARY=$ROOT/dist/vitrine
LABEL=com.vitrine.server
PLIST=$HOME/Library/LaunchAgents/$LABEL.plist
UNIT=$HOME/.config/systemd/user/vitrine.service
MEMORY=$CLAUDE_DIR/CLAUDE.md
START='<!-- vitrine:start (managed by vitrine/install.sh) -->'
END='<!-- vitrine:end -->'

UNINSTALL=
BUILD=1
SERVICE=1
INSTRUCTIONS=1
for arg in "$@"; do
  case $arg in
    --uninstall) UNINSTALL=1 ;;
    --no-build) BUILD= ;;
    --no-service) SERVICE= ;;
    --no-instructions) INSTRUCTIONS= ;;
    -h | --help)
      sed -n '2,18p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "install.sh: unknown option $arg (see ./install.sh --help)" >&2
      exit 2
      ;;
  esac
done

BUN=$(command -v bun || true)
[ -n "$BUN" ] || { echo "vitrine needs bun: https://bun.sh" >&2; exit 1; }

strip_block() {
  [ -f "$MEMORY" ] || return 0
  MEMORY=$MEMORY START=$START END=$END "$BUN" -e '
    const fs = require("node:fs");
    const { MEMORY: path, START: start, END: end } = process.env;
    const quote = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const block = new RegExp(`\\n*${quote(start)}[\\s\\S]*?${quote(end)}\\n?`, "g");
    const text = fs.readFileSync(path, "utf8");
    const next = text.replace(block, "\n");
    if (next !== text) fs.writeFileSync(path, `${next.replace(/\n+$/, "")}\n`);
  '
}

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

stop_service() {
  if [ "$(uname)" = Darwin ]; then
    launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
  elif command -v systemctl >/dev/null 2>&1; then
    systemctl --user disable --now vitrine.service 2>/dev/null || true
  fi
}

if [ -n "$UNINSTALL" ]; then
  stop_service
  rm -f "$PLIST" "$UNIT" "$BIN_DIR/vitrine"
  for skill in "$ROOT"/skills/*/; do rm -f "$CLAUDE_DIR/skills/$(basename "$skill")"; done
  strip_block
  echo "vitrine removed. Data is still in $DATA"
  exit 0
fi

# packages, the UI (web/dist) and the single binary (dist/vitrine)
if [ -n "$BUILD" ]; then
  (cd "$ROOT" && "$BUN" install --frozen-lockfile)
  (cd "$ROOT/web" && "$BUN" install --frozen-lockfile)
  (cd "$ROOT" && "$BUN" run build)
fi
[ -x "$BINARY" ] || { echo "$BINARY is missing: run ./install.sh without --no-build" >&2; exit 1; }
[ -f "$ROOT/web/dist/index.html" ] ||
  echo "note: the UI is not built (web/dist); the board shows a notice until it is" >&2

mkdir -p "$BIN_DIR" "$CLAUDE_DIR/skills" "$DATA"

# settings: environment first, then what was saved last time, then defaults
LISTEN=$(VITRINE_CONFIG=$DATA/config.json "$BUN" -e '
  const fs = require("node:fs");
  const env = process.env;
  let saved = {};
  try {
    saved = JSON.parse(fs.readFileSync(env.VITRINE_CONFIG, "utf8")) ?? {};
  } catch {}
  const config = {
    host: env.VITRINE_HOST || saved.host || "127.0.0.1",
    port: Number(env.VITRINE_PORT || saved.port || 4747),
  };
  const url = env.VITRINE_URL || saved.url;
  if (url) config.url = url;
  fs.writeFileSync(env.VITRINE_CONFIG, `${JSON.stringify(config, null, 2)}\n`);
  console.log(`${config.host}:${config.port}`);
')

# the command and the skills
ln -sfn "$BINARY" "$BIN_DIR/vitrine"
for skill in "$ROOT"/skills/*/; do
  skill=${skill%/}
  target=$CLAUDE_DIR/skills/$(basename "$skill")
  if [ -e "$target" ] && [ ! -L "$target" ]; then
    echo "skipped $target: it exists and is not a link" >&2
    continue
  fi
  ln -sfn "$skill" "$target"
done

# the block in the global Claude instructions
if [ -n "$INSTRUCTIONS" ]; then
  strip_block
  {
    [ -s "$MEMORY" ] && printf '\n'
    printf '%s\n' "$START"
    cat "$ROOT/instructions.md"
    printf '%s\n' "$END"
  } >> "$MEMORY"
else
  echo "left $MEMORY alone (--no-instructions)"
fi

# the always-on server
SERVICE_PATH=$(service_path)
if [ -z "$SERVICE" ]; then
  echo "vitrine installed without the server. Run it with: vitrine serve"
elif [ "$(uname)" = Darwin ]; then
  mkdir -p "$(dirname "$PLIST")"
  cat > "$PLIST" <<EOF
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
    <key>PATH</key><string>$SERVICE_PATH</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ProcessType</key><string>Background</string>
  <key>StandardOutPath</key><string>$DATA/server.log</string>
  <key>StandardErrorPath</key><string>$DATA/server.log</string>
</dict></plist>
EOF
  stop_service
  launchctl bootstrap "gui/$(id -u)" "$PLIST" 2>/dev/null ||
    { sleep 1; launchctl bootstrap "gui/$(id -u)" "$PLIST"; }
  echo "vitrine server started (launchd: $LABEL)"
elif command -v systemctl >/dev/null 2>&1; then
  mkdir -p "$(dirname "$UNIT")"
  cat > "$UNIT" <<EOF
[Unit]
Description=Vitrine server

[Service]
ExecStart="$BINARY" serve
Environment="VITRINE_ROOT=$ROOT"
Environment="VITRINE_HOME=$DATA"
Environment="PATH=$SERVICE_PATH"
Restart=on-failure
RestartSec=5

[Install]
WantedBy=default.target
EOF
  systemctl --user daemon-reload
  systemctl --user enable vitrine.service >/dev/null 2>&1 || true
  systemctl --user restart vitrine.service
  echo "vitrine server started (systemd user unit: vitrine.service)"
  echo "to keep it running while logged out: sudo loginctl enable-linger $(id -un)"
else
  echo "no launchd or systemd here. Run the server yourself: vitrine serve"
fi

case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *) echo "note: $BIN_DIR is not on PATH; add it so agents can call 'vitrine'" ;;
esac
echo "listening on $LISTEN, data in $DATA"
echo "for record and shot, run once: vitrine setup-browser"
[ "$(uname)" = Darwin ] ||
  echo "on Linux, Chromium's system libraries need an admin once: sudo npx playwright install-deps chromium (in $ROOT)"
echo "check the install with: vitrine doctor"
