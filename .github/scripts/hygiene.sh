#!/usr/bin/env bash
set -euo pipefail

fail=0

# Machine-specific paths / private account must not appear in the public tree.
# The check script itself is excluded: its pattern text would otherwise match.
if grep -rInE 'F:[\\/]+DHS[\\/]+Workspace|C:[\\/]+Users[\\/]+小童|H:[\\/]+Vermeer-QQBak|1842595088' \
  --exclude-dir=.git --exclude='*.db' --exclude='hygiene.sh' .; then
  echo "ERROR: private path or account value remains" >&2
  fail=1
fi

# Obvious credential shapes.
if grep -rInE 'ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}' \
  --exclude-dir=.git .; then
  echo "ERROR: credential-shaped string found" >&2
  fail=1
fi

exit $fail