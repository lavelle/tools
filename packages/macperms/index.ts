#!/usr/bin/env tsx

import chalk from 'chalk';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import { existsSync, readFileSync } from 'node:fs';
import type { MacpermsConfig } from './src/config.ts';
import { loadConfig } from './src/load.ts';
import {
  applyNotifs,
  checkNotifs,
  listApps,
  resolveApp,
  toggleFlag,
} from './src/notifs/commands.ts';
import { FLAGS, type NcApp, readNotificationPrefs } from './src/notifs/ncprefs.ts';
import {
  applyStartup,
  auditStartup,
  listStartup,
  printStartupReport,
} from './src/startup/commands.ts';

// Set in main, before any command that reads it.
let config: MacpermsConfig;

function checkAll(): never {
  console.log(chalk.bold.underline('Notifications'));
  const notifsOk = checkNotifs(readNotificationPrefs(), config.notifs);

  console.log();
  console.log(chalk.bold.underline('Startup items'));
  const startupOk = printStartupReport(auditStartup(config.startup));

  process.exit(notifsOk && startupOk ? 0 : 1);
}

async function main(): Promise<void> {
  const argv = await yargs(hideBin(process.argv))
    .scriptName('macperms')
    .usage('Audit and manage macOS app-level permissions')
    .command('$0', 'Check both notifications and startup items against config')
    .command('check', 'Check both domains against config, exit 1 if anything differs')
    .command('apply', 'Apply config for both domains')
    .command('notifs', 'Notification settings', (y) =>
      y
        .command('$0', 'List all notification settings')
        .command('check', 'Compare notification state against config, exit 1 if diffs found')
        .command('apply', 'Apply notification config')
        .command('enable <app>', 'Enable notifications for an app', (c) =>
          c.positional('app', { type: 'string', describe: 'App name or bundle-id' }),
        )
        .command('disable <app>', 'Disable notifications for an app', (c) =>
          c.positional('app', { type: 'string', describe: 'App name or bundle-id' }),
        )
        .command('mute <app>', 'Disable sound for an app', (c) =>
          c.positional('app', { type: 'string', describe: 'App name or bundle-id' }),
        )
        .command('unmute <app>', 'Enable sound for an app', (c) =>
          c.positional('app', { type: 'string', describe: 'App name or bundle-id' }),
        ),
    )
    .command('startup', 'Login items, launch agents and background items', (y) =>
      y
        .command('$0', 'List everything registered to open at startup')
        .command('check', 'Report blocked apps that open at startup, exit 1 if any')
        .command('apply', 'Unregister every blocked app that opens at startup'),
    )
    .command('init', 'Print an example config')
    .help().argv;

  const [group, sub] = argv._ as string[];

  if (group === 'init') {
    // ./examples from source, ../examples from dist/.
    const example = ['./examples/', '../examples/']
      .map((dir) => new URL(`${dir}macperms.config.ts`, import.meta.url))
      .find((url) => existsSync(url));
    if (example) process.stdout.write(readFileSync(example, 'utf8'));
    return;
  }

  if (process.platform !== 'darwin') {
    console.error('macperms manages macOS settings, so it runs on macOS only.');
    process.exit(1);
  }
  config = await loadConfig();

  if (group === 'notifs') {
    const prefs = readNotificationPrefs();
    const app = (): NcApp => resolveApp(prefs, argv.app as string);

    if (sub === 'check') process.exit(checkNotifs(prefs, config.notifs) ? 0 : 1);
    else if (sub === 'apply') applyNotifs(prefs, config.notifs);
    else if (sub === 'enable') toggleFlag(app(), FLAGS.ALLOW_NOTIFICATIONS, true, 'notifications');
    else if (sub === 'disable')
      toggleFlag(app(), FLAGS.ALLOW_NOTIFICATIONS, false, 'notifications');
    else if (sub === 'mute') toggleFlag(app(), FLAGS.SOUND, false, 'sound');
    else if (sub === 'unmute') toggleFlag(app(), FLAGS.SOUND, true, 'sound');
    else listApps(prefs, config.notifs);
    return;
  }

  if (group === 'startup') {
    if (sub === 'check') process.exit(printStartupReport(auditStartup(config.startup)) ? 0 : 1);
    else if (sub === 'apply') applyStartup(config.startup);
    else listStartup(config.startup);
    return;
  }

  if (group === 'apply') {
    console.log(chalk.bold.underline('Notifications'));
    applyNotifs(readNotificationPrefs(), config.notifs);
    console.log();
    console.log(chalk.bold.underline('Startup items'));
    applyStartup(config.startup);
    return;
  }

  checkAll();
}

main().catch((err: Error) => {
  console.error(chalk.red(err.message));
  process.exit(1);
});
