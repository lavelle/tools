#!/usr/bin/env tsx
import chalk from 'chalk';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import { configCandidates, loadConfig, registryConfig, type PortlyConfig } from './src/config.ts';
import { install, runDaemon, uninstall } from './src/daemon.ts';
import { startDashboard, statusJson } from './src/dashboard.ts';
import { formatPortRows, formatStatus, portRows } from './src/format.ts';
import { listListeners } from './src/listeners.ts';
import { ensure, OpError, realSystem, restart, snapshot, stop, type System } from './src/ops.ts';
import { portlyPaths, serviceLog } from './src/paths.ts';
import { ComposeApiError, DaemonDownError, SocketComposeClient } from './src/pc.ts';
import {
  buildRegistry,
  RegistryError,
  resolveExact,
  resolveTargets,
  validateRegistry,
  type Registry,
} from './src/registry.ts';
import { snapshotProblems } from './src/status.ts';
import { syncComposeFile } from './src/sync.ts';

const paths = portlyPaths();
const sys: System = realSystem(new SocketComposeClient(paths.socket), paths);
const progress = (message: string): void => console.error(chalk.dim(`portly: ${message}`));

// Set by loadRegistry, which every command that reads the config calls first.
let registry!: Registry;
let configFile = '';
let portScheme: PortlyConfig['portScheme'];

async function loadRegistry(): Promise<void> {
  const { config, file } = await loadConfig();
  configFile = file;
  portScheme = config.portScheme;
  registry = buildRegistry(registryConfig(config));
}

function failOnInvalidRegistry(): void {
  const problems = validateRegistry(registry, { portScheme });
  if (problems.length > 0) {
    throw new RegistryError(`${configFile} is invalid:\n  ${problems.join('\n  ')}`);
  }
}

/** Bring the daemon's config up to date with the registry before acting on it. */
async function syncDaemon(): Promise<void> {
  failOnInvalidRegistry();
  if (await syncComposeFile(registry, paths)) {
    progress('registry changed, reloading the daemon config');
    await sys.client.reloadConfig();
  }
}

async function cmdStatus(json: boolean): Promise<void> {
  if (json) {
    console.log(JSON.stringify(await statusJson(registry, sys), null, 2));
    return;
  }
  console.log(formatStatus(registry, await snapshot(registry, sys)));
}

async function cmdEnsure(targets: string[], json: boolean): Promise<void> {
  await syncDaemon();
  const services = resolveTargets(registry, targets);
  const { results, errors } = await ensure(services, sys, progress);
  if (json) {
    console.log(
      JSON.stringify(
        {
          ready: results.map((r) => ({
            name: r.service.name,
            url: r.service.url,
            already: r.already,
          })),
          errors: errors.map((e) => e.message),
        },
        null,
        2,
      ),
    );
  } else {
    for (const r of results) {
      console.log(
        `${chalk.green('ready')}  ${r.service.name.padEnd(24)}${chalk.cyan(r.service.url)}`,
      );
    }
    for (const e of errors) console.error(chalk.red(e.message));
  }
  if (errors.length > 0) process.exitCode = 1;
}

async function cmdLogs(targets: string[], follow: boolean, lines: number): Promise<void> {
  const services = resolveExact(registry, targets);
  if (follow) {
    const files = services.map((s) => serviceLog(paths, s.name));
    const child = spawn('tail', ['-F', '-n', String(lines), ...files], { stdio: 'inherit' });
    await new Promise((resolve) => child.on('exit', resolve));
    return;
  }
  for (const svc of services) {
    if (services.length > 1) console.log(chalk.bold(`==> ${svc.name} <==`));
    const tail = await sys.logTail(svc, lines);
    console.log(tail.length > 0 ? tail.join('\n') : chalk.dim('(no log yet)'));
  }
}

function cmdPorts(all: boolean, list: boolean): void {
  const rows = formatPortRows(portRows(registry, listListeners(), all));
  if (list || !process.stdout.isTTY) {
    if (rows) console.log(rows);
    return;
  }
  const self = 'portly ports --list';
  const header =
    'enter: open in browser   ctrl-k: kill   ctrl-a: include apps   ctrl-r: refresh\n' +
    `${'PORT'.padEnd(7)}${'PID'.padEnd(8)}${'COMMAND'.padEnd(23)}${'SERVICE'.padEnd(22)}DIRECTORY`;
  spawnSync(
    'fzf',
    [
      '--no-sort',
      '--layout=reverse',
      '--no-multi',
      `--header=${header}`,
      '--preview=ps -o etime=,command= -p {2}',
      '--preview-window=down,3,wrap',
      `--bind=enter:execute-silent(${process.platform === 'darwin' ? 'open' : 'xdg-open'} http://localhost:{1})`,
      `--bind=ctrl-k:execute-silent(kill {2})+reload(sleep 0.5; ${self})`,
      `--bind=ctrl-a:reload(${self} --all)`,
      `--bind=ctrl-r:reload(${self})`,
    ],
    { input: rows, stdio: ['pipe', 'inherit', 'inherit'] },
  );
}

async function cmdCheck(): Promise<void> {
  const problems = [
    ...validateRegistry(registry, { portScheme }),
    ...snapshotProblems(await snapshot(registry, sys)),
  ];
  if (problems.length === 0) {
    console.log('No conflicts.');
    return;
  }
  for (const p of problems) console.log(chalk.red(`! ${p}`));
  process.exitCode = 1;
}

async function cmdSync(writeOnly: boolean): Promise<void> {
  failOnInvalidRegistry();
  const changed = await syncComposeFile(registry, paths);
  console.log(changed ? `Wrote ${paths.composeFile}` : `${paths.composeFile} is up to date`);
  if (changed && !writeOnly) {
    try {
      await sys.client.reloadConfig();
      console.log('Reloaded the daemon config.');
    } catch (err) {
      if (!(err instanceof DaemonDownError)) throw err;
      console.log('The daemon is not running; it reads the new config when it starts.');
    }
  }
}

const argv = yargs(hideBin(process.argv))
  .scriptName('portly')
  .usage('$0 <command>\n\nEvery dev server on this machine, each on its own fixed port.')
  .command(['status', '$0'], 'Show every service, its port and state, and any conflicts', (y) =>
    y.option('json', { type: 'boolean', default: false }),
  )
  .command(
    ['ensure <targets..>', 'start <targets..>'],
    'Start services (or groups) unless they are running, and wait until they are ready',
    (y) =>
      y
        .positional('targets', { type: 'string', array: true, demandOption: true })
        .option('json', { type: 'boolean', default: false }),
  )
  .command('stop [targets..]', 'Stop services or groups', (y) =>
    y
      .positional('targets', { type: 'string', array: true })
      .option('all', { type: 'boolean', default: false, describe: 'Stop every service' }),
  )
  .command('restart <targets..>', 'Restart services or groups and wait until they are ready', (y) =>
    y.positional('targets', { type: 'string', array: true, demandOption: true }).option('clean', {
      type: 'boolean',
      default: false,
      describe: 'Hard restart: delete each service’s build caches (e.g. .next) while it is stopped',
    }),
  )
  .command('logs <targets..>', "Print a service's log", (y) =>
    y
      .positional('targets', { type: 'string', array: true, demandOption: true })
      .option('follow', { alias: 'f', type: 'boolean', default: false })
      .option('lines', { alias: 'n', type: 'number', default: 100 }),
  )
  .command('ports', 'Every listening TCP port, in fzf: enter opens it, ctrl-k kills it', (y) =>
    y
      .option('all', {
        alias: 'a',
        type: 'boolean',
        default: false,
        describe: 'Include apps run from /',
      })
      .option('list', { type: 'boolean', default: false, describe: 'Print the table without fzf' }),
  )
  .command('check', 'Exit non-zero on any registry or port conflict')
  .command('sync', 'Regenerate the process-compose config and reload the daemon', (y) =>
    y.option('write-only', {
      type: 'boolean',
      default: false,
      describe: 'Do not contact the daemon',
    }),
  )
  .command('tui', "Open process-compose's TUI on the daemon")
  .command('dashboard', 'Serve the dashboard (run by the daemon, on port 3010 by default)')
  .command('init', 'Print an example config')
  .command('install', 'Run the daemon at login (launchd on macOS, systemd on Linux)')
  .command('uninstall', 'Stop the daemon and remove it from login')
  .command('daemon', 'Run process-compose in the foreground (what install runs)')
  .epilogue(
    [
      'Targets are service names (shop-web) or groups (shop). A group means its',
      'services that are not optional; dependencies are started first.',
      '',
      'Agents: run `portly ensure <group>` to get a dev server, never start one yourself.',
      'If its build cache is stale (missing generated types, a deleted .next), run',
      '`portly restart --clean <service>`.',
      '',
      `Config: ${configCandidates()[0]} (or $PORTLY_CONFIG). Logs: ${paths.logDir}.`,
    ].join('\n'),
  )
  .strict()
  .help()
  .alias('h', 'help')
  .parseSync();

const command = String(argv._[0] ?? 'status');
const targets = (argv['targets'] as string[] | undefined) ?? [];

try {
  if (!['init', 'install', 'uninstall'].includes(command)) await loadRegistry();
  switch (command) {
    case 'init': {
      // ./examples from source, ../examples from dist/.
      const example = ['./examples/', '../examples/']
        .map((dir) => new URL(`${dir}portly.config.ts`, import.meta.url))
        .find((url) => existsSync(url));
      if (!example) throw new RegistryError('The example config is missing from this install.');
      process.stdout.write(readFileSync(example, 'utf8'));
      break;
    }
    case 'install': {
      const file = await install(paths);
      console.log(`Installed ${file}. The daemon is running; the dashboard comes up shortly.`);
      break;
    }
    case 'uninstall': {
      const file = await uninstall();
      console.log(file ? `Removed ${file}.` : 'The daemon was not installed.');
      break;
    }
    case 'daemon':
      failOnInvalidRegistry();
      await runDaemon(paths, () => syncComposeFile(registry, paths));
      break;
    case 'status':
      await cmdStatus(Boolean(argv['json']));
      break;
    case 'ensure':
    case 'start':
      await cmdEnsure(targets, Boolean(argv['json']));
      break;
    case 'stop': {
      if (!argv['all'] && targets.length === 0)
        throw new RegistryError('Name a service or group, or pass --all.');
      const services = argv['all']
        ? registry.services.filter((s) => !s.autostart)
        : resolveExact(registry, targets);
      await stop(services, sys, progress);
      break;
    }
    case 'restart': {
      await syncDaemon();
      await restart(resolveExact(registry, targets), sys, progress, {
        clean: Boolean(argv['clean']),
      });
      await cmdEnsure(targets, false);
      break;
    }
    case 'logs':
      await cmdLogs(targets, Boolean(argv['follow']), Number(argv['lines']));
      break;
    case 'ports':
      cmdPorts(Boolean(argv['all']), Boolean(argv['list']));
      break;
    case 'check':
      await cmdCheck();
      break;
    case 'sync':
      await cmdSync(Boolean(argv['writeOnly']));
      break;
    case 'tui':
      spawnSync('process-compose', ['attach', '--unix-socket', paths.socket], { stdio: 'inherit' });
      break;
    case 'dashboard': {
      const dashboard = registry.services.find((s) => s.name === 'portly-dashboard');
      if (!dashboard) throw new RegistryError(`The dashboard is turned off in ${configFile}.`);
      startDashboard(registry, sys, dashboard.port);
      break;
    }
  }
} catch (err) {
  if (
    err instanceof RegistryError ||
    err instanceof OpError ||
    err instanceof DaemonDownError ||
    err instanceof ComposeApiError
  ) {
    console.error(chalk.red(err.message));
    process.exit(1);
  }
  throw err;
}
