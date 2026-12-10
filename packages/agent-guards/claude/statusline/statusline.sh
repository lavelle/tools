#!/usr/bin/env bash
# Claude Code status line:
#   user@host:dir (branch) [acct:@domain] [model@effort] [tokens (context %)]
#   [cache: warm/cold (minutes left)] [5h/7d rate limits] [version -> latest]
# See statusline-input.ts for the input JSON schema when adding new fields.
#
# Set it in ~/.claude/settings.json:
#   "statusLine": { "type": "command", "command": "/path/to/statusline.sh", "refreshInterval": 60 }
# refreshInterval re-runs it while idle, so the cache countdown keeps moving.
#
# Needs jq and git. Set STATUSLINE_DEBUG_LOG to a file path to append each
# input payload to it, which helps when adding fields.

input=$(cat)
[ -n "${STATUSLINE_DEBUG_LOG:-}" ] && echo "$input" >>"$STATUSLINE_DEBUG_LOG"
dir=$(echo "$input" | jq -r '.workspace.current_dir')
model=$(echo "$input" | jq -r '.model.display_name')
effort=$(echo "$input" | jq -r '.effort.level // empty')
tokens=$(echo "$input" | jq -r '(.context_window.total_input_tokens // 0) + (.context_window.total_output_tokens // 0)')
ctx_pct=$(echo "$input" | jq -r '
  if (.context_window.context_window_size // 0) > 0
  then (((.context_window.total_input_tokens // 0) + (.context_window.total_output_tokens // 0))
        / .context_window.context_window_size * 100 | round)
  else empty end')
cache_warm=$(echo "$input" | jq -r '.prompt_cache.warm // false')
five_hour=$(echo "$input" | jq -r '.rate_limits.five_hour.used_percentage // empty')
seven_day=$(echo "$input" | jq -r '.rate_limits.seven_day.used_percentage // empty')
version=$(echo "$input" | jq -r '.version // empty')
git_branch=$(cd "$dir" 2>/dev/null && git branch --show-current 2>/dev/null)
display_dir=${dir/#$HOME/\~}
user=$(whoami)
host=$(hostname -s)

# The signed-in account's email domain, e.g. "@gmail", from the global config of
# the config dir in use (~/.claude.json when CLAUDE_CONFIG_DIR is unset).
claude_json=${CLAUDE_CONFIG_DIR:+$CLAUDE_CONFIG_DIR/.claude.json}
account=$(jq -r '.oauthAccount.emailAddress // empty | sub("^[^@]*"; "") | sub("\\.[^.]*$"; "")' \
  "${claude_json:-$HOME/.claude.json}" 2>/dev/null)

# Text-presentation glyphs, not emoji, so they stay one cell wide in the bar.
case $(printf '%s' "$model" | tr '[:upper:]' '[:lower:]') in
  *haiku*) model_icon='✧'; model_colour='1;36' ;;
  *sonnet*) model_icon='✦'; model_colour='1;32' ;;
  *opus*) model_icon='❖'; model_colour='1;38;5;173' ;;
  *fable*) model_icon='❈'; model_colour='1;33' ;;
  *) model_icon='◆'; model_colour='1;37' ;;
esac

# Latest release of the native channel, cached for an hour and refreshed in the
# background so the status line never waits on the network.
latest_version() {
  local dir="${XDG_CACHE_HOME:-$HOME/.cache}/claude-statusline" file
  file="$dir/latest-version"
  mkdir -p "$dir"
  if [ -z "$(find "$file" -mmin -60 2>/dev/null)" ]; then
    touch "$file"
    (
      v=$(curl -fsS --max-time 5 https://downloads.claude.ai/claude-code-releases/latest 2>/dev/null)
      [[ $v =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] && printf '%s' "$v" >"$file"
    ) >/dev/null 2>&1 &
    disown
  fi
  cat "$file" 2>/dev/null
}

# Green well inside the allowance, amber approaching it, red near the cap.
limit_colour() {
  if [ "$1" -ge 90 ]; then
    printf '1;31'
  elif [ "$1" -ge 60 ]; then
    printf '1;33'
  else
    printf '1;32'
  fi
}

printf '\033[2m%s@%s\033[0m:\033[1;34m%s\033[0m' "$user" "$host" "$display_dir"
[ -n "$git_branch" ] && printf ' \033[2m(\033[0m\033[1;35m%s\033[0m\033[2m)\033[0m' "$git_branch"
[ -n "$account" ] && printf ' \033[2m[acct:\033[0m\033[1;36m%s\033[0m\033[2m]\033[0m' "$account"
if [ -n "$effort" ]; then
  printf ' \033[2m[\033[0m\033[%sm%s %s\033[0m\033[2m@\033[0m\033[%sm%s\033[0m\033[2m]\033[0m' "$model_colour" "$model_icon" "$model" "$model_colour" "$effort"
else
  printf ' \033[2m[\033[0m\033[%sm%s %s\033[0m\033[2m]\033[0m' "$model_colour" "$model_icon" "$model"
fi
if [ -n "$ctx_pct" ]; then
  printf ' \033[2m[\033[0m\033[1;33m%'"'"'d tok\033[0m \033[2m(\033[0m\033[1;33m%d%%\033[0m\033[2m)]\033[0m' "$tokens" "$ctx_pct"
else
  printf ' \033[2m[\033[0m\033[1;33m%'"'"'d tok\033[0m\033[2m]\033[0m' "$tokens"
fi
# Seconds left before the cache expires, and the TTL in seconds ("1h" or "5m").
# Once more than half the TTL has passed (30m of a 1h TTL), show the minutes left.
cache_left=$(echo "$input" | jq -r '(.prompt_cache.expires_at // 0) - now | floor')
cache_ttl=$(echo "$input" | jq -r '.prompt_cache.ttl // "" |
  if test("^[0-9]+h$") then (.[:-1] | tonumber * 3600)
  elif test("^[0-9]+m$") then (.[:-1] | tonumber * 60)
  else 0 end')
if [ "$cache_warm" = "true" ] && [ "$cache_left" -le 0 ]; then
  cache_warm=false
fi
if [ "$cache_warm" = "true" ] && [ "$cache_ttl" -gt 0 ] && [ $((cache_left * 2)) -lt "$cache_ttl" ]; then
  cache_mins=$(((cache_left + 59) / 60))
  if [ "$cache_mins" -le 5 ]; then cache_colour='1;31'; else cache_colour='1;33'; fi
  printf ' \033[2m[cache:\033[0m\033[1;32mwarm\033[0m \033[2m(\033[0m\033[%sm%dm left\033[0m\033[2m)]\033[0m' "$cache_colour" "$cache_mins"
elif [ "$cache_warm" = "true" ]; then
  printf ' \033[2m[cache:\033[0m\033[1;32mwarm\033[0m\033[2m]\033[0m'
else
  printf ' \033[2m[cache:\033[0m\033[1;31mcold\033[0m\033[2m]\033[0m'
fi
if [ -n "$five_hour" ] && [ -n "$seven_day" ]; then
  five_hour=$(printf '%.0f' "$five_hour")
  seven_day=$(printf '%.0f' "$seven_day")
  printf ' \033[2m[5h: \033[0m\033[%sm%d%%\033[0m\033[2m/7d: \033[0m\033[%sm%d%%\033[0m\033[2m]\033[0m' \
    "$(limit_colour "$five_hour")" "$five_hour" "$(limit_colour "$seven_day")" "$seven_day"
fi
if [ -n "$version" ]; then
  latest=$(latest_version)
  if [ -z "$latest" ] || [ "$latest" = "$version" ]; then
    printf ' \033[2m[v\033[0m\033[1;32m%s\033[0m\033[2m]\033[0m' "$version"
  else
    printf ' \033[2m[v\033[0m\033[1;33m%s\033[0m\033[2m -> \033[0m\033[1;32m%s\033[0m\033[2m]\033[0m' "$version" "$latest"
  fi
fi
