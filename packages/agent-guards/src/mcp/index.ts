#!/usr/bin/env tsx
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import chalk from 'chalk';
import JSON5 from 'json5';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import {
  claudeAddArgs,
  claudeEntry,
  type Config,
  defaultConfigPath,
  expandHome,
  mergeOpencodeConfig,
  parseConfig,
  sameEntry,
} from './core.ts';

function loadConfig(file: string): Config {
  if (!fs.existsSync(file)) {
    throw new Error(`No config at ${file}. See agent-mcp --help for the format.`);
  }
  return parseConfig(fs.readFileSync(file, 'utf8'));
}

/** Claude Code's state file for a config dir: ~/.claude.json when CLAUDE_CONFIG_DIR is unset. */
function claudeStateFile(configDir: string | undefined): string {
  return configDir ? path.join(configDir, '.claude.json') : path.join(os.homedir(), '.claude.json');
}

function claudeServers(stateFile: string): Record<string, unknown> {
  try {
    return (JSON5.parse(fs.readFileSync(stateFile, 'utf8')).mcpServers ?? {}) as Record<
      string,
      unknown
    >;
  } catch {
    return {};
  }
}

function runClaude(configDir: string | undefined, args: string[]): boolean {
  const env = { ...process.env };
  if (configDir) env.CLAUDE_CONFIG_DIR = configDir;
  else delete env.CLAUDE_CONFIG_DIR;
  try {
    execFileSync('claude', args, { env, stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
}

/**
 * Drives `claude mcp add` and `claude mcp remove` rather than editing
 * ~/.claude.json, which is Claude Code's whole state file and is written by
 * every running session.
 */
function syncClaude(config: Config, dryRun: boolean): string[] {
  const failures: string[] = [];
  const dirs = [undefined, ...config.claudeConfigDirs.map((d) => expandHome(d))];
  for (const dir of dirs) {
    const stateFile = claudeStateFile(dir);
    if (dir && !fs.existsSync(dir)) {
      console.log(chalk.dim(`Claude Code (${dir}): directory missing, skipped`));
      continue;
    }
    console.log(chalk.bold(`Claude Code (${stateFile})`));
    const current = claudeServers(stateFile);
    for (const server of config.servers) {
      if (sameEntry(current[server.name], claudeEntry(server))) {
        console.log(`  ${chalk.green('ok')}    ${server.name}`);
        continue;
      }
      console.log(`  ${chalk.yellow('sync')}  ${server.name}`);
      if (dryRun) continue;
      // Remove first, ignoring failure, so a changed definition does not hit
      // the "already exists" check in `claude mcp add`.
      runClaude(dir, ['mcp', 'remove', '--scope', 'user', server.name]);
      if (!runClaude(dir, claudeAddArgs(server))) failures.push(`${stateFile}: ${server.name}`);
    }
  }
  return failures;
}

function syncOpencode(config: Config, dryRun: boolean): void {
  const file = expandHome(
    config.opencodeConfig ??
      process.env.OPENCODE_CONFIG ??
      path.join(os.homedir(), '.config', 'opencode', 'opencode.json'),
  );
  console.log(chalk.bold(`opencode (${file})`));
  const current = fs.existsSync(file)
    ? (JSON5.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>)
    : {};
  const { config: next, changed } = mergeOpencodeConfig(current, config.servers);
  for (const server of config.servers) {
    const state = changed.includes(server.name) ? chalk.yellow('sync') : chalk.green('ok  ');
    console.log(`  ${state}  ${server.name}`);
  }
  if (changed.length === 0 || dryRun) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`);
}

const EXAMPLE = `{
  // Each server is written to every agent that is synced.
  servers: [
    { name: "linear", type: "remote", url: "https://mcp.linear.app/mcp" },
    {
      name: "vercel",
      type: "remote",
      url: "https://mcp.vercel.com",
      // opencode only. Claude Code uses its own OAuth flow.
      headers: { Authorization: "Bearer {env:VERCEL_TOKEN}" },
    },
    { name: "chrome-devtools", type: "local", command: ["chrome-devtools-mcp", "--autoConnect"] },
  ],
  // Optional: other Claude Code config dirs (CLAUDE_CONFIG_DIR) to sync too.
  claudeConfigDirs: ["~/.claude-personal"],
}`;

void yargs(hideBin(process.argv))
  .scriptName('agent-mcp')
  .usage('$0 <command>\n\nKeep one list of MCP servers in Claude Code and opencode.')
  .option('config', {
    type: 'string',
    describe:
      'Config file (default: $AGENT_MCP_CONFIG or ~/.config/agent-mcp/agent-mcp.config.json)',
  })
  .command(
    'sync',
    'Add or update every listed server in each agent',
    (y) =>
      y
        .option('only', { choices: ['claude', 'opencode'] as const, describe: 'Sync one agent' })
        .option('dry-run', { type: 'boolean', default: false, describe: 'Show what would change' }),
    (argv) => {
      const config = loadConfig(argv.config ?? defaultConfigPath());
      const failures: string[] = [];
      if (argv.only !== 'opencode') failures.push(...syncClaude(config, argv.dryRun));
      if (argv.only !== 'claude') syncOpencode(config, argv.dryRun);
      if (failures.length > 0) {
        console.error(chalk.red(`\nFailed to add: ${failures.join(', ')}`));
        process.exit(1);
      }
    },
  )
  .command(
    'list',
    'Print the servers in the config',
    (y) => y,
    (argv) => {
      const config = loadConfig(argv.config ?? defaultConfigPath());
      for (const s of config.servers) {
        console.log(`${s.name.padEnd(20)} ${s.type === 'remote' ? s.url : s.command.join(' ')}`);
      }
    },
  )
  .command('example', 'Print an example config', {}, () => console.log(EXAMPLE))
  .demandCommand(1)
  .strict()
  .fail((msg, err) => {
    console.error(chalk.red(err?.message ?? String(msg)));
    process.exit(1);
  })
  .help()
  .parse();
