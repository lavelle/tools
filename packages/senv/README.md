# senv

Use the secrets in a repo's `.env` files in commands without ever printing them.

`senv` is for working alongside a coding agent. The agent can list which keys exist, check that one is set, and pass a value to a command, but no `senv` command prints a value, and any value that turns up in a command's output is masked. The agent can set up a deploy, call an API or rotate a key without the key ever entering its context window or your terminal scrollback.

```console
$ senv ls
FILE       KEY                 LEN  PREFIX     FPRINT
.env       OPENROUTER_API_KEY  73   sk-or-v1…  3fa2c1
.env       PORT                4    <short>    9b07e4
.dev.vars  STRIPE_SECRET_KEY   107  sk_test_…  c1d9a0

$ senv run -- curl -s https://api.example.com/echo -H 'Authorization: Bearer {{OPENROUTER_API_KEY}}'
{"headers":{"authorization":"Bearer [senv:OPENROUTER_API_KEY]"}}
```

Output is masked as it streams, including values split across chunks, and the base64 and URL-encoded forms of each value are masked too. Values shorter than 8 characters (ports, `true`) are left alone, since masking them would garble ordinary output.

## Install

```sh
pnpm add -g @lavelle/senv
```

Requires Node 20 or later.

## Commands

| Command | What it does |
| --- | --- |
| `senv ls` | Lists every key in every env file in the repo, with the value's length, its first 8 characters (only for values of 24 characters or more, so a short password is never half revealed) and a 6-character SHA-256 fingerprint for comparing files. |
| `senv check KEY` | Exits 0 if the key is set and resolves to one value, 1 if it is missing, 2 if two files disagree. |
| `senv run -- CMD ARGS` | Replaces `{{KEY}}` in the arguments with the value, runs the command, and masks the value in its output. |
| `senv run --stdin KEY -- CMD` | Writes the value to the command's stdin instead. Prefer this when the command supports it, since arguments are visible in `ps`. |
| `senv run --env A,B -- CMD` | Exports the keys into the command's environment. |
| `senv set FILE KEY=value` | Writes a value you already know. |
| `senv set FILE KEY --clipboard` | Writes the value on the clipboard, so it never appears in a command line. |
| `senv rm FILE KEY` | Removes a key. |

Always single-quote the placeholder (`'{{KEY}}'`) so the shell passes it through untouched.

## Which files it reads

From the root of the git repository (or the current directory outside one), `senv` finds `.env`, `.env.*`, `.dev.vars`, `.dev.vars.*` and `.envrc` up to six levels deep, skipping `node_modules`, `.git`, `dist`, `build`, `.wrangler`, `.next` and `.turbo`. Files ending in `.example`, `.sample` or `.template` are listed but never used to resolve a key. If a key is set to different values in two files, `senv run` refuses and asks for `--file`.

## What it refuses to run

`senv run` will not run a command that would print the value or run arbitrary code with it, such as `echo`, `printf`, `cat`, `tee`, `env`, `printenv`, pagers and interpreters. It looks through wrappers (`env`, `command`, `exec`, `nice`, `nohup`, `time`, `sudo`, `xargs`) and their flags to find the command underneath. It also refuses to write a value to a file through flags such as `-o` and `--output`.

This is a guard against mistakes, not a sandbox. A determined process can always exfiltrate a value it is given. The aim is that the ordinary, careless routes to printing a secret are closed.

## Secrets on a remote host

`ls`, `set` and `rm` also work on env files kept on another machine, by default in `/var/lib/secrets`, which is a common place for services managed by systemd or NixOS to read them from:

```sh
senv ls --host me@server.local
senv set --host me@server.local myservice.env API_KEY --clipboard
senv ls --host me@server.local --dir /etc/myservice
```

`senv` runs a short script over SSH as root through `sudo -n`, so a missing sudo rule fails at once instead of waiting on a password prompt. Values travel over the SSH connection's stdin and stdout and are never printed.

## Using it with a coding agent

Add something like this to your agent instructions (`CLAUDE.md`, `AGENTS.md`):

```md
Never read, print or edit `.env` files directly. Use `senv`: `senv ls` to see what is set, `senv run -- cmd '{{KEY}}'` to use a value. If senv cannot do something, ask me.
```

The `deny-env-read` guard in [`@lavelle/agent-guards`](../agent-guards) blocks the agent from reading env files through any tool and points it at `senv` instead.

## Licence

MIT
