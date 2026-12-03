#!/bin/sh
# Prints the ansible-vault password (ansible.cfg runs it). The first one found wins:
#   1. $VITRINE_VAULT_PASSWORD
#   2. the macOS Keychain item vitrine-ansible-vault
#   3. the file ~/.config/vitrine/vault-password
set -eu

if [ -n "${VITRINE_VAULT_PASSWORD:-}" ]; then
  printf '%s\n' "$VITRINE_VAULT_PASSWORD"
  exit 0
fi

if command -v security >/dev/null 2>&1 &&
  security find-generic-password -s vitrine-ansible-vault -w 2>/dev/null; then
  exit 0
fi

file=$HOME/.config/vitrine/vault-password
if [ -r "$file" ]; then
  cat "$file"
  exit 0
fi

echo "no vault password: set VITRINE_VAULT_PASSWORD, add the Keychain item vitrine-ansible-vault or write $file (ansible/README.md, \"Secrets\")" >&2
exit 1
