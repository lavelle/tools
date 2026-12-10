#!/usr/bin/env bash
# PreToolUse hook - blocks any attempt to write a TODO.md. Reading is allowed.
#
# Covers Write and Edit by path, and Bash by looking for a command that both
# mentions todo.md and carries a write route: redirection, a heredoc, tee,
# touch, sed -i, or any interpreter that could open the file for writing.
# Permission deny rules such as Write(**/TODO.md) make a good fallback; this
# hook exists so the refusal comes with a reason rather than a bare "denied".

set -euo pipefail

# Skip this guard when its name is listed in AGENT_GUARDS_DISABLE (comma-separated).
[[ ",${AGENT_GUARDS_DISABLE:-}," == *",$(basename "$0" .sh),"* ]] && exit 0

input=$(cat)
tool=$(echo "$input" | jq -r '.tool_name // ""')

deny() {
  jq -n '{
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: "TODO.md belongs to the user, not to you. Never create one, and never edit, reword, reorder, tick off or delete anything in an existing one. Do NOT look for a way around this block: not with Bash, python, node, sed, a heredoc, a temp script, or any other tool. Circumventing it is a worse outcome than leaving the file untouched, and any edit made that way will be reverted. If the file needs changing, stop, tell the user exactly what you would have changed, and let them decide. Reading TODO.md is fine."
    }
  }'
  exit 0
}

case "$tool" in
  Write | Edit | MultiEdit | NotebookEdit)
    path=$(echo "$input" | jq -r '.tool_input.file_path // ""')
    shopt -s nocasematch
    # An `if` rather than `[[ ... ]] && deny`: the && form leaves the script
    # exiting 1 whenever the file is allowed, which Claude Code reports as a
    # hook error on every single write.
    if [[ "${path##*/}" == "todo.md" ]]; then
      deny
    fi
    ;;
  Bash)
    command=$(echo "$input" | jq -r '.tool_input.command // ""')
    echo "$command" | grep -Eqi 'todo\.md' || exit 0
    # Leading class excludes alphanumerics, _ . / and - so these only match a
    # command in its own right; python[0-9.]* covers python3 and friends.
    writers='(^|[^[:alnum:]_./-])(tee|touch|sd|perl|python[0-9.]*|ruby|node|bun|tsx|deno|uv|osascript|cp|mv|dd|patch|install|ex|vim?)([^[:alnum:]_-]|$)'
    sed_in_place='(^|[^[:alnum:]_./-])sed[^|;&]*[[:space:]]-i'
    if echo "$command" | grep -Eqi "$writers|$sed_in_place|>|<<"; then
      deny
    fi
    ;;
esac

exit 0
