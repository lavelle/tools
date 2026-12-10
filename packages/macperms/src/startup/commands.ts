// Presentation and actions for the startup half of macperms.

import chalk from 'chalk';
import { findMissing, findUnreviewed, findViolations, sortItems } from './audit.ts';
import { disableLaunchdItem, readLaunchdItems } from './launchagents.ts';
import { readLoginItems, removeLoginItem } from './loginitems.ts';
import type { StartupConfig, StartupItem } from './types.ts';

export function readAllStartupItems(): StartupItem[] {
  return sortItems([...readLoginItems(), ...readLaunchdItems()]);
}

const SOURCE_LABELS: Record<StartupItem['source'], string> = {
  'login-item': 'Login items',
  'launch-agent': 'Launch agents',
  'launch-daemon': 'Launch daemons',
  'background-item': 'Background items (SMAppService)',
};

function describe(item: StartupItem): string {
  const state = item.enabled ? chalk.green('on') : chalk.dim('off');
  const detail = item.path ? chalk.dim(` ${item.path}`) : '';
  return `  ${state}  ${item.name}${detail}`;
}

export function listStartup(config: StartupConfig): void {
  const items = readAllStartupItems();

  for (const source of Object.keys(SOURCE_LABELS) as StartupItem['source'][]) {
    const group = items.filter((i) => i.source === source);
    if (group.length === 0) continue;
    console.log(chalk.bold(`${SOURCE_LABELS[source]} (${group.length}):`));
    for (const item of group) console.log(describe(item));
    console.log();
  }

  const violations = findViolations(items, config);
  if (violations.length > 0) {
    console.log(chalk.bold.red(`Blocked but running (${violations.length}):`));
    for (const item of violations) console.log(`  ${item.name} ${chalk.dim(`[${item.source}]`)}`);
  }
}

export interface StartupReport {
  violations: StartupItem[];
  missing: string[];
  unreviewed: StartupItem[];
}

export function auditStartup(config: StartupConfig): StartupReport {
  const items = readAllStartupItems();
  return {
    violations: findViolations(items, config),
    missing: findMissing(items, config),
    unreviewed: findUnreviewed(items, config),
  };
}

/** Print the audit. Returns true when nothing is violating the blocklist. */
export function printStartupReport(report: StartupReport): boolean {
  const { violations, missing, unreviewed } = report;

  if (violations.length > 0) {
    console.log(chalk.bold.red(`Blocked apps opening at startup (${violations.length}):`));
    for (const item of violations) {
      console.log(`  ${chalk.bold(item.name)} ${chalk.dim(`[${item.source}]`)}`);
      if (item.manualOnly) console.log(chalk.dim(`    manual fix needed: ${item.manualReason}`));
    }
  }

  if (missing.length > 0) {
    console.log(chalk.bold.yellow(`Expected at startup but not registered (${missing.length}):`));
    for (const rule of missing) console.log(`  ${rule}`);
  }

  if (unreviewed.length > 0) {
    console.log(chalk.bold.yellow(`Not in config (${unreviewed.length}):`));
    for (const item of unreviewed) {
      console.log(`  ${item.name} ${chalk.dim(`[${item.source}]`)}`);
    }
  }

  if (violations.length === 0 && missing.length === 0 && unreviewed.length === 0) {
    console.log(chalk.green('Startup items all match config.'));
  }

  return violations.length === 0;
}

export function applyStartup(config: StartupConfig): void {
  const { violations } = auditStartup(config);

  if (violations.length === 0) {
    console.log(chalk.green('Nothing to apply -- no blocked apps are set to open at startup.'));
    return;
  }

  const manual: StartupItem[] = [];

  for (const item of violations) {
    if (item.manualOnly) {
      manual.push(item);
      continue;
    }

    if (item.source === 'login-item') {
      console.log(`Removing login item ${chalk.bold(item.name)}`);
      removeLoginItem(item.name);
    } else {
      console.log(`Disabling ${chalk.bold(item.name)} ${chalk.dim(`[${item.source}]`)}`);
      disableLaunchdItem(item.identifier ?? item.name);
    }
  }

  if (manual.length > 0) {
    console.log();
    console.log(chalk.bold.yellow(`Needs a manual fix (${manual.length}):`));
    for (const item of manual) {
      console.log(`  ${chalk.bold(item.name)}: ${item.manualReason}`);
    }
  }

  console.log(chalk.green('Done.'));
}
