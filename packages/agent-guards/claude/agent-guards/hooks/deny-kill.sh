#!/usr/bin/env bash
# PreToolUse hook - blocks any Bash command that kills a process.
#
# The command is parsed with shfmt into a syntax tree, and every simple command
# in it (including those inside pipelines, subshells and $(...)) is checked
# word by word. A word that is exactly one of the kill commands denies the call,
# in any position, so wrappers like "sudo kill", "xargs kill", "docker kill" and
# "systemctl kill" are caught. Quoted text such as a commit message is a single
# word, so a message that mentions killing something is not a match. Scripts
# passed to "bash -c", "sh -c", "zsh -c" and "eval" are parsed the same way.
#
# If shfmt cannot parse the command, fall back to matching the word anywhere in
# the raw text, so a parse failure blocks too much rather than too little.

set -euo pipefail

# Skip this guard when its name is listed in AGENT_GUARDS_DISABLE (comma-separated).
[[ ",${AGENT_GUARDS_DISABLE:-}," == *",$(basename "$0" .sh),"* ]] && exit 0

input=$(cat)
command=$(echo "$input" | jq -r '.tool_input.command // ""')

# Leading class excludes alphanumerics, _ . / and -, so "skill", "lib/kill" and
# "--kill-after" do not match; trailing class stops "kill" matching "killall",
# which is listed separately.
fallback_pattern='(^|[^[:alnum:]_./-])(kill|pkill|killall|killall5|xkill)([^[:alnum:]_-]|$)'

# Prints "deny" if the tree contains a kill command, then one JSON string per
# nested script (bash -c / eval) that needs checking in turn.
# shellcheck disable=SC2016
jq_program='
  def part:
    if .Type == "Lit" or .Type == "SglQuoted" then .Value
    elif .Type == "DblQuoted" then
      [.Parts[]? | if .Type == "Lit" then .Value else null end]
      | if any(. == null) then null else join("") end
    else null end;
  def word: [.Parts[]? | part] | if any(. == null) then null else join("") end;
  def base: if . == null then null else sub(".*/"; "") end;

  [.. | objects | select(.Type == "CallExpr") | [.Args[]? | word]] as $calls
  | (if any($calls[][]; base | IN("kill", "pkill", "killall", "killall5", "xkill"))
     then "deny" else empty end),
    ($calls[]
     | select(length > 1)
     | if (.[0] | base | IN("bash", "sh", "zsh", "dash")) then
         (index("-c") // null) as $i
         | if $i != null and .[$i + 1] != null then .[$i + 1] | tojson else empty end
       elif .[0] == "eval" then .[1:] | map(. // "") | join(" ") | tojson
       else empty end)
'

has_kill() {
  local cmd=$1 depth=$2 tree result line
  # Scripts nested this deep are not worth reading; deny them.
  if ((depth > 5)); then
    return 0
  fi
  if ! tree=$(printf '%s' "$cmd" | shfmt -ln bash --to-json 2>/dev/null); then
    echo "$cmd" | grep -Eqi "$fallback_pattern"
    return
  fi
  result=$(echo "$tree" | jq -r "$jq_program")
  while IFS= read -r line; do
    [[ -z $line ]] && continue
    if [[ $line == deny ]]; then
      return 0
    fi
    if has_kill "$(echo "$line" | jq -r '.')" $((depth + 1)); then
      return 0
    fi
  done <<<"$result"
  return 1
}

if has_kill "$command" 0; then
  jq -n '{
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: "Killing processes is not allowed. Do not use kill, pkill, killall, or any wrapper that terminates a process, and do NOT look for a way around this block -- not with python, osascript, a temp script, or any other tool. If a process needs stopping, say so and let the user run the command themselves."
    }
  }'
fi
