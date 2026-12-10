<p align="center"><img src="logo.svg" width="96" alt="portly"></p>

# portly

Every dev server on your machine, each on a fixed port, started on demand and supervised in the background.

<!-- Screenshot of the dashboard and a VHS recording of `portly`, `portly ensure shop` and `portly ports` go here. -->

```console
$ portly ensure shop
portly: starting shop-api on :3120
portly: starting shop-web on :3110
ready  shop-api                http://localhost:3120/
ready  shop-web                http://localhost:3110/

$ portly
SERVICE           PORT  STATE     PID     UP      URL
portly
portly-dashboard  3010  ready     1418    3d2h    http://localhost:3010/
Shop
shop-web          3110  ready     46836   2m      http://localhost:3110/
shop-api          3120  ready     19166   2m      http://localhost:3120/
shop-storybook    3130  stopped                   http://localhost:3130/
```

## Why

With a few projects on the go, dev servers pile up: one in a forgotten terminal tab, one that Vite moved to 5174 because 5173 was taken, one a coding agent started in the background and lost track of. portly gives each server one port that never changes, runs it under [process-compose](https://github.com/F1bonacci/process-compose) so it outlives the terminal that asked for it, and answers "is it up, and where?" with one command.

It suits coding agents well. Instead of an agent starting `pnpm dev` itself, waiting an unknown time and guessing the port, it runs `portly ensure <group>`, which starts whatever is not running, waits until each server listens on its port, and prints the URLs. If a server fails, it exits non-zero with the end of the log.

## Install

```sh
brew install f1bonacci/tap/process-compose   # or see its README for Linux
pnpm add -g @lavelle/portly
mkdir -p ~/.config/portly
portly init > ~/.config/portly/portly.config.ts   # then edit it
portly install
```

`portly install` adds a launchd agent (macOS) or a systemd user unit (Linux) that runs the daemon at login and restarts it if it exits. It records your current `PATH` for it, so servers find the same `node`, `pnpm` and version managers as your shell. Run it again after changing `PATH`. `portly uninstall` removes it.

## Config

`~/.config/portly/portly.config.ts` (or `.js`, `.json`, `.json5`, or the path in `$PORTLY_CONFIG`). TypeScript is loaded directly, with no build step.

```ts
import { defineConfig } from '@lavelle/portly';

export default defineConfig({
  groups: {
    shop: {
      name: 'Shop',
      services: {
        web: {
          description: 'Next.js storefront',
          dir: '~/code/shop',
          command: 'pnpm dev',
          port: 3110,
          dependsOn: ['shop-api'],
          cacheDirs: ['.next'],
        },
        api: {
          description: 'Express API',
          dir: '~/code/shop',
          command: 'pnpm dev:api',
          port: 3120,
        },
      },
    },
  },
});
```

A service is named `<group>-<key>`, such as `shop-web`. Commands run with bash from `dir`, with `PORT` set to the service's port. Configure each server to fail when its port is taken (Vite's `strictPort`, an explicit `-p` for Next), so a clash fails loudly rather than moving to another port.

| Service field | Meaning |
| --- | --- |
| `command`, `dir`, `port`, `description` | Required. |
| `path` | Path the dashboard links to. Default `/`. |
| `dependsOn` | Services `ensure` starts first. |
| `optional` | Not started with its group, only when named. |
| `autostart` | Started with the daemon and restarted if it exits. |
| `readyTimeout` | Seconds `ensure` waits for the port. Default 120. |
| `blocked` | Refuse to start, and print this reason. The port stays reserved. |
| `cacheDirs` | Build caches (relative to `dir`) that `restart --clean` deletes. |

| Top-level field | Meaning |
| --- | --- |
| `dashboard` | `{ port }` to move the dashboard from 3010, or `false` to turn it off. |
| `portScheme` | `'3AP0'` to require every port to be 3AP0: A is the app, one group per hundred, and P the process. The port then tells you which project a server belongs to. |

## Commands

| Command |  |
| --- | --- |
| `portly` | Every service, its port, state, PID and uptime, and any conflicts. `--json` for scripts. |
| `portly ensure <targets..>` | Start services or groups unless running, dependencies first, and wait until each is ready. |
| `portly stop <targets..>` / `--all` | Stop them. |
| `portly restart <targets..>` | Restart and wait. `--clean` deletes the build caches while stopped. |
| `portly logs <target> [-f] [-n 100]` | A service's log. |
| `portly ports` | Every listening TCP port on the machine in fzf, with its process, directory and service. Enter opens it in the browser, ctrl-k kills it. |
| `portly check` | Exit non-zero on any config problem or port held by something else. |
| `portly tui` | process-compose's own TUI, attached to the daemon. |
| `portly sync` | Regenerate the process-compose config and reload the daemon. Other commands do this when the config has changed. |
| `portly init`, `install`, `uninstall`, `daemon` | Setup, as above. |

## Using it with a coding agent

Add to your `AGENTS.md` or `CLAUDE.md`:

```md
Never start a dev server yourself. Run `portly ensure <group>`; it starts what is not running, waits until it is ready and prints the URLs. If a build cache is stale (missing generated types, a deleted .next), run `portly restart --clean <service>`.
```

## How it works

portly writes a process-compose project from your config to `~/.local/state/portly/process-compose.yaml`, with every service disabled except the dashboard, and talks to the daemon over its Unix socket. A service counts as ready when a process in its own process tree listens on its port, found with `lsof`. That also lets `portly` report a port held by something outside the tree, such as a server started by hand. Dependencies are started by portly rather than passed to process-compose, so stopping one service never stops another with it. Logs are plain text, one file per service, in `~/Library/Logs/portly` on macOS and `~/.local/state/portly/logs` elsewhere.

## Platforms

macOS and Linux. Needs `process-compose` and `lsof`; `portly ports` also needs `fzf`.

## Licence

MIT
