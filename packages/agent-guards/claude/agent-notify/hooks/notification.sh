#!/usr/bin/env bash
# Desktop notification when an agent finishes a turn or is waiting for input.
#
# Two calling conventions:
#   pi          - its notification extension passes <event_name> <project> as args
#   Claude Code - its hooks (Stop, Notification, PermissionRequest) pass the hook
#                 JSON on stdin
#
# A sound plays only when the task ran for at least AGENT_NOTIFY_SOUND_AFTER
# seconds (default 10), so quick answers stay quiet. mark-task-start.sh records
# when the task started. Each agent gets its own start marker, so a turn ending
# in one agent does not reset the timer of a task still running in another.
#
# Settings, all optional, as environment variables:
#   AGENT_NOTIFY_COMMAND      Command run instead of the built-in notifier, with
#                             the title as $1 and the body as $2.
#   AGENT_NOTIFY_SOUND_AFTER  Seconds a task must run before a sound plays
#                             (default 10; set to "never" for silence).
#   AGENT_NOTIFY_NTFY_TOPIC   Also push turn-end notifications to this ntfy topic.
#   AGENT_NOTIFY_NTFY_SERVER  ntfy server (default https://ntfy.sh).

set -uo pipefail

[[ ",${AGENT_GUARDS_DISABLE:-}," == *",notification,"* ]] && exit 0

input=""
if [[ $# -ge 2 ]]; then
  agent="pi"
  hook_event="$1"
  project="$2"
else
  agent="claude"
  input=$(cat)
  hook_event=$(echo "$input" | jq -r '.hook_event_name // "unknown"')
  project=$(basename "$(echo "$input" | jq -r '.cwd // ""')")
fi

marker="${TMPDIR:-/tmp}/agent-notify-${agent}-task-start"

# Only turn-ending events reset the timer. A mid-task notification (waiting on a
# permission prompt) leaves the marker alone, so the elapsed time is kept.
clear_marker=false

case "$hook_event" in
  Stop | agent_end)
    title="Task finished"
    clear_marker=true
    ;;
  Exit)
    title="Agent exited"
    clear_marker=true
    ;;
  SessionSwitch)
    title="Session switched"
    clear_marker=true
    ;;
  PermissionRequest)
    tool=$(echo "$input" | jq -r '.tool_name // "unknown"')
    title="Waiting for approval: ${tool}"
    ;;
  *)
    title="Waiting for input"
    ;;
esac
body="${project:-agent} (${agent})"

notify() {
  if [[ -n ${AGENT_NOTIFY_COMMAND:-} ]]; then
    # Word-split on purpose, so the setting can carry flags.
    # shellcheck disable=SC2086
    ${AGENT_NOTIFY_COMMAND} "$title" "$body"
  elif command -v terminal-notifier >/dev/null 2>&1; then
    terminal-notifier -title "$title" -message "$body" -group "agent-notify-$agent" >/dev/null
  elif command -v osascript >/dev/null 2>&1; then
    osascript -e 'on run argv' -e 'display notification (item 2 of argv) with title (item 1 of argv)' \
      -e 'end run' "$title" "$body" >/dev/null
  elif command -v notify-send >/dev/null 2>&1; then
    notify-send --app-name="$agent" "$title" "$body"
  fi
}

play_sound() {
  if command -v afplay >/dev/null 2>&1; then
    [[ $(osascript -e 'output muted of (get volume settings)' 2>/dev/null) == "true" ]] && return
    afplay --volume 0.25 /System/Library/Sounds/Tink.aiff &
  elif command -v canberra-gtk-play >/dev/null 2>&1; then
    canberra-gtk-play --id=complete >/dev/null 2>&1 &
  elif command -v paplay >/dev/null 2>&1 && [[ -f /usr/share/sounds/freedesktop/stereo/complete.oga ]]; then
    paplay /usr/share/sounds/freedesktop/stereo/complete.oga &
  fi
}

notify

sound_after=${AGENT_NOTIFY_SOUND_AFTER:-10}
if [[ $sound_after != never ]]; then
  if [[ -f $marker ]]; then
    elapsed=$(($(date +%s) - $(cat "$marker")))
    ((elapsed >= sound_after)) && play_sound
  else
    # No marker means the duration is unknown; play to be safe.
    play_sound
  fi
fi

if [[ $clear_marker == true ]]; then
  rm -f "$marker"
  if [[ -n ${AGENT_NOTIFY_NTFY_TOPIC:-} ]]; then
    curl -s -H "Title: ${title}" -d "$body" \
      "${AGENT_NOTIFY_NTFY_SERVER:-https://ntfy.sh}/${AGENT_NOTIFY_NTFY_TOPIC}" >/dev/null &
  fi
fi
exit 0
