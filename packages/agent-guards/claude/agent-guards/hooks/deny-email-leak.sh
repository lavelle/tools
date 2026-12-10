#!/usr/bin/env bash
# PreToolUse hook - blocks tool calls that would send the user's email address
# to a third party, such as a curl User-Agent of "tool/1.0 (me@example.com)".
#
# WebFetch and WebSearch are denied if the address appears anywhere in their
# input. Bash is denied if the address appears alongside anything that makes a
# network request: a URL, or a network client such as curl, wget, ssh, or an
# HTTP library called from a script. Local uses such as `rg <address>` or
# `git config user.email` are left alone.
#
# The address is matched case-insensitively, and also in its URL-encoded form
# with %40 in place of the @.
#
# The addresses protected are `git config --global user.email`, plus any listed
# in AGENT_GUARDS_EMAILS (comma-separated).

set -euo pipefail

# Skip this guard when its name is listed in AGENT_GUARDS_DISABLE (comma-separated).
[[ ",${AGENT_GUARDS_DISABLE:-}," == *",$(basename "$0" .sh),"* ]] && exit 0

emails=()
if git_email=$(git config --global user.email 2>/dev/null) && [[ -n $git_email ]]; then
  emails+=("$git_email")
fi
IFS=',' read -r -a extra_emails <<<"${AGENT_GUARDS_EMAILS:-}"
# The ${a[@]+...} form keeps an empty array from tripping set -u in bash 3.2.
for email in ${extra_emails[@]+"${extra_emails[@]}"}; do
  email=${email// /}
  [[ -n $email ]] && emails+=("$email")
done
((${#emails[@]} > 0)) || exit 0

input=$(cat)
tool=$(echo "$input" | jq -r '.tool_name // ""')
text=$(echo "$input" | jq -r '.tool_input | tostring')

network_pattern='(^|[^[:alnum:]_-])(https?:|curl|wget|xh|http|httpie|nc|ncat|telnet|ssh|scp|sftp|rsync|requests|urllib|httpx|aiohttp|axios|fetch|gh)([^[:alnum:]_-]|$)'

contains_email() {
  local email encoded
  for email in "${emails[@]}"; do
    encoded=${email/@/%40}
    if grep -Fqi -e "$email" -e "$encoded" <<<"$text"; then
      return 0
    fi
  done
  return 1
}

deny() {
  jq -n '{
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: "This call would send the user'"'"'s email address to a third party. Never put it in a User-Agent, header, query string, request body or search query, even where an API asks for contact details. Use a generic User-Agent such as \"my-script/1.0\" instead, and do NOT look for a way around this block. If a service refuses to work without a contact address, stop and ask the user."
    }
  }'
}

contains_email || exit 0

case "$tool" in
  WebFetch | WebSearch)
    deny
    ;;
  Bash)
    if grep -Eqi "$network_pattern" <<<"$text"; then
      deny
    fi
    ;;
esac
