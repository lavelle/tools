#!/usr/bin/env bash
# PreToolUse hook - blocks recursive rm (rm -r, rm -rf, rm -R, rm --recursive).
#
# Parsed with shfmt the same way as deny-kill.sh: every simple command in the
# tree is checked, including those in pipelines, subshells, $(...), and scripts
# passed to "bash -c", "sh -c", "zsh -c" and "eval". A call denies when it
# contains the word "rm" (so "sudo rm" and "xargs rm" are caught) followed,
# before any "--", by a short flag cluster containing r or R, or --recursive.
# "git rm -r" is left alone, since it only touches tracked files.
#
# If shfmt cannot parse the command, fall back to matching the raw text, so a
# parse failure blocks too much rather than too little.

set -euo pipefail

# Skip this guard when its name is listed in AGENT_GUARDS_DISABLE (comma-separated).
[[ ",${AGENT_GUARDS_DISABLE:-}," == *",$(basename "$0" .sh),"* ]] && exit 0

input=$(cat)
command=$(echo "$input" | jq -r '.tool_input.command // ""')

fallback_pattern='(^|[^[:alnum:]_./-])rm[[:space:]]+(.*[[:space:]])?(-[[:alpha:]]*[rR]|--recursive)'

# Prints "deny" if the tree contains a recursive rm, then one JSON string per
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
  def recursive_flag:
    . != null and (. == "--recursive" or test("^-[A-Za-z]*[rR]"));
  def recursive_rm:
    . as $args
    | any(range(0; length);
        . as $i
        | ($args[$i] | base) == "rm"
          and ($i == 0 or $args[$i - 1] != "git")
          and ($args[$i + 1:]
               | (index("--") // length) as $end
               | any(.[:$end][]; recursive_flag)));

  [.. | objects | select(.Type == "CallExpr") | [.Args[]? | word]] as $calls
  | (if any($calls[]; recursive_rm) then "deny" else empty end),
    ($calls[]
     | select(length > 1)
     | if (.[0] | base | IN("bash", "sh", "zsh", "dash")) then
         (index("-c") // null) as $i
         | if $i != null and .[$i + 1] != null then .[$i + 1] | tojson else empty end
       elif .[0] == "eval" then .[1:] | map(. // "") | join(" ") | tojson
       else empty end)
'

has_recursive_rm() {
  local cmd=$1 depth=$2 tree result line
  # Scripts nested this deep are not worth reading; deny them.
  if ((depth > 5)); then
    return 0
  fi
  if ! tree=$(printf '%s' "$cmd" | shfmt -ln bash --to-json 2>/dev/null); then
    echo "$cmd" | grep -Eq "$fallback_pattern"
    return
  fi
  result=$(echo "$tree" | jq -r "$jq_program")
  while IFS= read -r line; do
    [[ -z $line ]] && continue
    if [[ $line == deny ]]; then
      return 0
    fi
    if has_recursive_rm "$(echo "$line" | jq -r '.')" $((depth + 1)); then
      return 0
    fi
  done <<<"$result"
  return 1
}

if has_recursive_rm "$command" 0; then
  jq -n '{
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: "Recursive rm (rm -r, rm -rf) is not allowed. Use a safer way instead: move the directory to the Trash with `trash <path>` where it is installed, or delete each file by name with `rm <file>` and then remove the empty directory with `rmdir <dir>`. Do NOT look for a way around this block with find -delete, python, node or any other tool. If a large tree has to go, say so and let the user run the command themselves."
    }
  }'
fi
