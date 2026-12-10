#!/usr/bin/env bash
# PreToolUse hook - blocks direct access to env files (.env, .env.*, .dev.vars,
# .envrc) and points to senv, which uses their values without printing them.
#
# File tools are checked by path. Bash commands are parsed with shfmt into a
# syntax tree, as in deny-kill.sh, and every word of every simple command and
# every redirect target is checked for an env file name. Words of a senv
# command are skipped, since senv is the sanctioned route. Example files
# (.env.example, .env.sample, .env.template) are allowed. Scripts passed to
# "bash -c", "sh -c", "zsh -c" and "eval" are parsed the same way.
#
# If shfmt cannot parse the command, fall back to matching the raw text, so a
# parse failure blocks too much rather than too little.
#
# A Read(**/.env*) permission deny rule makes a good fallback; this
# hook exists so the refusal carries a reason and an alternative.

set -euo pipefail

# Skip this guard when its name is listed in AGENT_GUARDS_DISABLE (comma-separated).
[[ ",${AGENT_GUARDS_DISABLE:-}," == *",$(basename "$0" .sh),"* ]] && exit 0

input=$(cat)
tool=$(echo "$input" | jq -r '.tool_name // ""')

# With senv installed (https://github.com/lavelle/tools/tree/main/packages/senv),
# the refusal explains how to use it. Without it, the agent is told to ask.
if command -v senv >/dev/null 2>&1; then
  reason="Do not read, search, edit or print env files (.env, .env.*, .dev.vars, .envrc) directly. Use senv instead: \`senv ls\` lists every key in the repo with its length, prefix and fingerprint; \`senv run -- <cmd> --flag '{{KEY}}'\` or \`senv run --stdin KEY -- <cmd>\` passes a value to a command with its output masked; \`senv set FILE KEY=value\` or \`senv set FILE KEY --clipboard\` writes one; \`senv rm FILE KEY\` removes one. Do NOT look for a way around this block -- not with python, a temp script, a copy of the file, or any other tool. If senv cannot do what you need, stop and ask the user."
else
  reason="Do not read, search, edit or print env files (.env, .env.*, .dev.vars, .envrc) directly: they hold secrets that must not enter the conversation. Do NOT look for a way around this block -- not with python, a temp script, a copy of the file, or any other tool. If you need to know whether a key is set, or need a value used in a command, stop and ask the user."
fi

deny() {
  jq -n --arg reason "$reason" '{
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: $reason
    }
  }'
  exit 0
}

# An env file name as the last component of a path, or after = or : as in
# --env-file=.env. A trailing glob (.env*) counts.
name_regex='(^|[/=:])\.(env|envrc|dev\.vars)([.*][^/]*)?$'
example_regex='\.(example|sample|template)$'

is_env_path() {
  local path=$1
  [[ $path =~ $name_regex ]] && ! [[ $path =~ $example_regex ]]
}

# Prints one JSON string per word to check, then one {"script": ...} object
# per nested script (bash -c / eval). Expansions inside a word count as empty,
# so "$DIR/.env" is checked as "/.env".
# shellcheck disable=SC2016
jq_program='
  def part:
    if .Type == "Lit" or .Type == "SglQuoted" then .Value
    elif .Type == "DblQuoted" then [.Parts[]? | if .Type == "Lit" then .Value else "" end] | join("")
    else "" end;
  def word: [.Parts[]? | part] | join("");
  def base: sub(".*/"; "");

  ([.. | objects | select(.Type == "CallExpr") | [.Args[]? | word]] | map(select(length > 0))) as $calls
  | ($calls[] | select(.[0] | base | . != "senv") | .[] | tojson),
    (.. | objects | select(has("Op") and has("Word") and .Word != null) | .Word | word | tojson),
    ($calls[]
     | select(length > 1)
     | if (.[0] | base | IN("bash", "sh", "zsh", "dash")) then
         (index("-c") // null) as $i
         | if $i != null and .[$i + 1] != null then {script: .[$i + 1]} | tojson else empty end
       elif .[0] == "eval" then {script: (.[1:] | join(" "))} | tojson
       else empty end)
'

fallback_regex='(^|[^[:alnum:]_.-])\.(env|envrc|dev\.vars)([.*][^[:space:]/;|&)]*)?([^[:alnum:]_.-]|$)'

touches_env() {
  local cmd=$1 depth=$2 tree line
  if ((depth > 5)); then
    return 0
  fi
  if ! tree=$(printf '%s' "$cmd" | shfmt -ln bash --to-json 2>/dev/null); then
    printf '%s' "$cmd" | sed -E 's/\.(env|dev\.vars)[^[:space:]]*\.(example|sample|template)//g' | grep -Eq "$fallback_regex"
    return
  fi
  while IFS= read -r line; do
    [[ -z $line ]] && continue
    if [[ $line == '{'* ]]; then
      if touches_env "$(echo "$line" | jq -r '.script')" $((depth + 1)); then
        return 0
      fi
    elif is_env_path "$(echo "$line" | jq -r '.')"; then
      return 0
    fi
  done < <(echo "$tree" | jq -r "$jq_program")
  return 1
}

case "$tool" in
  Read | Edit | Write | MultiEdit)
    path=$(echo "$input" | jq -r '.tool_input.file_path // ""')
    if is_env_path "$path"; then
      deny
    fi
    ;;
  Grep)
    for field in path glob; do
      value=$(echo "$input" | jq -r --arg f "$field" '.tool_input[$f] // ""')
      if is_env_path "$value"; then
        deny
      fi
    done
    ;;
  Bash)
    command=$(echo "$input" | jq -r '.tool_input.command // ""')
    # Cheap pre-check, so most commands never reach shfmt.
    if [[ $command =~ \.(env|envrc|dev\.vars) ]] && touches_env "$command" 0; then
      deny
    fi
    ;;
esac

exit 0
