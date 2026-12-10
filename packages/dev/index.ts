#!/usr/bin/env tsx
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import { getRepoRoot, loadConfig, resolveAgent, resolveOptions } from './src/config.ts';
import {
  cmdAddAgent,
  cmdAddServer,
  cmdKill,
  cmdList,
  cmdOpen,
  DevError,
  nextSessionName,
} from './src/commands.ts';
import { cmdShutdown } from './src/shutdown.ts';
import { RealTmuxClient } from './src/tmux.ts';

const argv = yargs(hideBin(process.argv))
  .scriptName('dev')
  .usage('$0 [options]')
  .command('shutdown', 'Kill every tmux session and the servers running in them (asks first)')
  .option('server', {
    alias: 's',
    type: 'string',
    describe: 'Run CMD in a third pane (e.g. "pnpm dev")',
  })
  .option('dir', {
    alias: 'd',
    type: 'string',
    describe: 'Working directory for server pane (relative to repo root)',
  })
  .option('add-server', {
    alias: 'a',
    type: 'boolean',
    default: false,
    describe: 'Add server pane to an existing session (uses -s/-d or config)',
  })
  .option('agent', {
    type: 'string',
    describe:
      'Agent command for new sessions (default: .dev.json agent, $DEV_AGENT, or claude). Inside a session that is down to one pane, adds an agent pane beside it',
  })
  .option('add-agent', {
    alias: 'c',
    type: 'boolean',
    default: false,
    describe: 'Add a second pane with the session agent',
  })
  .option('new', {
    alias: 'N',
    type: 'boolean',
    default: false,
    describe: 'Start a new session even if one exists (suffixed: myapp-2, -3, ...)',
  })
  .option('name', {
    alias: 'n',
    type: 'string',
    describe: 'Override session name (default: git repo dirname)',
  })
  .option('kill', {
    alias: 'k',
    type: 'boolean',
    default: false,
    describe: 'Kill all dev sessions for this repo',
  })
  .option('list', {
    alias: 'l',
    type: 'boolean',
    default: false,
    describe: 'List active dev sessions',
  })
  .epilogue(
    [
      'Config:',
      '  Place a .dev.json in your repo root to set defaults:',
      '',
      '    { "server": "pnpm dev", "serverDir": "./frontend", "name": "shop", "agent": "opencode" }',
      '',
      '  Or name a portly group, so the servers run under portly on fixed ports and',
      '  the server pane follows their logs:',
      '',
      '    { "portly": "shop", "name": "shop" }',
      '',
      '  CLI flags override config values.',
      '',
      'Layout:',
      '  Without -s:           With -s:              With -c and -s:',
      '  +-----------------+  +-----------+-------+  +---------+---------+',
      '  |      agent      |  |           | shell |  | agent   | agent2  |',
      '  +-----------------+  |   agent   +-------+  +---------+---------+',
      '  |      shell      |  |           |server |  | shell   | server  |',
      '  +-----------------+  +-----------+-------+  +---------+---------+',
      '',
      'Examples:',
      '  dev                        # 2 panes: claude + shell',
      '  dev --agent opencode       # 2 panes: opencode + shell',
      '  dev --agent "codex --full-auto"',
      '  dev -s "pnpm dev"          # 3 panes: agent + shell + server',
      '  dev -s "pnpm dev" -d ./frontend',
      '  dev -N                     # new session (myapp-2, -3, ...)',
      '  dev -a                     # add server pane from config',
      '  dev -a -s "pnpm build"     # add server pane with custom command',
      '  dev -c                     # add a second pane with the session agent',
      '  dev -c -s "pnpm dev"       # add an agent pane and server pane',
      '  dev -k                     # kill all sessions for current repo',
      '  dev shutdown               # kill every tmux session and its servers',
    ].join('\n'),
  )
  .help()
  .alias('h', 'help')
  .strict()
  .parseSync();

if (argv._[0] === 'shutdown') {
  await cmdShutdown();
  process.exit();
}

const tmux = new RealTmuxClient();
const repoRoot = getRepoRoot();
const config = loadConfig(repoRoot);
const opts = resolveOptions(
  { server: argv.server, dir: argv.dir, name: argv.name },
  config,
  repoRoot,
);

let { sessionName } = opts;

// Determine action
let action: 'list' | 'kill' | 'add-server' | 'add-agent' | 'open' = 'open';
if (argv.list) action = 'list';
else if (argv.kill) action = 'kill';
else if (argv.addServer) action = 'add-server';
else if (argv.addAgent) action = 'add-agent';

// --new: force a new suffixed session
if (argv.new && action === 'open') {
  if (!tmux.hasSession(sessionName)) {
    console.error(`No existing session '${sessionName}' -- creating it normally.`);
  } else {
    sessionName = nextSessionName(tmux, sessionName);
  }
}

try {
  switch (action) {
    case 'list':
      cmdList(tmux);
      break;
    case 'kill':
      cmdKill(tmux, sessionName);
      break;
    case 'add-server':
      cmdAddServer(tmux, sessionName, opts.serverCmd, opts.serverDir, opts.repoRoot);
      break;
    case 'add-agent':
      cmdAddAgent(tmux, sessionName, opts.serverCmd, opts.serverDir, opts.repoRoot);
      break;
    case 'open':
      cmdOpen(
        tmux,
        sessionName,
        opts.serverCmd,
        opts.serverDir,
        opts.repoRoot,
        argv.agent,
        resolveAgent(undefined, config),
      );
      break;
  }
} catch (err) {
  if (err instanceof DevError) {
    console.error(err.message);
    process.exit(1);
  }
  throw err;
}
