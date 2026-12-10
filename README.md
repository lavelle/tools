# tools

Command-line tools and coding agent guards I use every day, published one package at a time.

## For coding agents

| Package |  |
| --- | --- |
| [agent-guards](packages/agent-guards) | Hooks that stop Claude Code, opencode and pi killing processes, running `rm -rf`, hanging on stdin, reading `.env` files, pushing to `main` or leaking your email address. Commands are parsed with shfmt, not pattern-matched. Also notifications, command history, one status line for all three agents, and one MCP server list synced to each. |
| [senv](packages/senv) | Use the secrets in `.env` files in commands without ever printing them, so an agent can deploy or call an API without seeing the key. |
| [portly](packages/portly) | Every dev server on the machine on a fixed port, supervised by process-compose, with a dashboard. Agents run `portly ensure shop` instead of starting servers themselves. |
| [dev](packages/dev) | One tmux session per repo: an agent, a shell and a dev server, in the same layout every time. |
| [lint-agent](packages/lint-agent) | Lints `.claude/skills/` for structure and frontmatter. |

## For a Mac

| Package |  |
| --- | --- |
| [clip](packages/clip) | Convert the clipboard between rich text, markdown, HTML, tables and CSV. |
| [mdview](packages/mdview) | Render markdown in the browser, with modes for pasting into Google Docs and for printing. |
| [macperms](packages/macperms) | Keep notification permissions and login items in a config file, and check the Mac against it. |
| [usbutil](packages/usbutil) | Fix USB devices that stopped showing up, by power-cycling their hub port. |
| [LeftBar](https://github.com/lavelle/leftbar) | System stats in the empty left half of the menu bar. (Its own repo, as a Swift app.) |

## For everything else

| Package |  |
| --- | --- |
| [hass](packages/hass) | A Home Assistant CLI: lights, blinds and Sonos by name, the registries, integrations, history, health checks, and a restart that refuses to lose anything. |
| [goog](packages/goog) | Gmail, Google Calendar and Google Contacts from the command line, through your own OAuth app. |

## Install

Each package is on npm under `@lavelle/`, for example `pnpm add -g @lavelle/portly`. The Claude Code plugins install from this repo as a marketplace:

```
/plugin marketplace add lavelle/tools
/plugin install agent-guards@lavelle-tools
```

## Development

```sh
pnpm install
pnpm verify      # typecheck, lint, test, build
```

A pnpm workspace with one package per tool, built with tsup, tested with vitest, and released with changesets. Node 20 or later.

## Licence

MIT
