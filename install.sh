#!/bin/sh
# Vitrine installer. Safe to run again after every update or move.
#
#   ./install.sh                 link the command and skills, add the Claude
#                                instructions, start the always-on server
#   ./install.sh --no-service    everything except the server
#   ./install.sh --uninstall     remove all of the above (data is kept)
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
LABEL=com.vitrine.server
PLIST=$HOME/Library/LaunchAgents/$LABEL.plist
UNIT=$HOME/.config/systemd/user/vitrine.service
MEMORY=$CLAUDE_DIR/CLAUDE.md
START='<!-- vitrine:start (managed by vitrine/install.sh) -->'
END='<!-- vitrine:end -->'
MODE=${1:-install}

PYTHON=$(command -v python3 || true)
[ -x /usr/bin/python3 ] && PYTHON=/usr/bin/python3
[ -n "$PYTHON" ] || { echo "vitrine needs python3" >&2; exit 1; }

strip_block() {
  [ -f "$MEMORY" ] || return 0
  "$PYTHON" - "$MEMORY" "$START" "$END" <<'PY'
import re, sys
path, start, end = sys.argv[1:4]
text = open(path).read()
new = re.sub(r"\n*" + re.escape(start) + r".*?" + re.escape(end) + r"\n?", "\n", text, flags=re.S)
if new != text:
    open(path, "w").write(new.rstrip("\n") + "\n")
PY
}

stop_service() {
  if [ "$(uname)" = Darwin ]; then
    launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
  elif command -v systemctl >/dev/null 2>&1; then
    systemctl --user disable --now vitrine.service 2>/dev/null || true
  fi
}

if [ "$MODE" = --uninstall ]; then
  stop_service
  rm -f "$PLIST" "$UNIT" "$BIN_DIR/vitrine"
  for skill in "$ROOT"/skills/*/; do rm -f "$CLAUDE_DIR/skills/$(basename "$skill")"; done
  strip_block
  echo "vitrine removed. Data is still in $DATA"
  exit 0
fi

mkdir -p "$BIN_DIR" "$CLAUDE_DIR/skills" "$DATA"

# settings: environment first, then what was saved last time, then defaults
"$PYTHON" - "$DATA/config.json" <<'PY'
import json, os, sys
path = sys.argv[1]
try:
    saved = json.load(open(path))
except (OSError, ValueError):
    saved = {}
host = os.environ.get("VITRINE_HOST") or saved.get("host") or "127.0.0.1"
port = int(os.environ.get("VITRINE_PORT") or saved.get("port") or 4747)
url = os.environ.get("VITRINE_URL") or saved.get("url")
config = {"host": host, "port": port}
if url:
    config["url"] = url
json.dump(config, open(path, "w"), indent=2)
PY
HOST=$("$PYTHON" -c "import json,sys;print(json.load(open(sys.argv[1]))['host'])" "$DATA/config.json")
PORT=$("$PYTHON" -c "import json,sys;print(json.load(open(sys.argv[1]))['port'])" "$DATA/config.json")

# the command and the skills
ln -sfn "$ROOT/bin/vitrine" "$BIN_DIR/vitrine"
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
strip_block
{
  [ -s "$MEMORY" ] && printf '\n'
  printf '%s\n' "$START"
  cat "$ROOT/instructions.md"
  printf '%s\n' "$END"
} >> "$MEMORY"

# the always-on server
if [ "$MODE" = --no-service ]; then
  echo "vitrine installed without the server. Run it with: vitrine serve"
elif [ "$(uname)" = Darwin ]; then
  mkdir -p "$(dirname "$PLIST")"
  cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>$PYTHON</string><string>$ROOT/bin/vitrine</string><string>serve</string></array>
  <key>EnvironmentVariables</key>
  <dict><key>VITRINE_HOME</key><string>$DATA</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ProcessType</key><string>Background</string>
  <key>StandardOutPath</key><string>$DATA/server.log</string>
  <key>StandardErrorPath</key><string>$DATA/server.log</string>
</dict></plist>
EOF
  stop_service
  launchctl bootstrap "gui/$(id -u)" "$PLIST"
  echo "vitrine server started (launchd: $LABEL)"
elif command -v systemctl >/dev/null 2>&1; then
  mkdir -p "$(dirname "$UNIT")"
  cat > "$UNIT" <<EOF
[Unit]
Description=Vitrine server

[Service]
ExecStart=$PYTHON $ROOT/bin/vitrine serve
Environment=VITRINE_HOME=$DATA
Restart=always
RestartSec=2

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
echo "listening on $HOST:$PORT, data in $DATA"
echo "check the install with: vitrine doctor"
