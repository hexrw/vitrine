#!/bin/sh
# Fails when a vault file under ansible/ is not encrypted with ansible-vault. CI runs it.
# The deploy's vault.yml is not in the repository (copied in before a deploy), so none found passes.
set -eu
cd "$(dirname "$0")"

found=0
failed=0
while IFS= read -r file; do
  [ -n "$file" ] || continue
  found=$((found + 1))
  if [ "$(head -c 14 "$file")" != "\$ANSIBLE_VAULT" ]; then
    echo "ansible/${file#./} is not encrypted: ansible-vault encrypt ${file#./} (in ansible/)" >&2
    failed=1
  fi
done <<FILES
$(find . -name 'vault*.yml' -o -name '*.vault.yml' | sort)
FILES

[ "$found" -gt 0 ] || { echo "no vault file under ansible/: nothing to check"; exit 0; }
[ "$failed" -eq 0 ] || exit 1
echo "$found vault file(s) encrypted"
