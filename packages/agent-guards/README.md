# agent-guards

Guards, notifications, a status line and MCP sync for coding agents: [Claude Code](https://code.claude.com), [opencode](https://opencode.ai) and [pi](https://github.com/earendil-works/pi).

Prompts tell a model what not to do; hooks make sure it doesn't. Each guard here exists because an agent did the thing it blocks, more than once, despite instructions. Each refusal tells the agent what to do instead, so it recovers in one step rather than trying the same command another way.

Commands are parsed into a syntax tree with [shfmt](https://github.com/mvdan/sh) before they are checked, so `sudo kill`, `ps aux | xargs kill`, `bash -c 'rm -rf x'` and `$(cat .env)` are all caught, while a commit message that mentions killing a process is a single quoted word and is left alone. When a command cannot be parsed, the guards fall back to matching the raw text, so a parse failure blocks too much rather than too little. About 400 tests run the real scripts against real commands.

## Contents

| Part | For | What it does |
| --- | --- | --- |
| [`agent-guards` plugin](#the-guards) | Claude Code | Six guards, below |
| [`agent-notify` plugin](#agent-notify) | Claude Code, pi | Desktop notification when the agent finishes or needs you |
| [`agent-history` plugin](#agent-history) | Claude Code | Every command the agent runs, in your shell history format |
| [`deny-todo-write`, `deny-pdf-read` plugins](#optional-guards) | Claude Code | Two optional guards |
| [Status line](#status-line) | Claude Code, opencode, pi | One status line, the same in all three |
| [`agent-mcp`](#agent-mcp) | Claude Code, opencode | One list of MCP servers, synced to each agent |
| [opencode plugins](#opencode) | opencode | The guards and a prose linter |
| [pi extensions](#pi) | pi | Tool guards, the status line and notifications |
| [`streamclip`](#streamclip) | any | Run a long command with live output, clipped after N lines |

## The guards

| Guard | Blocks | The agent is told |
| --- | --- | --- |
| `deny-kill` | `kill`, `pkill`, `killall`, `xkill`, in any position: `sudo kill`, `xargs kill`, `docker kill`, `systemctl kill`, inside `bash -c` and `eval` | Killing processes is not allowed; say what needs stopping and let the user do it |
| `deny-rm-recursive` | `rm -r`, `rm -rf`, `rm -R`, `rm --recursive`, including through `sudo`, `xargs` and `bash -c` | Move the directory to the Trash, or `rm` each file and `rmdir` the directory |
| `deny-stdin-wait` | `cat`, `tee` or `sd` reading a stdin that nothing feeds, such as `cat > file` with no heredoc. The agent's shell keeps stdin open, so these hang until you interrupt them | Give it a file, a heredoc, a here-string or a pipe |
| `deny-env-read` | Reading, searching, editing or printing `.env`, `.env.*`, `.dev.vars` and `.envrc` through any tool, Bash included. Example files (`.env.example`) are allowed | Use [`senv`](../senv) if it is installed; otherwise ask the user |
| `ask-push-protected` | A `git push` that could update `dev`, `main` or `master`: an explicit refspec, `HEAD:main`, `--all`, `--mirror`, a bare `git push` while on a protected branch, or any push whose target cannot be known in advance (`$BRANCH`, `cd` first) | Asks you, rather than denying. Pushes to other branches go through, so you can allow `Bash(git push *)` safely |
| `deny-email-leak` | Your email address in a WebFetch or WebSearch, or in a Bash command that also makes a network request (a URL, `curl`, `wget`, `ssh`, an HTTP library in a script), plain or URL-encoded. Agents like to put it in User-Agent headers | Use a generic User-Agent; ask if a service insists on an address |

Each refusal also says not to look for a way around it. Without that line, models often retry the same thing through `python -c` or a temporary script.

### Install

Needs `jq` and `shfmt` (`brew install jq shfmt`, or your package manager).

```
/plugin marketplace add lavelle/tools
/plugin install agent-guards@lavelle-tools
```

### Settings

Set these in the `env` block of `~/.claude/settings.json`:

| Variable | Default | Effect |
| --- | --- | --- |
| `AGENT_GUARDS_DISABLE` | empty | Comma-separated guard names to skip, e.g. `deny-kill,deny-stdin-wait` |
| `AGENT_GUARDS_PROTECTED_BRANCHES` | `dev,main,master` | Branches `ask-push-protected` protects |
| `AGENT_GUARDS_EMAILS` | empty | Addresses to protect as well as `git config --global user.email` |

## agent-notify

A desktop notification when Claude Code finishes a turn, asks for permission, or is waiting for input. A sound plays only when the task ran for at least 10 seconds, so quick answers stay quiet. pi gets the same notifications through its [extension](#pi).

Uses `terminal-notifier` if installed, then `osascript` on macOS or `notify-send` on Linux.

```
/plugin install agent-notify@lavelle-tools
```

| Variable | Effect |
| --- | --- |
| `AGENT_NOTIFY_COMMAND` | Run this instead of the built-in notifier, with the title as `$1` and the body as `$2` |
| `AGENT_NOTIFY_SOUND_AFTER` | Seconds a task must run before a sound plays (default 10; `never` for silence) |
| `AGENT_NOTIFY_NTFY_TOPIC` | Also push turn-end notifications to this [ntfy](https://ntfy.sh) topic, for your phone |
| `AGENT_NOTIFY_NTFY_SERVER` | ntfy server (default `https://ntfy.sh`) |

## agent-history

Appends every Bash command the agent runs to `~/.agent_history`, in zsh extended history format (`: 1733750000:0;pnpm test`). Search it with `fzf`, or load it into a shell with `fc -R ~/.agent_history` to rerun what the agent ran.

```
/plugin install agent-history@lavelle-tools
```

## Optional guards

- **`deny-todo-write`**: stops the agent creating or editing a `TODO.md`, through the file tools or Bash. For people who keep their own task list in the repo and do not want the agent ticking things off.
- **`deny-pdf-read`**: stops the Read tool opening PDFs, which can spend a large part of the context window on one file, and points the agent at `pdftotext`.

## Status line

One line, laid out the same in Claude Code, opencode and pi:

```
alice@mac:~/code/app (main) [acct:@gmail] [❖ Opus 5.5@high] [45,000 tok (23%)] [cache: warm (15m left)] [5h: 23%/7d: 71%] [v2.1.340]
```

- Model glyph and colour by family, and the effort level.
- Tokens in context and the share of the window used.
- Claude Code: whether the prompt cache is warm, and once more than half its lifetime has passed, how many minutes are left. This tells you whether a reply now will be cheap.
- Claude Code: the 5-hour and 7-day rate limits, green, amber, then red.
- OpenRouter models in opencode and pi: the key's spend today and this month, against its limit, in place of the rate limits.
- The installed version, and the latest when an update is out. The check is cached for an hour and never delays drawing the line.

Claude Code: install the package (`pnpm add -g @lavelle/agent-guards`), then in `~/.claude/settings.json`:

```json
"statusLine": { "type": "command", "command": "claude-statusline", "refreshInterval": 60 }
```

`refreshInterval` redraws the line every minute while idle, so the cache countdown keeps moving. opencode and pi: see below.

## agent-mcp

Keeps one list of MCP servers and writes it into each agent's config, so adding a server is one edit rather than one per agent.

```sh
pnpm add -g @lavelle/agent-guards
agent-mcp example > ~/.config/agent-mcp/agent-mcp.config.json   # then edit it
agent-mcp sync --dry-run
agent-mcp sync
```

```json5
{
  servers: [
    { name: 'linear', type: 'remote', url: 'https://mcp.linear.app/mcp' },
    {
      name: 'vercel',
      type: 'remote',
      url: 'https://mcp.vercel.com',
      // opencode only. Claude Code uses its own OAuth flow.
      headers: { Authorization: 'Bearer {env:VERCEL_TOKEN}' },
    },
    { name: 'chrome-devtools', type: 'local', command: ['chrome-devtools-mcp', '--autoConnect'] },
  ],
  // Optional: other Claude Code config dirs (CLAUDE_CONFIG_DIR) to sync too.
  claudeConfigDirs: ['~/.claude-work'],
}
```

For Claude Code it runs `claude mcp add --scope user` and `claude mcp remove`, rather than editing `~/.claude.json` directly: that file holds all of Claude Code's state and is written by every running session. For opencode it sets each server under `mcp.servers` in `opencode.json` and leaves every other key and server alone. Remote servers get no auth headers in Claude Code, which runs its own OAuth flow, so no token is stored in plain text there.

## opencode

Point opencode at the plugin directories, or copy them into `~/.config/opencode/plugins/`:

- **`src/opencode/deny-dangerous`**: the kill, `rm -rf`, TODO and PDF guards, ported to opencode's `execute.before` hook. `OPENCODE_DENY_DANGEROUS=off` disables it.
- **`src/opencode/writing-rules`**: a prose linter for what the agent writes to files, commit messages and PR bodies. It blocks the subset of [docs/writing-rules.md](docs/writing-rules.md) that a regular expression can decide: filler such as "genuinely" and "it's worth noting", figurative "landscape" and "delve", manufactured "not X, but Y" contrast, and emoji. Rules are chosen for precision over recall, since a guard that fires on ordinary technical writing gets switched off. `OPENCODE_WRITING_LINT=off` disables it; `prose-lint-skip` anywhere in a call lets that one through.
- **`src/opencode/statusline`**: the status line, as a row under the prompt.

## pi

Add the extensions to pi's `extensions` setting:

- **`src/pi/tool-guards.ts`**: three guards for failures seen in long pi sessions with smaller models. It redirects bare `rg`, `grep`, `find`, `cat` and `head` to pi's typed tools, whose structured parameters leave no flags to fumble (`rg -r "a\|b"` silently treats the next word as a replacement string and matches nothing). After two empty searches in a row, it tells the model to suspect the command rather than the repo. After each write or edit, it runs the project's ESLint or shellcheck on the file and, if that fails, appends the errors to the edit's result, so the model fixes them straight away instead of declaring the work done untested.
- **`src/pi/statusline.ts`**: the status line, in place of pi's footer.
- **`src/pi/notification.ts`**: the `agent-notify` notifications.

## streamclip

```sh
streamclip -n 50 -- pnpm test
```

Runs a command with live, unbuffered output, and stops printing after N lines while letting the command finish. For an agent this beats piping through `tail` or `head`, which hide all progress until the command exits, so a stall looks the same as slow progress. Needs `unbuffer` (from `expect`).

## Licence

MIT
