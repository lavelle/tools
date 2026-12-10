#!/usr/bin/env bash
# PreToolUse hook - blocks Bash commands that would sit waiting on stdin.
#
# The Bash tool's stdin is an open pipe that never receives input or EOF, so a
# command like "cat > file" with no heredoc hangs until the user interrupts it.
# This denies a call to cat, tee or sd that would read stdin when nothing
# supplies it:
#
#   cat   with no file arguments ("-" counts as stdin)
#   tee   always reads stdin
#   sd    with fewer than three positional arguments (find, replace, file...)
#
# Stdin counts as supplied when the command, or any statement enclosing it
# (a { ...; } block, loop or subshell), has an input redirect or heredoc, or
# when it sits on the right-hand side of a pipe.
#
# The command is parsed with shfmt. If it cannot be parsed, the call is
# allowed: this hook guards against a slip, not against anything dangerous.

set -euo pipefail

# Skip this guard when its name is listed in AGENT_GUARDS_DISABLE (comma-separated).
[[ ",${AGENT_GUARDS_DISABLE:-}," == *",$(basename "$0" .sh),"* ]] && exit 0

input=$(cat)
command=$(echo "$input" | jq -r '.tool_input.command // ""')

if ! tree=$(printf '%s' "$command" | shfmt -ln bash --to-json 2>/dev/null); then
  exit 0
fi

# shfmt encodes operators as numbers that may change between versions, so read
# them off a sample command: the input redirects first, then the two pipes.
probe='a <x; a <<E
E
a <<-E
E
a <<<x; a <&3; a <>x; a | b; a |& b'
codes=$(printf '%s' "$probe" | shfmt -ln bash --to-json |
  jq -c '{in: [.. | objects | .Redirs[]?.Op], pipe: [.. | objects | select(.Type == "BinaryCmd") | .Op]}')

# Prints the name of each command that would wait on stdin.
# shellcheck disable=SC2016
jq_program='
  def part:
    if .Type == "Lit" or .Type == "SglQuoted" then .Value
    elif .Type == "DblQuoted" then
      [.Parts[]? | if .Type == "Lit" then .Value else null end]
      | if any(. == null) then null else join("") end
    else null end;
  def word: [.Parts[]? | part] | if any(. == null) then null else join("") end;

  def positional: [.[1:][] | select(. == null or (startswith("-") | not) or . == "-")];

  def waits:
    (.[0] // "" | sub(".*/"; "")) as $name
    | if $name == "cat" then (positional | map(select(. != "-")) | length) == 0
      elif $name == "tee" then true
      elif $name == "sd" then
        # Count positional arguments, skipping the value after -f/--flags and
        # -n/--max-replacements.
        (reduce .[1:][] as $a ({n: 0, skip: false};
          if .skip then .skip = false
          elif $a != null and ($a | test("^(-f|--flags|-n|--max-replacements)$")) then .skip = true
          elif $a != null and ($a | startswith("-")) then .
          else .n += 1 end)
        | .n) < 3
      else false end;

  def scan($fed):
    if type == "array" then .[] | scan($fed)
    elif type != "object" then empty
    elif .Type == null and (has("Cmd") or has("Redirs")) then
      ($fed or any(.Redirs[]?; .Op | IN($codes.in[]))) as $f
      | (.Cmd | scan($f)), (.Redirs[]? | scan(false))
    elif .Type == "BinaryCmd" and (.Op | IN($codes.pipe[])) then
      (.X | scan($fed)), (.Y | scan(true))
    elif .Type == "CallExpr" then
      ([.Args[]? | word] as $args
       | if ($fed | not) and ($args | waits) then $args[0] else empty end),
      # Assigns covers x=$(cat), which has no Args.
      (.Args[]?, .Assigns[]? | scan($fed))
    else .[] | scan($fed) end;

  scan(false)
'

waiting=$(echo "$tree" | jq -r --argjson codes "$codes" "$jq_program" | sort -u | paste -sd, -)

if [[ -n $waiting ]]; then
  jq -n --arg names "$waiting" '{
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: ("This command would hang: " + $names + " reads stdin here, and nothing supplies it, so it would wait forever. Give it a file argument, a heredoc (<<'"'"'EOF'"'"'), a here-string or a pipe, then resend the command.")
    }
  }'
fi
