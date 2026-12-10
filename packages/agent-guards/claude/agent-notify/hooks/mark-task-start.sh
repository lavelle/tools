#!/usr/bin/env bash
# PreToolUse hook - records when the current task started, for notification.sh.
# Only writes the marker if it does not exist yet, so it captures the first tool
# use after the previous turn-ending notification cleared it.

marker="${TMPDIR:-/tmp}/agent-notify-claude-task-start"
if [[ ! -f $marker ]]; then
  date +%s >"$marker"
fi
exit 0
