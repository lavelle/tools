#!/usr/bin/env bash
# PreToolUse hook - prompts before any git push that could update a protected
# branch: dev, main or master, or the list in AGENT_GUARDS_PROTECTED_BRANCHES.
# Pair it with an allow rule for `Bash(git push *)`, so pushes to any other
# branch go through without a prompt.
#
# The command is parsed with shfmt, and every `git ... push` call in it is
# checked. A push asks when:
#   - a refspec's destination is a protected branch (including +main,
#     HEAD:main, refs/heads/main and `--delete main`)
#   - it uses --all, --mirror or --branches
#   - it names no refspec, or pushes HEAD, and the current branch is protected,
#     detached or cannot be read
#   - any word in it is not a plain literal (a $variable, a $(...)), since the
#     branch it names cannot be known in advance
#
# Anything the parse cannot account for asks rather than allows: a command
# shfmt cannot parse, a push hidden inside `bash -c` or `eval`, or a push with
# no refspec after a `cd`, which would change which repo's branch matters.

set -euo pipefail

# Skip this guard when its name is listed in AGENT_GUARDS_DISABLE (comma-separated).
[[ ",${AGENT_GUARDS_DISABLE:-}," == *",$(basename "$0" .sh),"* ]] && exit 0

input=$(cat)
command=$(echo "$input" | jq -r '.tool_input.command // ""')
cwd=$(echo "$input" | jq -r '.cwd // ""')

# Protected branches, comma-separated. Regex metacharacters in a name are
# escaped, so "release/1.x" matches only itself.
branches=${AGENT_GUARDS_PROTECTED_BRANCHES:-dev,main,master}
branches=${branches// /}
escaped=$(printf '%s' "$branches" | sed -E 's/[][\.*^$+?(){}|/]/\\&/g')
protected_re="^(${escaped//,/|})$"
branch_list=${branches//,/, }

ask() {
  jq -n --arg why "$1" --arg branches "$branch_list" '{
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "ask",
      permissionDecisionReason: ("Pushing to a protected branch (" + $branches + ") needs the user'"'"'s approval: " + $why)
    }
  }'
  exit 0
}

# Cheap exit for the vast majority of commands.
if ! echo "$command" | grep -Eq '(^|[^[:alnum:]_-])push([^[:alnum:]_-]|$)'; then
  exit 0
fi

if ! tree=$(printf '%s' "$command" | shfmt -ln bash --to-json 2>/dev/null); then
  ask "the command could not be parsed"
fi

# One line per call: a JSON array of its words, with null for any word that is
# not a plain literal.
# shellcheck disable=SC2016
calls=$(echo "$tree" | jq -c '
  def part:
    if .Type == "Lit" or .Type == "SglQuoted" then .Value
    elif .Type == "DblQuoted" then
      [.Parts[]? | if .Type == "Lit" then .Value else null end]
      | if any(. == null) then null else join("") end
    else null end;
  def word: [.Parts[]? | part] | if any(. == null) then null else join("") end;
  .. | objects | select(.Type == "CallExpr") | [.Args[]? | word] | select(length > 0)
')

saw_cd=false

while IFS= read -r call; do
  [[ -z $call ]] && continue
  first=$(echo "$call" | jq -r '.[0] // "" | sub(".*/"; "")')

  if [[ $first == cd || $first == pushd ]]; then
    saw_cd=true
    continue
  fi
  if [[ $first =~ ^(bash|sh|zsh|dash|eval)$ ]]; then
    ask "a push inside a nested script cannot be checked"
  fi
  [[ $first == git ]] || continue

  # Split git's global options from the subcommand, keeping any -C directory.
  n=$(echo "$call" | jq 'length')
  dir=$cwd
  i=1
  sub=""
  while ((i < n)); do
    w=$(echo "$call" | jq -r ".[$i] // \"\"")
    case "$w" in
      -C)
        dir=$(echo "$call" | jq -r ".[$((i + 1))] // \"\"")
        i=$((i + 2))
        ;;
      -c | --git-dir | --work-tree | --namespace)
        i=$((i + 2))
        ;;
      -*) i=$((i + 1)) ;;
      *)
        sub=$w
        break
        ;;
    esac
  done
  [[ $sub == push ]] || continue

  if echo "$call" | jq -e 'any(. == null)' >/dev/null; then
    ask "the push uses a variable or substitution, so its target branch is unknown"
  fi

  positional=()
  i=$((i + 1))
  while ((i < n)); do
    w=$(echo "$call" | jq -r ".[$i]")
    case "$w" in
      --all | --mirror | --branches)
        ask "$w pushes every branch"
        ;;
      -o | --push-option | --repo | --receive-pack | --exec)
        i=$((i + 1))
        ;;
      -*) ;;
      *) positional+=("$w") ;;
    esac
    i=$((i + 1))
  done

  # The first positional is the remote; the rest are refspecs.
  check_current=false
  if ((${#positional[@]} <= 1)); then
    check_current=true
  fi
  for spec in "${positional[@]:1}"; do
    dst=${spec#+}
    dst=${dst##*:}
    dst=${dst#refs/heads/}
    if [[ $dst =~ $protected_re ]]; then
      ask "the push targets $dst"
    fi
    if [[ $dst == HEAD || $dst == @ ]]; then
      check_current=true
    fi
  done

  if $check_current; then
    if $saw_cd && [[ $dir == "$cwd" ]]; then
      ask "the command changes directory first, so the current branch cannot be checked"
    fi
    if ! branch=$(git -C "${dir:-.}" symbolic-ref --short -q HEAD 2>/dev/null); then
      ask "the current branch could not be read (detached HEAD or not a repo)"
    fi
    if [[ $branch =~ $protected_re ]]; then
      ask "the current branch is $branch"
    fi
  fi
done <<<"$calls"
exit 0
