#!/bin/sh
# Installs the newest release of Vitrine, or updates the one that is here. Nothing is built, and
# neither Bun nor git is needed:
#
#   curl -fsSL https://raw.githubusercontent.com/hexrw/vitrine/main/get.sh | sh
#
# It finds this machine's archive on the releases page, downloads it into ~/.vitrine/versions,
# compares its SHA-256 checksum with the one the release names before it opens it, unpacks it and
# starts the install.sh inside. That one asks before it writes anything outside ~/.vitrine. A
# second run updates; with nothing newer it only repairs what is missing. It writes nothing outside
# your home folder and never needs sudo. It downloads with curl, over https alone.
#
# The checksum comes from the same place as the archive. It tells a broken or exchanged download
# from a whole one; it does not tell who made the release.
#
#   sh get.sh                    the newest release
#   sh get.sh --version 0.4.0    that one, an older one too
#   sh get.sh --plan             say what would be downloaded, and change nothing
#   sh get.sh --yes              go ahead without asking, as where there is no terminal
#   sh get.sh --no-service, --no-sessions, --no-hooks, --no-instructions, --restart-sessions
#                                handed to install.sh, which explains them (--help)
#
# With curl, the options go behind the line: ... | sh -s -- --plan
#
# Settings (environment):
#   VITRINE_RELEASES   where the releases are: an https address, or a folder laid out like it
#                                                  default https://github.com/hexrw/vitrine/releases
#   VITRINE_HOME, VITRINE_PORT and the others of install.sh are handed to it.
set -eu

REPOSITORY=https://github.com/hexrw/vitrine
CLONE="install from a clone instead: $REPOSITORY#install"
work=

fail() {
  echo "get.sh: $1" >&2
  exit "${2:-1}"
}

# text <address or file>: prints it. An address is read over https alone, redirects included.
text() {
  case $1 in
    /*) cat "$1" ;;
    *) curl -fsSL --proto '=https' --retry 2 --connect-timeout 20 "$1" ;;
  esac
}

# load <address or file> <into>: with a bar where a person looks on.
load() {
  case $1 in
    /*) cp "$1" "$2" ;;
    *)
      if [ -t 2 ]; then
        curl -fL --proto '=https' --retry 2 --connect-timeout 20 --progress-bar -o "$2" "$1"
      else
        curl -fsSL --proto '=https' --retry 2 --connect-timeout 20 -o "$2" "$1"
      fi
      ;;
  esac
}

sha256() {
  case $summer in
    openssl) openssl dgst -sha256 "$1" | sed 's/.* //' ;;
    shasum) shasum -a 256 "$1" | cut -d ' ' -f 1 ;;
    *) sha256sum "$1" | cut -d ' ' -f 1 ;;
  esac
}

# first <program>...: the first of them that is here; empty for none.
first() {
  for tool; do
    if command -v "$tool" >/dev/null 2>&1; then
      echo "$tool"
      return 0
    fi
  done
}

# older <a> <b>: whether version a comes before version b.
older() {
  awk -v a="$1" -v b="$2" 'BEGIN {
    split(a, x, "."); split(b, y, ".")
    for (i = 1; i <= 3; i++) if (x[i] + 0 != y[i] + 0) exit !(x[i] + 0 < y[i] + 0)
    exit 1
  }'
}

# platform: this machine as the archives are named.
platform() {
  os=$(uname -s)
  cpu=$(uname -m)
  case $os in
    Darwin) os=darwin ;;
    Linux) os=linux ;;
    *) fail "there is no Vitrine for $os, only for macOS and Linux" ;;
  esac
  case $cpu in
    arm64 | aarch64) cpu=arm64 ;;
    x86_64 | amd64) cpu=x64 ;;
    *) fail "there is no archive for the processor $cpu, only for arm64 and x86_64; $CLONE" ;;
  esac
  # A terminal that runs under Rosetta calls an Apple processor x86_64.
  if [ "$os-$cpu" = darwin-x64 ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null)" = 1 ]; then
    cpu=arm64
  fi
  if [ "$os" = linux ] && ldd --version 2>&1 | grep -qi musl; then
    fail "this Linux uses musl, as Alpine does, and the archives need glibc; $CLONE"
  fi
  echo "$os-$cpu"
}

# Everything is in here and called on the last line, so a download of this script that broke off
# runs nothing.
main() {
  want=
  plan=
  yes=
  flags=
  while [ $# -gt 0 ]; do
    case $1 in
      --version)
        want=${2:-}
        want=${want#v}
        [ -n "$want" ] || fail "--version needs a number, such as 0.4.0" 2
        shift
        ;;
      --plan) plan=1 ;;
      --yes) yes=1 ;;
      --no-service | --no-sessions | --no-hooks | --no-instructions | --restart-sessions) flags="$flags $1" ;;
      -h | --help)
        echo "sh get.sh [--version <number>] [--plan] [--yes] [--no-service] [--no-sessions] [--no-hooks] [--no-instructions] [--restart-sessions]"
        echo "Installs the newest release of Vitrine, or updates the one that is here. What each does stands at the top of the script: $REPOSITORY/blob/main/get.sh"
        exit 0
        ;;
      *) fail "unknown option $1 (--help lists them)" 2 ;;
    esac
    shift
  done
  [ "${VITRINE_INSTALL_YES:-}" != 1 ] || yes=1

  # 1. What this needs, before anything is downloaded.
  [ "$(id -u)" != 0 ] || fail "run it as yourself, without sudo: Vitrine lives in your home folder"
  case ${HOME:-} in /*) ;; *) fail "HOME is not set to a folder, so there is no place to install to" ;; esac
  [ -d "$HOME" ] || fail "HOME is not set to a folder, so there is no place to install to"
  from=${VITRINE_RELEASES:-$REPOSITORY/releases}
  case $from in https://* | /*) ;; *) fail "VITRINE_RELEASES is neither an https address nor a folder: $from" 2 ;; esac
  machine=$(platform) || exit 1
  case $from in
    https://*) [ -n "$(first curl)" ] || fail "it needs curl to download: install it, then run this again. wget will not do, because not every wget can be told to stay on https" ;;
  esac
  summer=$(first sha256sum shasum openssl)
  [ -n "$summer" ] || fail "it needs sha256sum, shasum or openssl to check the download: install one, then run this again"
  [ -n "$(first tar)" ] || fail "it needs tar to unpack the download: install it, then run this again"
  link=$(readlink "${VITRINE_BIN_DIR:-$HOME/.local/bin}/vitrine" 2>/dev/null) || link=
  case $link in
    '' | */.vitrine/current/dist/vitrine) ;;
    *)
      [ ! -x "$link" ] ||
        fail "Vitrine is installed here already, from ${link%/dist/vitrine}: update it with vitrine update. A release beside it would start with no sessions"
      ;;
  esac
  if [ -z "$yes$plan" ] && ! (exec </dev/tty) 2>/dev/null; then
    fail "there is no terminal to ask on. To go ahead without a question, add --yes (curl ... | sh -s -- --yes)" 2
  fi

  # 2. Which release, and its archive for this machine.
  if [ -n "$want" ]; then list=$from/download/v$want/SHA256SUMS; else list=$from/latest/download/SHA256SUMS; fi
  sums=$(text "$list") ||
    fail "could not read $list: no network, or there is no such release ($REPOSITORY/releases lists them). Before the first one, $CLONE"
  line=$(printf '%s\n' "$sums" |
    grep -E "^[0-9a-f]{64}  vitrine-[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}-$machine\.tar\.gz\$" | head -n 1) || line=
  [ -n "$line" ] || fail "the release has no archive for $machine; $CLONE"
  sum=${line%% *}
  name=${line#*  }
  version=${name#vitrine-}
  version=${version%-"$machine".tar.gz}
  [ -z "$want" ] || [ "$want" = "$version" ] || fail "$list names version $version, not $want: tell $REPOSITORY/issues"

  # 3. Where it goes, and what is there.
  base=$HOME/.vitrine
  new=$base/versions/$version
  have=$(sed -n 's/^version=//p' "$base/current/.release" 2>/dev/null) || have=
  if [ -n "$plan" ]; then
    echo "This machine: $machine. Installed: ${have:-no release}."
    if [ -d "$new" ]; then echo "Vitrine $version is in $new already."; else echo "Would download $from/download/v$version/$name into $new."; fi
    echo "Then $new/install.sh would list what it writes outside $base, and ask. Nothing was changed."
    exit 0
  fi
  if [ -z "$want" ] && [ -n "$have" ] && older "$version" "$have"; then
    echo "Vitrine $have is installed, and the newest release is $version: nothing to do. To go back to it: --version $version"
    exit 0
  fi

  # 4. Download, check, and only then unpack; the folder gets its name once all of it is there.
  loaded=
  if [ -d "$new" ]; then
    echo "Vitrine $version is here already ($new); its installer looks whether anything is missing."
  else
    [ -d "$base" ] || mkdir -m 700 "$base" || fail "could not make $base: see who may write to $HOME"
    mkdir -p "$base/versions" || fail "could not make $base/versions: see who may write to $base"
    trap 'if [ -n "$work" ]; then rm -rf "$work"; fi' EXIT
    trap 'exit 130' INT
    trap 'exit 143' HUP TERM
    work=$(mktemp -d "$base/versions/.new.XXXXXX") || fail "could not make a folder in $base/versions: is the disk full?"
    echo "Downloading Vitrine $version for $machine${have:+ ($have is installed)}"
    load "$from/download/v$version/$name" "$work/$name" ||
      fail "the download of $from/download/v$version/$name failed. Nothing was installed; run this again"
    [ "$(sha256 "$work/$name")" = "$sum" ] ||
      fail "what was downloaded does not match the release's checksum, so it was deleted unopened and nothing was installed. Run this again; if it happens twice, tell $REPOSITORY/issues"
    tar -xzf "$work/$name" -C "$work" || fail "the archive could not be unpacked: is the disk full? Nothing was installed"
    top=$work/vitrine-$version
    { [ -x "$top/dist/vitrine" ] && [ -f "$top/install.sh" ] && grep -qx "version=$version" "$top/.release" &&
      grep -qx "platform=$machine" "$top/.release"; } ||
      fail "the archive is not Vitrine $version for $machine. Nothing was installed; tell $REPOSITORY/issues"
    mv "$top" "$new"
    rm -rf "$work"
    work=
    loaded=1
  fi

  # 5. The release's own installer, which asks; its exit status is this one's.
  status=0
  # shellcheck disable=SC2086 # flags holds only words of the list above
  if [ -n "$yes" ]; then
    sh "$new/install.sh" --yes $flags </dev/null || status=$?
  else
    sh "$new/install.sh" $flags </dev/tty || status=$?
  fi
  if [ "$status" -eq 0 ]; then
    echo "Vitrine $version is in $new. To update it later, run the same line again."
  elif [ -n "$loaded" ] && [ "$(readlink "$base/current" 2>/dev/null)" != "$(cd "$new" && pwd -P)" ]; then
    rm -rf "$new"
    rmdir "$base/versions" "$base" 2>/dev/null || true
    echo "Vitrine $version was not installed, and its download is deleted${have:+; $have stays}." >&2
  fi
  exit "$status"
}

main "$@"
