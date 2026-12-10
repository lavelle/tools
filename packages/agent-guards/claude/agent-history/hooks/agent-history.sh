#!/usr/bin/env bash
# PostToolUse hook (Bash) - logs agent commands to ~/.agent_history
# Format matches zsh extended history: `: timestamp:0;command`

set -euo pipefail

# Skip this guard when its name is listed in AGENT_GUARDS_DISABLE (comma-separated).
[[ ",${AGENT_GUARDS_DISABLE:-}," == *",$(basename "$0" .sh),"* ]] && exit 0

input=$(cat)
command=$(echo "$input" | jq -r '.tool_input.command // ""')

if [[ -z "$command" ]]; then
  exit 0
fi

timestamp=$(date +%s)
echo ": ${timestamp}:0;${command}" >> ~/.agent_history
