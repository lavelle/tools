# dev

One tmux session per repo, with a coding agent, a shell and an optional dev server laid out the same way every time.

<!-- VHS recording of dev, dev -s "pnpm dev" and dev -c goes here. -->

```sh
cd ~/code/shop
dev                       # agent above, shell below
dev -s "pnpm dev"         # agent on the left; shell and server on the right
dev -c                    # a second agent beside the first
```

Run `dev` again in the same repo and it reattaches to the session instead of making another. Sessions are named after the repo, so `tmux ls` reads like a list of projects. `dev -N` starts a second session for the same repo (`shop-2`), for two lines of work at once.

```
  Without -s:           With -s:              With -c and -s:
  +-----------------+  +-----------+-------+  +---------+---------+
  |      agent      |  |           | shell |  | agent   | agent2  |
  +-----------------+  |   agent   +-------+  +---------+---------+
  |      shell      |  |           |server |  | shell   | server  |
  +-----------------+  +-----------+-------+  +---------+---------+
```

There are heavier tools for running many agents in tmux, with dashboards, worktrees and task queues. `dev` is the small one: no daemon, no state outside tmux, and one command to remember.

## Install

```sh
pnpm add -g @lavelle/dev
```

Needs tmux. Works with any agent that runs in a terminal: Claude Code (the default), opencode, Codex, pi, Aider, or a plain shell.

## Config

A `.dev.json` in the repo root sets that repo's defaults. Flags override it.

```json
{ "server": "pnpm dev", "serverDir": "./frontend", "name": "shop", "agent": "opencode" }
```

| Field |  |
| --- | --- |
| `server` | The command for the server pane. |
| `serverDir` | Where to run it, relative to the repo root. |
| `name` | The session name, instead of the repo's directory name. |
| `agent` | The agent command. Otherwise `$DEV_AGENT`, otherwise `claude`. |
| `portly` | A [portly](../portly) group or service. The server pane starts it through portly and follows its logs, so the servers outlive the session and keep their fixed ports. |

## Commands

| Command |  |
| --- | --- |
| `dev [-s CMD] [-d DIR] [--agent CMD]` | Open or reattach to this repo's session. |
| `dev -a [-s CMD]` | Add a server pane to the current session. |
| `dev -c` | Add a second agent pane. |
| `dev -N` | Start another session for this repo. |
| `dev -l` | List dev sessions. |
| `dev -k` | Kill this repo's sessions. |
| `dev shutdown` | List every tmux pane and the servers listening in it, ask once, then stop them all and the tmux server. Useful after changing `PATH` or shell startup files, when every pane needs a fresh shell. |

If you close panes, running `dev` inside a session that is down to one pane puts the layout back.

## Licence

MIT
