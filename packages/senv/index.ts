#!/usr/bin/env tsx
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import chalk from 'chalk';
import clipboard from 'clipboardy';
import yargs, { type Argv } from 'yargs';
import { hideBin } from 'yargs/helpers';
import { type Description, describeEntry, formatTable } from './src/describe.ts';
import {
  type Entry,
  findEnvFiles,
  findRoot,
  loadEntries,
  removeKey,
  setKey,
} from './src/envfile.ts';
import { buildNeedles } from './src/mask.ts';
import {
  DEFAULT_REMOTE_DIR,
  readRemoteFile,
  remoteEntries,
  remotePath,
  writeRemoteFile,
} from './src/remote.ts';
import {
  placeholderKeys,
  refusalReason,
  resolveKey,
  runMasked,
  SenvError,
  substitute,
} from './src/run.ts';

type Context = { root: string; entries: Entry[] };

/**
 * Every env file in the repo, plus --file if it lies outside the ones found.
 * File paths in entries are relative to the repo root, and --file is given
 * relative to the cwd, so it is converted here.
 */
function load(file?: string): { context: Context; file?: string } {
  const root = findRoot();
  const files = findEnvFiles(root);
  let relative: string | undefined;
  if (file !== undefined) {
    const absolute = path.resolve(file);
    if (!existsSync(absolute)) throw new SenvError(`${file} does not exist.`);
    relative = path.relative(root, absolute);
    if (!files.includes(relative)) files.push(relative);
  }
  return { context: { root, entries: loadEntries(root, files) }, file: relative };
}

type Remote = { host?: string; dir: string };

/** --host and --dir, shared by ls, set and rm. */
function remoteOptions<T>(y: Argv<T>): Argv<T & { host: string | undefined; dir: string }> {
  return y
    .option('host', {
      type: 'string',
      describe: 'Work on env files on this SSH host instead, as root (sudo -n)',
    })
    .option('dir', {
      type: 'string',
      default: DEFAULT_REMOTE_DIR,
      describe: 'With --host, the directory of env files',
    });
}

/** The entries of one remote file, for showing what a write did. */
async function remoteRows(
  remote: Required<Remote>,
  file: string,
  key: string,
): Promise<Description[]> {
  const entries = await remoteEntries(remote.host, path.posix.dirname(file));
  return entries
    .filter((e) => e.file === path.posix.basename(file) && e.key === key)
    .map(describeEntry);
}

function fail(message: string, code = 1): never {
  console.error(chalk.red(`senv: ${message}`));
  process.exit(code);
}

async function main(): Promise<void> {
  await yargs(hideBin(process.argv))
    .scriptName('senv')
    // Arguments after -- go to the child verbatim; "007" must not become 7.
    .parserConfiguration({ 'parse-positional-numbers': false })
    .usage(
      '$0 <command>\n\nUse secrets from .env files without printing them. No command prints a value.',
    )
    .command(
      'ls',
      'List keys in every env file in the repo, with length, prefix and fingerprint',
      (y) =>
        remoteOptions(y)
          .option('file', { type: 'string', describe: 'Only this file' })
          .option('json', { type: 'boolean', default: false }),
      async (argv) => {
        let entries: Entry[];
        let file: string | undefined;
        if (argv.host) {
          entries = await remoteEntries(argv.host, argv.dir);
          file = argv.file === undefined ? undefined : path.posix.basename(argv.file);
        } else {
          const loaded = load(argv.file);
          entries = loaded.context.entries;
          file = loaded.file;
        }
        const rows = entries
          .filter((e) => file === undefined || e.file === file)
          .map(describeEntry);
        if (argv.json) console.log(JSON.stringify(rows, null, 2));
        else if (rows.length === 0) console.log('No env files found.');
        else console.log(formatTable(rows));
      },
    )
    .command(
      'check <key>',
      'Exit 0 if the key is set and resolves to one value, 1 if missing, 2 if ambiguous',
      (y) =>
        y
          .positional('key', { type: 'string', demandOption: true })
          .option('file', { type: 'string', describe: 'Resolve from this file only' }),
      (argv) => {
        const { context, file } = load(argv.file);
        const matching = context.entries.filter(
          (e) => e.key === argv.key && (file === undefined || e.file === file),
        );
        if (matching.length > 0) console.log(formatTable(matching.map(describeEntry)));
        try {
          const entry = resolveKey(context.entries, argv.key, file);
          console.log(`\nResolves to ${entry.file}`);
        } catch (err) {
          if (!(err instanceof SenvError)) throw err;
          fail(err.message, matching.length === 0 ? 1 : 2);
        }
      },
    )
    .command(
      'run',
      'Run a command with values substituted for {{KEY}} in its arguments, and masked in its output',
      (y) =>
        y
          .usage('$0 run [options] -- <command> [args...]')
          .example("$0 run -- cf workers secrets update API_KEY --text '{{API_KEY}}'", '')
          .example('$0 run --stdin API_KEY -- wrangler secret put API_KEY', '')
          .option('file', { type: 'string', describe: 'Resolve keys from this file only' })
          .option('stdin', {
            type: 'string',
            describe: "Write this key's value to the command's stdin",
          })
          .option('env', {
            type: 'string',
            describe: 'Comma-separated keys to export into the command environment',
          }),
      async (argv) => {
        const args = argv._.slice(1).map(String);
        const refusal = refusalReason(args);
        if (refusal) {
          fail(`${refusal} Pass the value to the real target with '{{KEY}}' or --stdin KEY.`);
        }
        const { context, file } = load(argv.file);
        const envKeys = argv.env
          ? argv.env
              .split(',')
              .map((k) => k.trim())
              .filter(Boolean)
          : [];
        const keys = [
          ...new Set([...placeholderKeys(args), ...envKeys, ...(argv.stdin ? [argv.stdin] : [])]),
        ];
        if (keys.length === 0) {
          fail("No keys used. Add '{{KEY}}' to an argument, or use --stdin or --env.");
        }
        const values = new Map<string, string>();
        for (const key of keys) {
          const entry = resolveKey(context.entries, key, file);
          values.set(key, entry.value);
          console.error(chalk.dim(`senv: ${key} from ${entry.file}`));
        }
        const code = await runMasked({
          args: substitute(args, values),
          env: new Map(envKeys.map((k) => [k, values.get(k) ?? ''])),
          stdin: argv.stdin ? values.get(argv.stdin) : undefined,
          needles: buildNeedles(context.entries),
        });
        process.exit(code);
      },
    )
    .command(
      'set <file> <assignment>',
      'Set KEY=value literally, or KEY --clipboard to read the value from the clipboard',
      (y) =>
        remoteOptions(y)
          .positional('file', { type: 'string', demandOption: true })
          .positional('assignment', { type: 'string', demandOption: true })
          .option('clipboard', { type: 'boolean', default: false }),
      async (argv) => {
        const eq = argv.assignment.indexOf('=');
        let key: string;
        let value: string;
        if (eq !== -1) {
          if (argv.clipboard) fail('Give either KEY=value or KEY --clipboard, not both.');
          key = argv.assignment.slice(0, eq);
          value = argv.assignment.slice(eq + 1);
        } else {
          if (!argv.clipboard) fail('Give KEY=value, or KEY --clipboard.');
          key = argv.assignment;
          value = (await clipboard.read()).trim();
          if (value === '') fail('The clipboard is empty.');
        }
        if (argv.host) {
          const target = remotePath(argv.file, argv.dir);
          const contents = (await readRemoteFile(argv.host, target)) ?? '';
          await writeRemoteFile(argv.host, target, setKey(contents, key, value));
          console.log(
            formatTable(await remoteRows({ host: argv.host, dir: argv.dir }, target, key)),
          );
          return;
        }
        const contents = existsSync(argv.file) ? await readFile(argv.file, 'utf-8') : '';
        await writeFile(argv.file, setKey(contents, key, value));
        const { context, file } = load(argv.file);
        const rows = context.entries.filter((e) => e.file === file && e.key === key);
        console.log(formatTable(rows.map(describeEntry)));
      },
    )
    .command(
      'rm <file> <key>',
      'Remove a key from an env file',
      (y) =>
        remoteOptions(y)
          .positional('file', { type: 'string', demandOption: true })
          .positional('key', { type: 'string', demandOption: true }),
      async (argv) => {
        if (argv.host) {
          const target = remotePath(argv.file, argv.dir);
          const contents = await readRemoteFile(argv.host, target);
          if (contents === null) fail(`${target} does not exist on ${argv.host}.`);
          const updated = removeKey(contents, argv.key);
          if (updated === null) fail(`${argv.key} is not set in ${target} on ${argv.host}.`);
          await writeRemoteFile(argv.host, target, updated);
          console.log(`Removed ${argv.key} from ${target} on ${argv.host}.`);
          return;
        }
        if (!existsSync(argv.file)) fail(`${argv.file} does not exist.`);
        const updated = removeKey(await readFile(argv.file, 'utf-8'), argv.key);
        if (updated === null) fail(`${argv.key} is not set in ${argv.file}.`);
        await writeFile(argv.file, updated);
        console.log(`Removed ${argv.key} from ${argv.file}.`);
      },
    )
    .demandCommand(1, 'Please specify a command')
    // Errors from handlers go to main's catch, which never prints a stack.
    .fail((message, err, y) => {
      if (err) throw err;
      y.showHelp();
      fail(message);
    })
    .wrap(null)
    .strict()
    .help()
    .parseAsync();
}

main().catch((err: unknown) => {
  if (err instanceof SenvError) fail(err.message);
  // Anything else could carry a value in its message, so print only the type
  // unless asked. SENV_DEBUG is for a human at a terminal, not for agents.
  if (process.env.SENV_DEBUG === '1') console.error(err);
  fail(
    `unexpected ${err instanceof Error ? err.name : 'error'}; run with SENV_DEBUG=1 for details.`,
  );
});
