#!/usr/bin/env bash
# PreToolUse hook - blocks PDF reads regardless of extra parameters (pages, etc).
# PDFs consume too much context; extract the text with pdftotext or a library instead.

set -euo pipefail

# Skip this guard when its name is listed in AGENT_GUARDS_DISABLE (comma-separated).
[[ ",${AGENT_GUARDS_DISABLE:-}," == *",$(basename "$0" .sh),"* ]] && exit 0

input=$(cat)
path=$(echo "$input" | jq -r '.tool_input.file_path // ""')

if [[ "$path" == *.pdf ]]; then
  jq -n '{
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: "Do not read PDFs directly -- they waste context. Extract the text with a command-line tool instead, such as pdftotext (poppler) or a Python library like pymupdf, and read that."
    }
  }'
fi
