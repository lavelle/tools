#!/usr/bin/env bash
# Fails if anything in the repo mentions a private host, address, name or path.
# Run before every push. The pattern list is kept outside the repo so that it
# does not itself publish the names it is looking for.
set -euo pipefail

patterns_file="${CHECK_PRIVATE_PATTERNS:-$HOME/.config/tools-repo/private-patterns.txt}"
if [[ ! -f "$patterns_file" ]]; then
  echo "No pattern file at $patterns_file (one regex per line)." >&2
  exit 2
fi

if rg -n -i -f "$patterns_file" --hidden -g '!.git' -g '!node_modules' -g '!dist' -g '!pnpm-lock.yaml' .; then
  echo "Private references found above." >&2
  exit 1
fi
echo "No private references found."
