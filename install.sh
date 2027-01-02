#!/bin/sh
# Vitrine installer. Safe to run again: it changes only what differs from what it wants, and
# prints one "changed: ..." line per change ("would change: ..." with --dry-run).
#
# Before it writes anything outside this folder, it lists what it is about to write there (an
# update lists only what changes) and asks "Continue? [y/N]". It asks nothing when nothing there
# changes; without a terminal to ask on it stops (exit 2) unless given --yes. The build, inside
# this folder, comes first, and before it, when the update moves the database to a newer schema, a
# copy of the database in data/backups/ (the last three are kept). A copy that fails stops the
# update before the build and the restart.
#
# At the end it waits up to 15 seconds for the server to answer, and stops with exit 3 and the
# commonest causes when it does not.
#
#   ./install.sh                 build when the sources changed since the last build (packages,
#                                the UI and the vitrine binary), link the command and skills,
#                                add the hooks, which tell sessions of Vitrine, and take out of
#                                ~/.claude/CLAUDE.md the block an older version wrote there, run
#                                the always-on server
#   ./install.sh --no-build      use what is already built (dist/, web/dist/)
#   ./install.sh --rebuild       build even when the sources did not change
#   ./install.sh --no-service    everything except the server and the session daemon
#   ./install.sh --no-sessions   everything except the session daemon
#   ./install.sh --restart-sessions
#                                restart the session daemon even when nothing requires it, so
#                                it runs the newly built code (running sessions end and come
#                                back sleeping)
#   ./install.sh --no-instructions
#                                tell sessions nothing when they start, now and after updates:
#                                turns the setting "Instructions for Claude" off and takes out
#                                a block an older version wrote in ~/.claude/CLAUDE.md (with
#                                --uninstall: leaves the block that is there)
#   ./install.sh --no-hooks      leave ~/.claude/settings.json alone (no Vitrine hooks
#                                added, updated or removed), nor the block of an older version
#                                in ~/.claude/CLAUDE.md: without the hooks sessions read it there
#   ./install.sh --desktop       the desktop app too: a window of its own for the page, built here
#                                with Rust (docs/desktop.md); kept for the next updates, which build
#                                it again only when desktop/ or the version changed
#   ./install.sh --dry-run       change nothing, print what would change (asks nothing)
#   ./install.sh --plan          the same, and first which kind of install this is: a checkout at a
#                                commit, or a release with its version
#   ./install.sh --yes           go ahead without asking (also VITRINE_INSTALL_YES=1)
#   ./install.sh --uninstall     remove the links, the instructions, the hooks, the ask_owner
#                                tool, the server and the session daemon of this folder, the
#                                settings copy the install made and the desktop app with its
#                                settings, and turn remote access off when it is on (data is
#                                kept); asks first too
#
# The task-type classifier runs a small model on your own Claude login (claude -p) for each
# session's first prompts; the setting "Task-type classifier" (Settings, Sessions; vitrine settings
# set classifier off) turns it off, and VITRINE_CLASSIFIER_MODEL=off keeps it off whatever it says.
#
# In a release (an archive from the repository's releases page, unpacked by get.sh into
# ~/.vitrine/versions/<version>; a file .release beside this script says so) there is nothing to
# build: the program is there, and it is also the Bun that runs this script's helpers, so neither
# Bun nor git is needed. The command, the skills and the services point at ~/.vitrine/current, a
# link to the version in use, so an update moves that link and leaves them as they are. The data is
# in ~/.vitrine/data. --rebuild and --desktop need a checkout.
#
# Settings (environment; host, port, url, the allowed hosts and the classifier model are
# remembered in data/config.json):
#   VITRINE_HOST       address to listen on        default 127.0.0.1
#   VITRINE_PORT       port                        default 4747
#   VITRINE_URL        address you browse to       default http://localhost:<port>
#   VITRINE_ALLOWED_HOSTS
#                      more host names the server answers to, comma separated (behind a
#                      proxy of your own)          default none
#   VITRINE_HOME       database, files, secrets    default <this folder>/data, and
#                                                  ~/.vitrine/data for a release
#   VITRINE_BIN_DIR    where `vitrine` is linked   default ~/.local/bin
#   VITRINE_CLASSIFIER_MODEL
#                      model that picks a session's task type, or off
#                                                  default haiku
#   CLAUDE_CONFIG_DIR  Claude Code's folder        default ~/.claude
#   XDG_CONFIG_HOME    where systemd/user/ with the units is (Linux)
#                                                  default ~/.config

# shellcheck disable=SC2030,SC2031 # plan_of runs the steps with PLAN and DRY set in a subshell
set -eu

ROOT=$(cd "$(dirname "$0")" && pwd)
CLAUDE_DIR=${CLAUDE_CONFIG_DIR:-$HOME/.claude}
BIN_DIR=${VITRINE_BIN_DIR:-$HOME/.local/bin}
# ROOT is the folder this script's own files are in, AT the one everything outside is pointed at, and
# OWN what the messages call Vitrine's own folder: one and the same in a checkout. In a release under
# ~/.vitrine/versions, AT is the link ~/.vitrine/current, which setup moves to ROOT.
AT=$ROOT
OWN=$ROOT
DATA=${VITRINE_HOME:-$ROOT/data}
# release <key>: what the release's own file says of it; empty in a checkout.
release() { sed -n "s/^$1=//p" "$ROOT/.release" 2>/dev/null | head -n 1; }
RELEASE=
if [ -f "$ROOT/.release" ]; then
  ROOT=$(cd "$ROOT" && pwd -P)
  AT=$ROOT
  OWN=$ROOT
  RELEASE=$(release version)
  [ -n "$RELEASE" ] || { echo "install.sh: $ROOT/.release names no version: download the release again" >&2; exit 1; }
  VERSIONS=$(dirname "$ROOT")
  if [ "$(basename "$VERSIONS")" = versions ]; then
    OWN=$(dirname "$VERSIONS")
    AT=$OWN/current
    if [ -e "$AT" ] && [ ! -L "$AT" ]; then
      echo "install.sh: $AT is not a link, which Vitrine keeps there: move it away, then run this again" >&2
      exit 1
    fi
  fi
  # The data folder of the version before, wherever VITRINE_HOME put it then, else the usual one.
  DATA=${VITRINE_HOME:-$(readlink "$AT/data" 2>/dev/null || echo "$HOME/.vitrine/data")}
fi
# How this script is run again, as the messages say it.
AGAIN=./install.sh
HAND=./install.sh
if [ -n "$RELEASE" ]; then
  AGAIN=$AT/install.sh
  HAND=$ROOT/install.sh # before the link leads here
fi
# BINARY is run here; LINKED is the same file by the path that is written outside.
BINARY=$ROOT/dist/vitrine
LINKED=$AT/dist/vitrine
STAMP=$ROOT/dist/.built-from
LABEL=com.vitrine.server
PLIST=$HOME/Library/LaunchAgents/$LABEL.plist
# The person's systemd units (Linux). OWN_UNITS is where they are without XDG_CONFIG_HOME, and where
# an install from before it was honoured wrote them.
OWN_UNITS=$HOME/.config/systemd/user
case ${XDG_CONFIG_HOME:-} in
  /*) UNITS=${XDG_CONFIG_HOME%/}/systemd/user ;;
  *) UNITS=$OWN_UNITS ;;
esac
UNIT=$UNITS/vitrine.service
# The session daemon: the terminals of hosted sessions, in a process of its own so the server can
# restart without ending them.
SLABEL=com.vitrine.sessions
SPLIST=$HOME/Library/LaunchAgents/$SLABEL.plist
SUNIT=$UNITS/vitrine-sessions.service
MEMORY=$CLAUDE_DIR/CLAUDE.md
SETTINGS=$CLAUDE_DIR/settings.json

UNINSTALL=
BUILD=auto
SERVICE=1
SESSIONS=1
RESTART_SESSIONS=
INSTRUCTIONS=1
HOOKS=1
DESKTOP=
DRY=
SHOW_KIND=
# Set while the steps run only to list what they would write outside this folder.
PLAN=
YES=
[ "${VITRINE_INSTALL_YES:-}" != 1 ] || YES=1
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
    --desktop) DESKTOP=1 ;;
    --dry-run) DRY=1 ;;
    --plan)
      DRY=1
      SHOW_KIND=1
      ;;
    --yes) YES=1 ;;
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

# --plan: which kind of install this is.
if [ -n "$SHOW_KIND" ]; then
  if [ -n "$RELEASE" ]; then
    echo "this is a release: $RELEASE for $(release platform), in $ROOT; nothing is built"
  elif at=$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null); then
    echo "this is a checkout at $at, in $ROOT; the program is built here"
  else
    echo "this is a folder with the sources and no git, $ROOT; the program is built here"
  fi
fi
if [ -n "$RELEASE" ]; then
  if [ "$BUILD" = always ] || [ -n "$DESKTOP" ]; then
    echo "install.sh: a release has no sources, so it builds nothing: --rebuild and --desktop need a clone of https://github.com/hexrw/vitrine" >&2
    exit 2
  fi
  BUILD=
  # The command of another install here, such as a clone's: this one would take its place with data
  # of its own, and the person would look for their sessions.
  other=$(readlink "$BIN_DIR/vitrine" 2>/dev/null) || other=
  case $other in
    '' | "$LINKED" | "$OWN"/*) ;;
    *)
      if [ -z "$UNINSTALL" ] && [ -x "$other" ]; then
        echo "install.sh: Vitrine is installed here already, from ${other%/dist/vitrine}: update it there with vitrine update. A release beside it would start with no sessions. Nothing was changed." >&2
        exit 1
      fi
      ;;
  esac
fi

# The machine's Bun (1.3 or newer) runs this script's helpers and `bun install`. The build does not
# use it: scripts/build-bin builds with the Bun package.json pins, which that install fetches, and
# fails when it is missing or another version. The machine's Bun is always started from /, so a
# version manager such as Volta does not hand over to the checkout's own Bun (a devDependency)
# before the install has fetched it. In a release the program itself is that Bun: with
# BUN_BE_BUN=1 (AS_BUN) a program Bun compiled runs as Bun.
AS_BUN=
if [ -n "$RELEASE" ]; then
  BUN=$BINARY
  AS_BUN=1
  if ! out=$("$BINARY" --version 2>&1); then
    echo "install.sh: the program of this release does not start here (${out:-no message}). It is for $(release platform), and needs macOS 13 or newer, or a Linux with glibc" >&2
    exit 1
  fi
else
  BUN=$(command -v bun || true)
fi
[ -n "$BUN" ] || { echo "vitrine needs bun: https://bun.sh" >&2; exit 1; }

# What runs the two services: launchd on macOS, systemd where this user's own service manager
# answers, else none, with NO_SERVICE saying why. Asked before anything is written: systemctl alone
# is not enough, since in a container, over some SSH logins and on an old WSL it is there with no
# user session behind it, and its first command would stop the install half-way.
NO_SERVICE="no launchd or systemd here"
if [ "$(uname)" = Darwin ]; then
  MANAGER=launchd
elif ! command -v systemctl >/dev/null 2>&1; then
  MANAGER=none
elif systemctl --user show-environment >/dev/null 2>&1; then
  MANAGER=systemd
else
  MANAGER=none
  NO_SERVICE="systemd is here, but your user's service manager does not answer (systemctl --user show-environment), as in a container or a login without a session"
fi

# One line per change. People read it, and so does the Ansible role (ansible/roles/vitrine).
# change <what> [<what, for the plan>]: while planning, a "plan: " line in plain words instead.
CHANGES=0
change() {
  CHANGES=$((CHANGES + 1))
  if [ -n "$PLAN" ]; then
    echo "plan: ${2:-$1}"
  elif [ -n "$DRY" ]; then
    echo "would change: $1"
  else
    echo "changed: $1"
  fi
}
# A change that writes nothing outside this folder (a restart): never in the plan, except the
# session daemon's restart while it runs (sessions_restart_plan).
run_change() { [ -n "$PLAN" ] || change "$1"; }
# sessions_restart_plan <why> <running|stopped>: in the plan, the session daemon's restart when one
# runs now, since the restart ends every terminal it runs; the person sees it before answering.
sessions_restart_plan() {
  [ -n "$PLAN" ] && [ "$2" = running ] || return 0
  echo "plan: restart the session daemon because $1: the sessions running in it end and come back sleeping"
}
# sessions_change <its service> <why> <running|stopped>: the change line for the same. One that does
# not run, as on a first install, only starts: there is no session to end.
sessions_change() {
  if [ "$3" = running ]; then
    run_change "session daemon restart ($1) because $2; running sessions end and come back sleeping"
  else
    run_change "session daemon start ($1)"
  fi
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

# make_link <target> <link> [<what, for the plan>]
make_link() {
  [ -L "$2" ] && [ "$(readlink "$2")" = "$1" ] && return 0
  change "link $2 -> $1" "${3:-link $2 -> $1}"
  apply ln -sfn "$1" "$2"
}

# remove_link <link> <target>: removes the link only when it points at target, so the links
# of another Vitrine folder stay.
remove_link() {
  { [ -L "$1" ] && [ "$(readlink "$1")" = "$2" ]; } || return 0
  change "link $1 removed" "remove the link $1"
  apply rm -f "$1"
}

# write_file <file> <content> [<what, for the plan>]: writes the file when its content differs;
# true when it did (or would).
write_file() {
  [ -f "$1" ] && [ "$(cat "$1")" = "$2" ] && return 1
  change "$1" "${3:-$1}"
  if [ -z "$DRY" ]; then
    mkdir -p "$(dirname "$1")" || exit 1
    printf '%s\n' "$2" > "$1" || exit 1
  fi
}

# hand_run <serve|session daemon>: the processes of this folder's vitrine that run it, one after the
# other, on Linux (from /proc; nothing elsewhere). Where no service manager runs the two, the person
# starts them, and only the person can stop them. A build puts a new file in the place of the one
# they started from, which /proc then calls deleted.
hand_run() {
  found=
  for exe in /proc/[0-9]*/exe; do
    case $(readlink "$exe" 2>/dev/null) in
      "$LINKED" | "$LINKED (deleted)") ;;
      "$OWN"/versions/*/dist/vitrine*) [ -n "$RELEASE" ] || continue ;;
      *) continue ;;
    esac
    ran=$({ tr '\0' ' ' <"${exe%/exe}/cmdline"; } 2>/dev/null) || continue
    case $ran in *" $1 "*) ;; *) continue ;; esac
    pid=${exe%/exe}
    found="${found:+$found }${pid#/proc/}"
  done
  echo "$found"
}

# setting <key> <otherwise>: a setting of this install's store; <otherwise> without a store or a
# built command yet, or when the command does not know it.
setting() {
  if [ -x "$BINARY" ] && [ -f "$DATA/vitrine.db" ]; then
    VITRINE_HOME=$DATA "$BINARY" settings get "$1" 2>/dev/null || echo "$2"
  else
    echo "$2"
  fi
}

# What an older install wrote into Claude's instructions: a marked block, which the hooks carry now.
# block look|remove [copy]: prints none, whole or changed (markers somebody edited: left alone), and
# with remove takes a whole one out, and nothing else in the file; copy: keeps the file as it was
# beside it first (src/hooks/instructions.ts).
block() {
  # shellcheck disable=SC2016 # JavaScript, not shell
  (cd / && BUN_BE_BUN=$AS_BUN MEMORY=$MEMORY ROOT=$ROOT DO=$1 COPY=${2:-} DRY=$DRY "$BUN" -e '
    const { MEMORY, ROOT, DO, COPY, DRY } = process.env;
    const { blockIn, takeOutBlock } = require(`${ROOT}/src/hooks/instructions.ts`);
    const edit = { copy: COPY === "copy", dryRun: DRY !== "" };
    console.log(DO === "remove" ? takeOutBlock(MEMORY, edit).state : blockIn(MEMORY));
  ')
}
# remove_block <what> [copy]: takes the block out, with a line that says so.
remove_block() {
  case $(block remove "${2:-}") in
    whole) change "$1" "remove the Vitrine block from $MEMORY, and nothing else in it${2:+ (a copy of the file is kept beside it)}" ;;
    changed) hand_block ;;
  esac
}
# Of a block whose markers are no longer as they were written nobody can say where it ends.
hand_block() {
  if [ -n "$PLAN" ]; then
    echo "plan: leave $MEMORY alone: the markers of the Vitrine block in it were changed by hand"
  else
    echo "note: $MEMORY is left alone: the markers of the Vitrine block in it were changed by hand. Take out by hand what is left of it" >&2
  fi
}

# What the hooks install does with an old block, before it can be asked: a plan and a dry run come
# before the build, and the command that is there may be an older one.
block_plan() {
  [ ! -e "$DATA/instructions/as-block" ] || return 0
  case $(block look) in
    whole) change "the Vitrine block taken out of $MEMORY" \
      "take the Vitrine block out of $MEMORY, and nothing else in it, once the hooks answer: they tell sessions the same when they start (a copy of the file is kept beside it)" ;;
    changed) hand_block ;;
  esac
}

# --no-hooks: nothing carries the instructions into a session but a block that is there.
without_hooks() {
  echo "left $SETTINGS alone (--no-hooks)"
  if [ "$(block look)" != none ]; then
    echo "kept the Vitrine block in $MEMORY: without the hooks sessions read their instructions there"
  elif [ -n "$INSTRUCTIONS" ]; then
    echo "sessions are told nothing of Vitrine unless its hooks are installed (vitrine hooks install), or the text is in $MEMORY (vitrine instructions --as-block)"
  fi
}

# --no-instructions: no block, and the setting "Instructions for Claude" off in this install's
# store, so that the hooks tell no session anything, now and after an update without the flag. Set
# inside a Claude Code session it is refused (only the owner changes it), which is said and stops
# nothing.
no_instructions() {
  remove_block "Vitrine block removed from $MEMORY (--no-instructions)" copy
  [ -x "$BINARY" ] || return 0
  [ "$(setting instructions full)" != off ] || return 0
  if [ -n "$DRY" ]; then
    run_change "the setting \"Instructions for Claude\": off (--no-instructions)"
  elif out=$(VITRINE_HOME=$DATA "$BINARY" settings set instructions off 2>&1); then
    run_change "the setting \"Instructions for Claude\": off (--no-instructions)"
  else
    echo "note: the setting \"Instructions for Claude\" is not off, so the hooks still tell sessions what it says: $out" >&2
  fi
}

# hooks install|uninstall <what>: Vitrine's hooks in Claude Code's settings.json, through the
# binary (it edits the file in place and keeps a copy before its first change). A settings file
# it cannot read is left alone with a note.
hooks() {
  action=$1
  what=$2
  shift 2
  if [ ! -x "$BINARY" ]; then
    [ "$action" = uninstall ] ||
      change "$what (once built)" "Vitrine's hooks and allow rules in $SETTINGS (listed once built)"
    return 0
  fi
  # The plan comes from the binary, which reads the same lists it writes (src/hooks/settings.ts).
  # A settings file it cannot read is left alone, so it is not in the plan (the run says why).
  if [ -n "$PLAN" ]; then
    out=$("$BINARY" hooks "$action" --plan --settings "$SETTINGS" --bin "$BIN_DIR/vitrine" 2>/dev/null) || out=
    # The old block has a line of its own (block_plan).
    out=$(printf '%s\n' "$out" | sed '/^instructions/d')
    [ -z "$out" ] || {
      echo "plan: in Claude Code's settings ($SETTINGS) and its user-scope MCP servers:"
      printf '%s\n' "$out" | sed 's/^/plan:   /'
    }
    return 0
  fi
  [ -z "$DRY" ] || set -- --dry-run
  if out=$("$BINARY" hooks "$action" --settings "$SETTINGS" --bin "$BIN_DIR/vitrine" "$@" 2>&1); then
    if printf '%s\n' "$out" | grep -q '^changed'; then change "$what"; fi
    # The ask_owner tool goes in through the claude command: said when that could not be done.
    printf '%s\n' "$out" | sed -n 's/^vitrine: \(ask_owner not \)/note: \1/p' >&2
    # The block an older version wrote, which goes once the hooks answer, or why it stays.
    if [ -z "$DRY" ]; then
      block_out=$(printf '%s\n' "$out" | sed -n 's/^instructions: //p')
      [ -z "$block_out" ] || change "$block_out"
      printf '%s\n' "$out" | sed -n 's/^instructions kept: /note: /p' >&2
    fi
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

# fit_for_service <folder>: whether the services may look for programs there: a folder that exists,
# that not everybody can write to, itself or one above it (as in /tmp; up to the home folder, for one
# inside it), and that is not in this login's own temporary folder.
fit_for_service() {
  case $1 in
    *[:%\"\\]*) return 1 ;; # would mean something else in PATH or in a unit
    /*) ;;
    *) return 1 ;;
  esac
  [ -d "$1" ] || return 1
  own_tmp=${TMPDIR:-}
  at=$1
  while :; do
    # the ninth letter of drwxr-xr-x: others may write
    case $(ls -ldL "$at" 2>/dev/null) in ????????w*) return 1 ;; esac
    if [ "$at" = "$HOME" ] || [ "$at" = / ]; then return 0; fi
    if [ "$at" = "${own_tmp%/}" ]; then return 1; fi
    at=$(dirname "$at")
  done
}

# add_service_dir <folder>: on the services' PATH (dirs), once, when it is fit for it.
add_service_dir() {
  case ":$dirs:/usr/local/bin:/usr/bin:/bin:" in *":$1:"*) return 0 ;; esac
  if fit_for_service "$1"; then dirs=$dirs:$1; fi
}

# PATH for the services, which start with almost none: the folders their tools were found in at
# install time, then the usual system ones. Never this shell's whole PATH, which may hold a session's
# temporary folders. On Linux also the folders people install programs into (snap, Linuxbrew, their
# own), and more tools are looked for; a tool's folder is written as it is on disk, since a version
# manager may put a link there that ends with the shell. A Mac's list stays as it was: another PATH
# there restarts the session daemon, which ends the sessions in it.
service_path() {
  dirs=$BIN_DIR
  if [ "$(uname)" = Darwin ]; then
    for tool in bun node ffmpeg; do
      found=$(command -v "$tool" 2>/dev/null) || continue
      dirs=$dirs:$(dirname "$found")
    done
  else
    for tool in bun node ffmpeg gh glab claude; do
      found=$(command -v "$tool" 2>/dev/null) || continue
      case $found in /*) ;; *) continue ;; esac
      folder=$(cd "$(dirname "$found")" 2>/dev/null && pwd -P) || continue
      add_service_dir "$folder"
    done
    for folder in /snap/bin /home/linuxbrew/.linuxbrew/bin "$HOME/.linuxbrew/bin" \
      "$HOME/.local/bin" "$HOME/.cargo/bin" "$HOME/.bun/bin"; do
      add_service_dir "$folder"
    done
  fi
  printf '%s:/usr/local/bin:/usr/bin:/bin\n' "$dirs"
}

# The server's launchd agent. Standard priority, like the session daemon's: under Background a busy
# machine gave the server no CPU, so it did not answer for minutes and requests were lost.
plist() {
  cat <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>$LINKED</string><string>serve</string></array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>VITRINE_ROOT</key><string>$AT</string>
    <key>VITRINE_HOME</key><string>$DATA</string>
    <key>CLAUDE_CONFIG_DIR</key><string>$CLAUDE_DIR</string>
    <key>PATH</key><string>$1</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ProcessType</key><string>Standard</string>
  <key>StandardOutPath</key><string>$DATA/server.log</string>
  <key>StandardErrorPath</key><string>$DATA/server.log</string>
</dict></plist>
EOF
}

# The server's systemd user unit, at the user manager's normal priority (no Nice=, no idle
# scheduling), as the launchd agent above.
unit() {
  cat <<EOF
[Unit]
Description=Vitrine server

[Service]
ExecStart="$LINKED" serve
Environment="VITRINE_ROOT=$AT"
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
  <array><string>$LINKED</string><string>session</string><string>daemon</string></array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>VITRINE_ROOT</key><string>$AT</string>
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
ExecStart="$LINKED" session daemon
Environment="VITRINE_ROOT=$AT"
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

# without_path <the unit's text>: a unit but for its PATH.
without_path() { printf '%s\n' "$1" | grep -v '^Environment="PATH='; }

# old_unit <unit>: one that an install from before XDG_CONFIG_HOME was honoured left in OWN_UNITS;
# systemd could go on reading it there. A link there is unit_known's.
old_unit() {
  old=$OWN_UNITS/$1
  { [ "$UNITS" != "$OWN_UNITS" ] && [ -f "$old" ] && [ ! -L "$old" ] && grep -qF "\"$LINKED\"" "$old"; } || return 0
  change "$old removed: the unit is in $UNITS now" "remove the unit $old: it moves to $UNITS (XDG_CONFIG_HOME)"
  if [ -z "$DRY" ]; then
    systemctl --user disable "$1" >/dev/null 2>&1 || true
    rm -f "$old"
  fi
}

# unit_known <unit file>: gives the user's service manager a link to a unit it does not find. It
# looks where its own XDG_CONFIG_HOME says, which this shell's may not be: a variable set in the
# shell's files does not reach it, and one set for the manager alone does not reach a shell.
unit_known() {
  [ -z "$DRY" ] || return 0
  if [ "$(systemctl --user show --property=LoadState --value "$(basename "$1")" 2>/dev/null)" = not-found ]; then
    systemctl --user link "$1" >/dev/null 2>&1 || true
  fi
}

launchd_loaded() { launchctl print "gui/$(id -u)/${1:-$LABEL}" >/dev/null 2>&1; }

# launchd_start <plist>: registers a launchd agent (bootstrap). Right after the bootout before it,
# launchd can refuse for a moment ("Bootstrap failed: 5: Input/output error"), which once left the
# server down until the next run: a refusal is tried again up to three times, two seconds apart,
# and one after that stops the install with launchd's words and how to start the agent by hand.
launchd_start() {
  tries=0
  while :; do
    if out=$(launchctl bootstrap "gui/$(id -u)" "$1" 2>&1); then return 0; fi
    tries=$((tries + 1))
    if [ "$tries" -gt 3 ]; then
      echo "install.sh: launchd did not start $1 after $tries tries: $out" >&2
      echo "  start it with: launchctl bootstrap gui/$(id -u) $1 (or run ./install.sh again)" >&2
      return 1
    fi
    sleep 2
  done
}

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

# keep_store <the vitrine command>: before an update moves the database's schema on, a copy of the
# database in data/backups/ (src/core/store-copy.ts decides, copies and names it). Before the build,
# with the new sources: once the new binary is in place, any hook of any session opens the database
# with it, and so migrates it. A copy that fails stops the update here. KEPT is the line about the
# copy, empty when none was due.
KEPT=
KEPT_OUTSIDE=
keep_store() {
  [ -f "$DATA/vitrine.db" ] || return 0
  status=0
  KEPT=$(cd "$ROOT" && VITRINE_HOME=$DATA VITRINE_ROOT=$ROOT "$@" backup --before-update ${DRY:+--dry-run} 2>&1) || status=$?
  if [ "$status" -eq 2 ]; then
    # --no-build with a binary from before this option
    echo "note: $BINARY is older than this folder, so the database is not copied; ./install.sh without --no-build does" >&2
    KEPT=
    return 0
  elif [ "$status" -ne 0 ]; then
    if [ -n "$DRY" ]; then
      echo "note: whether the database is copied first could not be told: ${KEPT#vitrine: }" >&2
      KEPT=
      return 0
    fi
    echo "install.sh: stopped, and the server was not restarted: ${KEPT#vitrine: }" >&2
    exit 1
  fi
  [ -n "$KEPT" ] || return 0
  change "$KEPT"
  case $DATA in "$ROOT"/*) ;; *) KEPT_OUTSIDE=" but the copy of the database" ;; esac
}

# claude_warning [<indent>]: one line when Claude Code is missing, too old or does not answer, as
# vitrine doctor says it (src/core/agent/claude.ts); the install goes on.
claude_warning() {
  [ -x "$BINARY" ] || return 0
  if out=$(VITRINE_HOME=$DATA "$BINARY" doctor --claude 2>/dev/null); then return 0; fi
  [ -z "$out" ] || echo "${1:-}warning: $out"
}

# server_answers: whether a Vitrine answers at the server's own address (vitrine doctor --server asks
# for about 15 seconds). The service managers only start the service: with its port taken by another
# program they start it again every few seconds for ever and say nothing. Nothing there: a paragraph
# on what it may be, and exit 3, after everything else was installed (src/cli/update.ts reads it).
server_answers() {
  { [ -n "$SERVICE" ] && [ "$MANAGER" != none ]; } || return 0
  if [ -n "$DRY" ]; then
    echo "would check that Vitrine answers at http://$SHOWN:${LISTEN##*:}"
    return 0
  fi
  status=0
  out=$(VITRINE_HOME=$DATA "$BINARY" doctor --server 2>/dev/null) || status=$?
  if [ "$status" -eq 0 ]; then
    [ -z "$out" ] || echo "$out"
  elif [ "$status" -eq 2 ]; then
    # --no-build with a binary from before this option
    echo "note: $BINARY is older than this folder, so whether the server answers was not checked; vitrine doctor says" >&2
  else
    echo "install.sh: the server's service was started, but Vitrine does not answer. $out" >&2
    exit 3
  fi
}

# confirm: goes on when the person says yes, or with --yes. Without a terminal to ask on, stops
# (exit 2) and says how to go ahead; a "no" stops (exit 1). Nothing outside this folder has been
# written by then. confirm <the list>: a release's first install, which asks with one sentence and
# shows the list on "d"; there Enter goes on.
ASKED=
confirm() {
  [ -z "$YES" ] || return 0
  if [ ! -t 0 ]; then
    echo "install.sh: stopped before changing anything outside $OWN$KEPT_OUTSIDE: there is no terminal to ask on. Run it again with --yes (or VITRINE_INSTALL_YES=1) to go ahead." >&2
    exit 2
  fi
  ASKED=1
  if [ $# -gt 0 ]; then
    while :; do
      printf 'Vitrine %s adds a command, %sits part in Claude Code (instructions, skills, hooks). Every line of it: d. Continue? [Y/n/d] ' \
        "$RELEASE" "$([ -z "$SERVICE" ] || [ "$MANAGER" = none ] || echo 'two background services and ')"
      answer=
      read -r answer || answer=n # the terminal went away: no answer is no yes
      case $answer in
        '' | [yY] | [yY][eE][sS]) return 0 ;;
        [dD]) printf '%s\n' "$1" ;;
        *) break ;;
      esac
    done
  else
    printf 'Continue? [y/N] '
    answer=
    read -r answer || true
    case $answer in [yY] | [yY][eE][sS]) return 0 ;; esac
  fi
  echo "Stopped: nothing changed outside $OWN$KEPT_OUTSIDE."
  exit 1
}

# plan_of <steps>: what the steps would write outside this folder, one line each, from a run of
# them that changes nothing.
plan_of() (
  PLAN=1
  DRY=1
  "$1" 2>/dev/null | sed -n 's/^plan: //p'
)

# Playwright's browser cache, where vitrine setup-browser puts Chromium.
playwright_cache() {
  if [ -n "${PLAYWRIGHT_BROWSERS_PATH:-}" ]; then
    echo "$PLAYWRIGHT_BROWSERS_PATH"
  elif [ "$(uname)" = Darwin ]; then
    echo "$HOME/Library/Caches/ms-playwright"
  else
    echo "${XDG_CACHE_HOME:-$HOME/.cache}/ms-playwright"
  fi
}

# Remote access while its switch is on (data/remote.json): turned off through the switch's own Off
# (vitrine uninstall --remote-only), once the server is stopped. When that cannot be done,
# REMOTE_LEFT is set and the uninstall ends with the command that does it by hand, the one Settings
# shows (OFF_BY_HAND in src/server/remote/tailscale.ts).
REMOTE_BY_HAND='tailscale serve --https=443 off'
REMOTE_LEFT=
remote_off() {
  grep -Eq '"on":[[:space:]]*true' "$DATA/remote.json" 2>/dev/null || return 0
  if [ -n "$DRY" ]; then
    change "remote access turned off" "turn remote access off: Tailscale stops serving Vitrine on this machine's name"
  elif [ ! -x "$BINARY" ]; then
    REMOTE_LEFT=1
  elif out=$(VITRINE_HOME=$DATA "$BINARY" uninstall --remote-only 2>&1); then
    [ -z "$out" ] || change "$out"
  else
    REMOTE_LEFT=1
    echo "note: remote access was not turned off: ${out#vitrine: }" >&2
  fi
}

# remove_unit <unit file>: stops and removes a systemd user unit. When the user's service manager
# does not answer, the file and its start at login go, and UNITS_LEFT names what may still run.
# Where the file is a link (unit_known's, met without the XDG_CONFIG_HOME of the install), the unit
# it points at goes too.
UNITS_LEFT=
remove_unit() {
  unit_name=$(basename "$1")
  pointed=$(readlink "$1" 2>/dev/null) || pointed=
  if [ "$MANAGER" = systemd ]; then
    systemctl --user disable --now "$unit_name" 2>/dev/null || true
    rm -f "$1"
    systemctl --user daemon-reload 2>/dev/null || true
  else
    rm -f "$1" "$(dirname "$1")/default.target.wants/$unit_name"
    if [ "$(readlink "$OWN_UNITS/$unit_name" 2>/dev/null)" = "$1" ]; then # unit_known's
      rm -f "$OWN_UNITS/$unit_name" "$OWN_UNITS/default.target.wants/$unit_name"
    fi
    UNITS_LEFT="${UNITS_LEFT:+$UNITS_LEFT and }$unit_name"
  fi
  case $pointed in /*/"$unit_name") rm -f "$pointed" ;; esac
}

# desktop_app <option>: desktop/build with this install's settings.
desktop_app() { VITRINE_HOME=$DATA VITRINE_BIN_DIR=$BIN_DIR "$ROOT/desktop/build" "$@"; }

# The desktop app, when --desktop was given now or before (WANTS). An update leaves it out with
# --no-build, and does not put back one the person removed. What it needs and does not find, or a
# build that fails, is a note: the rest of the install stands.
desktop_steps() {
  { [ "$WANTS" = desktop ] && [ -z "$RELEASE" ]; } || return 0
  if [ -z "$DESKTOP" ]; then
    [ -n "$BUILD" ] || return 0
    if ! desktop_app --installed >/dev/null 2>&1; then
      [ -n "$PLAN" ] || echo "the desktop app is not installed any more; ./install.sh --desktop builds it again"
      return 0
    fi
  fi
  due=$(desktop_app --due 2>/dev/null) || due=
  [ -n "$due" ] || return 0
  if ! lacks=$(desktop_app --check 2>&1); then
    [ -n "$PLAN" ] || {
      echo "note: the desktop app was not built. It needs:"
      printf '%s\n' "$lacks" | sed 's/^/  /'
      echo "  then run ./install.sh --desktop again. The rest of the install does not need it."
    } >&2
    return 0
  fi
  if [ -n "$PLAN" ]; then
    echo "plan: the desktop app:"
    printf '%s\n' "$due" | sed 's/^/plan:   /'
  elif [ -n "$DRY" ]; then
    change "the desktop app"
  elif desktop_app >&2; then
    change "the desktop app ($(desktop_app --installed))"
  else
    echo "note: the desktop app was not built or installed (the reason is above); the rest of the install does not need it" >&2
  fi
}

# What the uninstall leaves with nothing in it: Claude Code's CLAUDE.md, its settings ({}) and its
# skills folder, and the folder of the command. Each goes only when it holds nothing at all, which
# the command decides (removeLeftovers in src/cli/uninstall.ts), and only after an uninstall that
# removed something. The list before the question names them (LEFTOVERS).
LEFTOVERS="$CLAUDE_DIR/skills, $BIN_DIR"
[ -z "$INSTRUCTIONS" ] || LEFTOVERS="$MEMORY, $LEFTOVERS"
[ -z "$HOOKS" ] || LEFTOVERS="$SETTINGS, $LEFTOVERS"
leftovers() {
  { [ -z "$PLAN" ] && [ "$CHANGES" -gt 0 ]; } || return 0
  if [ -n "$DRY" ]; then
    echo "would then remove those with nothing left in them: $LEFTOVERS"
    return 0
  fi
  [ -x "$BINARY" ] || return 0
  set -- --leftover "$CLAUDE_DIR/skills" --leftover "$BIN_DIR"
  [ -z "$INSTRUCTIONS" ] || set -- "$@" --leftover "$MEMORY"
  [ -z "$HOOKS" ] || set -- "$@" --leftover "$SETTINGS"
  gone=$(VITRINE_HOME=$DATA "$BINARY" uninstall "$@" 2>/dev/null) || return 0
  while IFS= read -r path; do
    [ -z "$path" ] || change "$path removed: nothing was left in it"
  done <<EOF
$gone
EOF
}

uninstall_steps() {
  # Only the server of this folder: its unit runs this folder's binary.
  if [ -z "$SERVICE" ]; then
    :
  elif [ "$(uname)" = Darwin ]; then
    if [ -f "$PLIST" ] && grep -qF "<string>$LINKED</string>" "$PLIST"; then
      change "server removed (launchd: $LABEL)" "stop and remove the server (launchd agent $PLIST)"
      if [ -z "$DRY" ]; then
        launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
        rm -f "$PLIST"
      fi
    fi
  else
    for unit in "$UNIT" "$OWN_UNITS/vitrine.service"; do
      if [ -f "$unit" ] && { [ "$unit" = "$UNIT" ] || [ ! -L "$unit" ]; } && grep -qF "\"$LINKED\"" "$unit"; then
        change "server removed (systemd user unit: vitrine.service)" "stop and remove the server (systemd user unit $unit)"
        [ -n "$DRY" ] || remove_unit "$unit"
      fi
      [ "$UNITS" != "$OWN_UNITS" ] || break
    done
  fi
  if [ -z "$SERVICE" ] || [ -z "$SESSIONS" ]; then
    :
  elif [ "$(uname)" = Darwin ]; then
    if [ -f "$SPLIST" ] && grep -qF "<string>$LINKED</string>" "$SPLIST"; then
      change "session daemon removed (launchd: $SLABEL; its terminals end, the sessions are kept)" \
        "stop and remove the session daemon (launchd agent $SPLIST): the sessions running in it end; their records stay in your data"
      if [ -z "$DRY" ]; then
        mark_sessions_stop
        launchctl bootout "gui/$(id -u)/$SLABEL" 2>/dev/null || true
        rm -f "$SPLIST"
      fi
    fi
  else
    for unit in "$SUNIT" "$OWN_UNITS/vitrine-sessions.service"; do
      if [ -f "$unit" ] && { [ "$unit" = "$SUNIT" ] || [ ! -L "$unit" ]; } && grep -qF "\"$LINKED\"" "$unit"; then
        change "session daemon removed (systemd user unit: vitrine-sessions.service; its terminals end, the sessions are kept)" \
          "stop and remove the session daemon (systemd user unit $unit): the sessions running in it end; their records stay in your data"
        if [ -z "$DRY" ]; then
          mark_sessions_stop
          remove_unit "$unit"
        fi
      fi
      [ "$UNITS" != "$OWN_UNITS" ] || break
    done
  fi
  [ -z "$SERVICE" ] || remote_off
  if [ -x "$ROOT/desktop/build" ] && app=$(desktop_app --installed 2>/dev/null); then
    change "desktop app removed ($app)" "remove the desktop app $app and its settings folder"
    apply desktop_app --uninstall
  fi
  remove_link "$BIN_DIR/vitrine" "$LINKED"
  # inside this folder: not part of the plan
  [ -n "$PLAN" ] || remove_link "$ROOT/data" "$DATA"
  names=
  for skill in "$ROOT"/skills/*/; do
    skill=$AT/skills/$(basename "$skill")
    link=$CLAUDE_DIR/skills/$(basename "$skill")
    if [ -n "$PLAN" ]; then
      [ -L "$link" ] && [ "$(readlink "$link")" = "$skill" ] && names="${names:+$names, }$(basename "$skill")"
      continue
    fi
    remove_link "$link" "$skill"
  done
  [ -z "$names" ] || echo "plan: remove the skill links in $CLAUDE_DIR/skills: $names"
  [ -z "$INSTRUCTIONS" ] || remove_block "Vitrine block removed from $MEMORY (a copy of the file is kept beside it)" copy
  [ -z "$HOOKS" ] || hooks uninstall "Vitrine hooks removed from $SETTINGS"
  leftovers
}

if [ -n "$UNINSTALL" ]; then
  if [ -z "$DRY" ]; then
    PLANNED=$(plan_of uninstall_steps)
    if [ -n "$PLANNED" ]; then
      echo "Vitrine will remove, outside $OWN:"
      printf '%s\n' "$PLANNED" | sed 's/^/  /'
      echo "  then those with nothing left in them: $LEFTOVERS"
      echo "It keeps your data ($DATA), Playwright's browsers and this folder."
      confirm
    fi
  fi
  uninstall_steps
  [ "$CHANGES" -gt 0 ] || echo "nothing to remove"
  echo "Left in place:"
  echo "  your data (database, files, settings): $DATA"
  echo "  Playwright's browsers, if vitrine setup-browser downloaded them (shared with any other project using Playwright): $(playwright_cache)"
  if [ -n "$RELEASE" ] && [ "$OWN" != "$ROOT" ]; then
    echo "  the program, each version that was installed: $OWN/versions, with the link $AT"
  else
    echo "  this folder: $ROOT"
  fi
  [ -n "$INSTRUCTIONS" ] || [ "$(block look)" = none ] || echo "  the Vitrine block in $MEMORY (--no-instructions)"
  for copy in "$MEMORY".vitrine-backup*; do
    [ ! -f "$copy" ] || echo "  a copy of your CLAUDE.md from when Vitrine took its block out: $copy"
  done
  [ -n "$HOOKS" ] || echo "  Vitrine's hooks and allow rules in $SETTINGS, and the ask_owner tool (--no-hooks)"
  [ -n "$SERVICE" ] || echo "  the server and the session daemon, and remote access if it is on (--no-service)"
  [ -z "$SERVICE" ] || [ -n "$SESSIONS" ] || echo "  the session daemon (--no-sessions)"
  [ -z "$UNITS_LEFT" ] ||
    echo "  what still runs of $UNITS_LEFT, if anything: $NO_SERVICE, so it was not stopped. Stop the processes that run $LINKED by hand"
  by_hand=$(hand_run serve)
  [ -z "$by_hand" ] || echo "  the server, which still runs. Stop it: kill $by_hand"
  by_hand=$(hand_run "session daemon")
  [ -z "$by_hand" ] || echo "  the session daemon, which still runs. Stop it, which ends the sessions in it: kill $by_hand"
  [ -z "$REMOTE_LEFT" ] ||
    echo "  remote access: Tailscale may still serve this machine's port to your devices. Turn it off with: $REMOTE_BY_HAND"
  echo "Nothing else of Vitrine's is left. Delete what you no longer want of the above by hand."
  exit 0
fi

# stand_in_node: where no Node is on the PATH, NODE_DIR is a folder of this account's own (mktemp:
# mode 0700) whose `node` is its Bun, for the packages' scripts and the build; empty with a Node.
# Bun's own stand-in is /tmp/bun-node-<revision>, one for all accounts of the machine and linked into
# the ~/.bun of the first that needed it: a second account finds no node it may run there.
NODE_DIR=
stand_in_node() {
  case $(command -v node 2>/dev/null || true) in
    '' | */bun-node-*/node) ;;
    *) return 0 ;;
  esac
  NODE_DIR=$(mktemp -d "${TMPDIR:-/tmp}/vitrine-node.XXXXXX")
  trap 'rm -rf "$NODE_DIR"' EXIT
  ln -s "$(cd / && "$BUN" -e 'console.log(process.execPath)')" "$NODE_DIR/node"
}

# packages, the UI (web/dist) and the single binary (dist/vitrine), when the sources changed
BUILT=
if [ -n "$BUILD" ]; then
  want=$(fingerprint)
  if [ "$BUILD" = always ] || [ ! -x "$BINARY" ] || [ ! -f "$ROOT/web/dist/index.html" ] ||
    [ "$(cat "$STAMP" 2>/dev/null)" != "$want" ]; then
    change "build (web/dist, dist/vitrine)"
    if [ -z "$DRY" ]; then
      stand_in_node
      build_path=${NODE_DIR:+$NODE_DIR:}$PATH
      # build output goes to stderr, so stdout keeps only the lines about changes
      {
        (cd / && PATH=$build_path "$BUN" install --cwd "$ROOT" --frozen-lockfile)
        # Bun runs a package's script once: after an install that stopped in the one that links the
        # pinned Bun, a plain install finds nothing to do and leaves it missing.
        "$ROOT/scripts/pinned-bun" --path >/dev/null 2>&1 ||
          (cd / && PATH=$build_path "$BUN" install --cwd "$ROOT" --frozen-lockfile --force)
        (cd / && PATH=$build_path "$BUN" install --cwd "$ROOT/web" --frozen-lockfile)
      } >&2
      keep_store "$ROOT/scripts/pinned-bun" "$ROOT/src/cli/main.ts"
      # The build's `node` is the Bun that builds: the pinned one, there since the install above.
      if [ -n "$NODE_DIR" ]; then
        pinned=$("$ROOT/scripts/pinned-bun" --path)
        ln -sfn "$pinned" "$NODE_DIR/node"
      fi
      (cd "$ROOT" && PATH=$build_path scripts/pinned-bun run build) >&2
      printf '%s\n' "$want" > "$STAMP"
      if [ -n "$NODE_DIR" ]; then
        rm -rf "$NODE_DIR"
        trap - EXIT
      fi
    else
      keep_store "$ROOT/scripts/pinned-bun" "$ROOT/src/cli/main.ts"
    fi
    BUILT=1
  fi
fi
if [ ! -x "$BINARY" ] && { [ -z "$DRY" ] || [ -z "$BUILT" ]; }; then
  echo "$BINARY is missing: run ./install.sh without --no-build" >&2
  exit 1
fi
# Nothing to build: the binary already there may still be newer than the database.
[ -n "$BUILT" ] || keep_store "$BINARY"
case $DATA in "$OWN"/*) KEPT_OUTSIDE= ;; esac # a release keeps its data beside its versions
# A release: "built" when the version in use is another one, so what follows a build follows its
# switch too (the server restarts, the session daemon goes on with what it started with).
if [ -n "$RELEASE" ] && [ "$AT" != "$ROOT" ]; then
  [ "$(readlink "$AT" 2>/dev/null)" = "$ROOT" ] || BUILT=1
fi
# A dry run makes no copy, so it must not open the database with a newer binary either.
BEHIND=
if [ -n "$DRY" ] && [ -n "$KEPT" ] && [ -x "$BINARY" ] &&
  [ -n "$(VITRINE_HOME=$DATA "$BINARY" backup --before-update --dry-run 2>/dev/null)" ]; then
  BEHIND=1
fi
[ -f "$ROOT/web/dist/index.html" ] || [ -n "$BUILT" ] ||
  echo "note: the UI is not built (web/dist); the page shows a notice until it is" >&2

# settings: environment first, then what was saved last time, then defaults. config <dry>: prints
# "<host>:<port> <url or -> <classifier model or -> same|noted|changed desktop|-", and writes
# config.json when it changed, unless dry. "noted": only the desktop app was added, which the
# server does not read.
config() {
  # shellcheck disable=SC2016 # JavaScript, not shell
  (cd / && BUN_BE_BUN=$AS_BUN VITRINE_CONFIG=$DATA/config.json DRY=$1 DESKTOP=$DESKTOP "$BUN" -e '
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
  const print = (value) => `${JSON.stringify(value, null, 2)}\n`;
  const without = print(config);
  if (env.DESKTOP || saved.desktop === true) config.desktop = true;
  const text = print(config);
  if (text !== old && !env.DRY) fs.writeFileSync(env.VITRINE_CONFIG, text);
  const state = text === old ? "same" : without === old ? "noted" : "changed";
  const wants = config.desktop ? "desktop" : "-";
  console.log(`${config.host}:${config.port} ${config.url ?? "-"} ${config.classifierModel ?? "-"} ${state} ${wants}`);
  ')
}
CONFIG=$(config 1)
read -r LISTEN URL MODEL STATE WANTS <<EOF
$CONFIG
EOF
[ "$URL" != - ] || URL=
[ "$MODEL" != - ] || MODEL=
SHOWN=${LISTEN%:*}
case $SHOWN in 127.0.0.1 | 0.0.0.0) SHOWN=localhost ;; esac
OPEN=${URL:-http://$SHOWN:${LISTEN##*:}}
# A first install here: the command is not yet this folder's.
FRESH=
[ "$(readlink "$BIN_DIR/vitrine" 2>/dev/null)" = "$LINKED" ] || FRESH=1

# What the install writes outside this folder, in order. Run once with PLAN set to list it
# (plan_of), then for real.
setup_steps() {
apply mkdir -p "$BIN_DIR" "$CLAUDE_DIR/skills"

# the command and the skills
make_link "$LINKED" "$BIN_DIR/vitrine" "the vitrine command: $BIN_DIR/vitrine, a link to $LINKED"
names=
for skill in "$ROOT"/skills/*/; do
  skill=$AT/skills/$(basename "$skill")
  target=$CLAUDE_DIR/skills/$(basename "$skill")
  if [ -e "$target" ] && [ ! -L "$target" ]; then
    echo "skipped $target: it exists and is not a link" >&2
    continue
  fi
  if [ -n "$PLAN" ]; then
    [ -L "$target" ] && [ "$(readlink "$target")" = "$skill" ] || names="${names:+$names, }$(basename "$skill")"
    continue
  fi
  make_link "$skill" "$target"
done
[ -z "$names" ] || echo "plan: skills, linked into $CLAUDE_DIR/skills: $names"

# the hooks in Claude Code's settings: what Vitrine tells each session, the session's card, the
# task-type classifier, reminders to record changes made outside version control; the heavy slot's
# two while "Coordinate heavy commands" is on (vitrine hooks install reads the setting, and takes
# them out once it is off). Once they are in and answer, the same command takes the block an older
# version wrote out of the global Claude instructions, so sessions always have the one or the other.
if [ -n "$BEHIND" ]; then
  echo "the hooks are not compared here: that reads the settings, which would move the database's schema before its copy is made"
  [ -z "$HOOKS" ] || [ -z "$INSTRUCTIONS" ] || block_plan
else
  [ -n "$INSTRUCTIONS" ] || no_instructions
  if [ -n "$HOOKS" ]; then
    [ -z "$DRY" ] || [ -z "$INSTRUCTIONS" ] || block_plan
    hooks install "Vitrine hooks in $SETTINGS"
  else
    without_hooks
  fi
fi

# the always-on server: (re)started when its unit, the binary or the settings changed, or when
# it is not running
SERVICE_PATH=$(service_path)
if [ -z "$SERVICE" ]; then
  echo "no server installed (--no-service). Run it with: vitrine serve"
elif [ "$(uname)" = Darwin ]; then
  what="the server: launchd agent $PLIST, started now and at login; its page at $OPEN (listening on $LISTEN)"
  if [ -f "$PLIST" ]; then
    what="the server's launchd agent $PLIST rewritten, and the server started again with it"
    # An agent written before the server ran at normal priority.
    ! grep -qF '<string>Background</string>' "$PLIST" ||
      what="$what: normal priority (ProcessType Standard instead of Background), so it keeps answering while the machine is busy"
  fi
  # A changed agent is registered again (bootout, bootstrap) below.
  write_file "$PLIST" "$(plist "$SERVICE_PATH")" "$what" && RESTART=1
  start=restart
  launchd_loaded || { start=start; RESTART=1; }
  if [ -n "$RESTART" ]; then
    run_change "server $start (launchd: $LABEL)"
    if [ -z "$DRY" ]; then
      launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
      launchd_start "$PLIST" || exit 1
    fi
  fi
elif [ "$MANAGER" = systemd ]; then
  old_unit vitrine.service
  what="the server: systemd user unit $UNIT, started now; its page at $OPEN (listening on $LISTEN)"
  [ ! -f "$UNIT" ] || what="the server's systemd user unit $UNIT rewritten, and the server started again with it"
  if write_file "$UNIT" "$(unit "$SERVICE_PATH")" "$what"; then
    RESTART=1
    apply systemctl --user daemon-reload
  fi
  unit_known "$UNIT"
  if [ "$(systemctl --user is-enabled vitrine.service 2>/dev/null)" != enabled ]; then
    change "server enabled at login (systemd user unit: vitrine.service)" \
      "the server, started at login (systemctl --user enable vitrine.service)"
    [ -n "$DRY" ] || systemctl --user enable vitrine.service >/dev/null 2>&1 || true
  fi
  start=restart
  systemctl --user is-active --quiet vitrine.service 2>/dev/null || { start=start; RESTART=1; }
  if [ -n "$RESTART" ]; then
    run_change "server $start (systemd user unit: vitrine.service)"
    apply systemctl --user restart vitrine.service
  fi
  # Without lingering, systemd stops a user's services at the last logout and starts none at boot.
  [ -e "/var/lib/systemd/linger/$(id -un)" ] || {
    echo "lingering is off for $(id -un): Vitrine and its sessions stop when you log out, and start again only when you log in. To keep them running with nobody logged in:"
    echo "  sudo loginctl enable-linger $(id -un)"
  }
else
  echo "$NO_SERVICE. Run the server yourself: vitrine serve"
fi
if [ -n "$RESTART" ] && { [ -z "$SERVICE" ] || [ "$MANAGER" = none ]; } && [ -z "$PLAN" ]; then
  by_hand=$(hand_run serve)
  [ -z "$by_hand" ] ||
    echo "note: the server you started keeps running the version it started with: stop it (kill $by_hand), then run vitrine serve again"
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
  what="the session daemon: launchd agent $SPLIST, started now and at login; it runs the terminals of the sessions Vitrine starts"
  [ ! -f "$SPLIST" ] || what="the session daemon's launchd agent $SPLIST rewritten"
  write_file "$SPLIST" "$(sessions_plist "$SERVICE_PATH")" "$what" && SRESTART="its launchd agent changed"
  srunning=running
  launchd_loaded "$SLABEL" || { srunning=stopped; SRESTART=${SRESTART:-"it was not running"}; }
  SRESTART=${SRESTART:-$(sessions_restart_reason)}
  if [ -n "$SRESTART" ]; then
    sessions_restart_plan "$SRESTART" "$srunning"
    sessions_change "launchd: $SLABEL" "$SRESTART" "$srunning"
    if [ -z "$DRY" ]; then
      mark_sessions_stop
      launchctl bootout "gui/$(id -u)/$SLABEL" 2>/dev/null || true
      launchd_start "$SPLIST" || exit 1
    fi
  fi
elif [ "$MANAGER" = systemd ]; then
  # Another PATH alone waits for the daemon's next start: each session's login shell sets its own,
  # and a restart would end every session.
  old_unit vitrine-sessions.service
  wanted=$(sessions_unit "$SERVICE_PATH")
  was=
  what="the session daemon: systemd user unit $SUNIT, started now; it runs the terminals of the sessions Vitrine starts"
  if [ -f "$SUNIT" ]; then
    was=$(without_path "$(cat "$SUNIT")")
    what="the session daemon's systemd user unit $SUNIT rewritten"
    [ "$was" != "$(without_path "$wanted")" ] ||
      what="$what: another PATH, which it takes at its next start"
  fi
  if write_file "$SUNIT" "$wanted" "$what"; then
    [ "$was" = "$(without_path "$wanted")" ] || SRESTART="its systemd unit changed"
    apply systemctl --user daemon-reload
  fi
  unit_known "$SUNIT"
  if [ "$(systemctl --user is-enabled vitrine-sessions.service 2>/dev/null)" != enabled ]; then
    change "session daemon enabled at login (systemd user unit: vitrine-sessions.service)" \
      "the session daemon, started at login (systemctl --user enable vitrine-sessions.service)"
    [ -n "$DRY" ] || systemctl --user enable vitrine-sessions.service >/dev/null 2>&1 || true
  fi
  srunning=running
  systemctl --user is-active --quiet vitrine-sessions.service 2>/dev/null ||
    { srunning=stopped; SRESTART=${SRESTART:-"it was not running"}; }
  SRESTART=${SRESTART:-$(sessions_restart_reason)}
  if [ -n "$SRESTART" ]; then
    sessions_restart_plan "$SRESTART" "$srunning"
    sessions_change "systemd user unit: vitrine-sessions.service" "$SRESTART" "$srunning"
    mark_sessions_stop
    apply systemctl --user restart vitrine-sessions.service
  fi
else
  echo "$NO_SERVICE. Run the session daemon yourself: vitrine session daemon"
fi
if [ -z "$SERVICE" ] || [ -z "$SESSIONS" ] || [ "$MANAGER" = none ]; then
  by_hand=
  if [ -z "$PLAN" ] && [ -n "$BUILT$RESTART_SESSIONS" ]; then by_hand=$(hand_run "session daemon"); fi
  [ -z "$by_hand" ] ||
    echo "note: the session daemon you started keeps running the code it started with: stop it (kill $by_hand), then run vitrine session daemon again (its running sessions end and come back sleeping)"
elif [ -z "$SRESTART" ] && [ -n "$BUILT" ]; then
  echo "note: the session daemon keeps running the code it started with; $AGAIN --restart-sessions applies the new build (running sessions end and come back sleeping)"
fi

desktop_steps
}

# fetch <address or file> <into>: a download with curl, else wget. Who calls it compares what came
# with a checksum the release brought.
fetch() {
  case $1 in
    /*) cp "$1" "$2" ;;
    *)
      if command -v curl >/dev/null 2>&1; then
        curl -fsSL --proto '=https' --retry 2 --connect-timeout 20 -o "$2" "$1"
      else
        wget -q -O "$2" "$1"
      fi
      ;;
  esac
}
sha512() {
  if command -v sha512sum >/dev/null 2>&1; then sha512sum "$1"; else shasum -a 512 "$1"; fi | cut -d ' ' -f 1
}

# A release's program comes without the Claude Agent SDK, which is Anthropic's and under its own
# terms. It is fetched from the public npm registry, checked against the checksum the release names
# and put where the program looks for it (src/core/agent/sdk-module.ts). A download that fails is a
# note: what runs in a terminal does not need it.
sdk_steps() {
  url=$(release sdk-url)
  sdk=$ROOT/node_modules/@anthropic-ai/claude-agent-sdk
  { [ -n "$url" ] && [ ! -f "$sdk/sdk.mjs" ]; } || return 0
  run_change "the Claude Agent SDK $(release sdk), from $url, in $ROOT"
  [ -z "$DRY" ] || return 0
  new=$ROOT/.sdk-new
  rm -rf "$new"
  mkdir -p "$new" "$(dirname "$sdk")"
  why=
  if ! fetch "$url" "$new/sdk.tgz"; then
    why="it could not be downloaded from $url"
  elif [ "$(sha512 "$new/sdk.tgz")" != "$(release sdk-sha512)" ]; then
    why="what $url sent is not the file this release was made with (another checksum), so it was thrown away"
  elif ! { tar -xzf "$new/sdk.tgz" -C "$new" && [ -f "$new/package/sdk.mjs" ]; }; then
    why="its archive could not be unpacked"
  else
    rm -rf "$sdk"
    mv "$new/package" "$sdk"
  fi
  rm -rf "$new"
  [ -z "$why" ] ||
    echo "note: the Claude Agent SDK is not in: $why. Sessions in a terminal work; chat sessions, the helper, the master and Branch need it. To try again: $AGAIN" >&2
}

# The server restarts after a build or a settings change (and when its unit changes, above).
RESTART=$BUILT
[ "$STATE" != changed ] || RESTART=1

# Before anything outside this folder is written: what will be, then the question. An update
# lists only what changes, and asks nothing when nothing there does.
if [ -z "$DRY" ]; then
  PLANNED=$(plan_of setup_steps)
  # the_list: what the person is told before the question.
  the_list() {
    if [ -n "$FRESH" ]; then
      echo "Vitrine will set up the following outside $OWN:"
    else
      echo "This update changes the following outside $OWN:"
    fi
    printf '%s\n' "$PLANNED" | sed 's/^/  /'
    [ -z "$KEPT" ] || echo "  already made: $KEPT"
    [ -z "$SERVICE" ] || [ "$MANAGER" != none ] || echo "  no server or session daemon: $NO_SERVICE"
    claude_warning "  "
    if [ -n "$FRESH" ]; then
      if [ "$MODEL" = off ]; then
        echo "  the task-type classifier stays off (VITRINE_CLASSIFIER_MODEL=off)"
      else
        echo "  the task-type classifier runs a small model (${MODEL:-haiku}) on your own Claude login for each session's first prompts, to pick its task type; turn it off in Settings (Sessions, Task-type classifier) or with VITRINE_CLASSIFIER_MODEL=off $AGAIN"
      fi
      echo "  your data (database, files, settings) lives in $DATA"
      [ -z "$(release sdk-url)" ] ||
        echo "  the Claude Agent SDK $(release sdk) is downloaded from registry.npmjs.org into $ROOT: it is Anthropic's, under its own terms (https://code.claude.com/docs/en/legal-and-compliance)"
      echo "  $AGAIN --uninstall undoes all of it and keeps your data"
    fi
  }
  if [ -z "$PLANNED" ]; then
    :
  elif [ -n "$RELEASE" ] && [ -n "$FRESH" ] && [ -z "$YES" ] && [ -t 0 ]; then
    claude_warning
    confirm "$(the_list)"
  else
    the_list
    confirm
  fi
fi

# for this account alone; one that is there keeps its mode (src/core/data-folder.ts)
[ -d "$DATA" ] || apply mkdir -p -m 700 "$DATA"
# a data folder elsewhere (VITRINE_HOME): data/ here links to it, so the vitrine command finds it
# without the variable
if [ "$DATA" != "$ROOT/data" ]; then
  if [ -e "$ROOT/data" ] && [ ! -L "$ROOT/data" ]; then
    echo "note: $ROOT/data is a folder, so the vitrine command uses it unless VITRINE_HOME=$DATA is set" >&2
  else
    make_link "$DATA" "$ROOT/data"
  fi
fi
if [ "$STATE" = changed ]; then
  config "$DRY" >/dev/null
  change "$DATA/config.json (listen on $LISTEN${URL:+, url $URL})"
elif [ "$STATE" = noted ]; then
  config "$DRY" >/dev/null
  change "$DATA/config.json (the desktop app is wanted)"
fi

if [ -n "$RELEASE" ]; then
  sdk_steps
  if [ "$AT" != "$ROOT" ] && [ "$(readlink "$AT" 2>/dev/null)" != "$ROOT" ]; then
    # The version in use, from here on. Its program counts as installed now: doctor tells by that
    # time whether the session daemon still runs an older one.
    apply touch "$BINARY"
    make_link "$ROOT" "$AT"
  fi
fi
setup_steps
[ -z "$DRY" ] || claude_warning

[ "$CHANGES" -gt 0 ] || echo "nothing to change"
server_answers
[ "$(uname)" = Darwin ] ||
  [ -n "$RELEASE" ] ||
  echo "on Linux, vitrine record and vitrine shot need Node, and Chromium's system libraries, which an admin installs once: sudo npx playwright install-deps chromium (in $ROOT)"
if [ -n "$FRESH" ] && [ -z "$DRY" ]; then
  echo
  if [ -n "$SERVICE" ] && [ "$MANAGER" != none ]; then
    echo "Vitrine is installed. Open Vitrine: $OPEN (or run vitrine open)"
  else
    echo "Vitrine is installed. Start the server with vitrine serve, then open Vitrine: $OPEN"
  fi
  echo "The first step there: press New session and choose a folder of yours."
  echo "The next ones: Start here, the first page of the Guide."
  echo "Then, in this terminal:"
  echo "  vitrine import-history   adds your last 30 days of Claude Code sessions"
  [ -n "$RELEASE" ] ||
    echo "  vitrine setup-browser    once: the browser vitrine record and vitrine shot use"
  echo "  vitrine doctor           checks the install"
elif [ -n "$FRESH" ]; then
  echo "it would listen on $LISTEN and keep its data in $DATA"
else
  echo "listening on $LISTEN, data in $DATA"
  [ -n "$RELEASE" ] || echo "for record and shot, run once: vitrine setup-browser"
  echo "check the install with: vitrine doctor"
fi
[ "$WANTS" = desktop ] || [ -n "$RELEASE" ] ||
  echo "for a window of its own instead of a browser tab (built here, needs Rust): ./install.sh --desktop"
case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *)
    echo "$BIN_DIR is not on PATH. Add it, so you and your sessions can run vitrine, then open a new terminal:"
    echo "  zsh:  echo 'export PATH=\"$BIN_DIR:\$PATH\"' >> ~/.zshrc"
    echo "  bash: echo 'export PATH=\"$BIN_DIR:\$PATH\"' >> ~/.bashrc"
    ;;
esac
# A dry run ends with the way on.
if [ -n "$DRY" ] && [ "$CHANGES" -gt 0 ]; then
  if [ -n "$FRESH" ]; then
    echo "Nothing was changed. To install: $HAND"
  else
    echo "Nothing was changed. To make these changes: $HAND"
  fi
fi
# The page, for the person who just answered here.
if [ -n "$RELEASE" ] && [ -n "$FRESH" ] && [ -n "$ASKED" ] && [ -n "$SERVICE" ] && [ "$MANAGER" != none ]; then
  VITRINE_HOME=$DATA "$BINARY" open >/dev/null 2>&1 || true
fi
