// Presentation and actions for the notifications half of macperms.

import chalk from 'chalk';
import {
  FLAGS,
  type NcApp,
  type NcPrefs,
  type NotifsConfig,
  appName,
  applyPrefs,
  decodeFlags,
  findApp,
  getUserApps,
  readSystemSoundState,
  writeNotificationFlag,
} from './ncprefs.ts';

export function resolveApp(prefs: NcPrefs, search: string): NcApp {
  const app = findApp(prefs.apps, search);
  if (!app) {
    console.error(chalk.red(`No app found matching "${search}"`));
    console.error(
      'Use the app name or bundle-id. Run `macperms notifs` to see all registered apps.',
    );
    process.exit(1);
  }
  return app;
}

/** Check system alert sound settings against config. Returns warnings (empty if all ok). */
export function checkSystemSound(config: NotifsConfig): string[] {
  const sys = config.system;
  if (!sys) return [];

  const state = readSystemSoundState();
  const warnings: string[] = [];

  if (state.volume < sys.minAlertVolume) {
    warnings.push(`Alert volume is ${state.volume}%, expected at least ${sys.minAlertVolume}%`);
  }
  if (state.soundName !== sys.alertSound) {
    warnings.push(`Alert sound is "${state.soundName}", expected "${sys.alertSound}"`);
  }

  return warnings;
}

export function listApps(prefs: NcPrefs, config: NotifsConfig): void {
  const userApps = getUserApps(prefs);

  const enabled: { name: string; features: string[] }[] = [];
  const disabled: { name: string }[] = [];
  const unregistered: { name: string }[] = [];

  for (const app of userApps) {
    const name = appName(app);
    const { enabled: isOn, features } = decodeFlags(app.flags);

    if (!app.path && !app['bundle-id'].includes('.apple.')) {
      unregistered.push({ name });
      continue;
    }

    if (isOn) {
      enabled.push({ name, features });
    } else {
      disabled.push({ name });
    }
  }

  console.log(chalk.bold.green(`Enabled (${enabled.length}):`));
  for (const app of enabled) {
    const features = app.features.length > 0 ? chalk.dim(` [${app.features.join(', ')}]`) : '';
    console.log(`  ${app.name}${features}`);
  }

  console.log();
  console.log(chalk.bold.red(`Disabled (${disabled.length}):`));
  for (const app of disabled) {
    console.log(`  ${app.name}`);
  }

  if (unregistered.length > 0) {
    console.log();
    console.log(chalk.bold.yellow(`Unregistered (${unregistered.length}):`));
    for (const app of unregistered) {
      console.log(`  ${app.name}`);
    }
  }

  const soundWarnings = checkSystemSound(config);
  if (soundWarnings.length > 0) {
    console.log();
    console.log(chalk.bold.yellow('System sound warnings:'));
    for (const w of soundWarnings) {
      console.log(`  ${chalk.yellow(w)}`);
    }
  }
}

export interface Diff {
  app: string;
  field: string;
  current: boolean;
  desired: boolean;
}

export function computeDiffs(prefs: NcPrefs, config: NotifsConfig): Diff[] {
  const diffs: Diff[] = [];
  const userApps = getUserApps(prefs);

  for (const [name, desired] of Object.entries(config.apps)) {
    const app = userApps.find((a) => appName(a) === name);
    if (!app) {
      console.error(chalk.yellow(`Warning: "${name}" not found in notification center`));
      continue;
    }

    const decoded = decodeFlags(app.flags);
    if (desired.enabled !== undefined && decoded.enabled !== desired.enabled) {
      diffs.push({
        app: name,
        field: 'enabled',
        current: decoded.enabled,
        desired: desired.enabled,
      });
    }
    const hasSound = (app.flags & FLAGS.SOUND) !== 0;
    if (desired.sound !== undefined && hasSound !== desired.sound) {
      diffs.push({ app: name, field: 'sound', current: hasSound, desired: desired.sound });
    }
  }
  return diffs;
}

function printDiffs(diffs: Diff[]): void {
  for (const d of diffs) {
    const cur = d.current ? 'on' : 'off';
    const des = d.desired ? 'on' : 'off';
    console.log(
      `  ${chalk.bold(d.app)}: ${d.field} is ${chalk.red(cur)}, want ${chalk.green(des)}`,
    );
  }
}

/** Print the notification audit. Returns true when everything matches config. */
export function checkNotifs(prefs: NcPrefs, config: NotifsConfig): boolean {
  const diffs = computeDiffs(prefs, config);
  const soundWarnings = checkSystemSound(config);

  if (diffs.length === 0 && soundWarnings.length === 0) {
    console.log(chalk.green('Notification settings all match config.'));
    return true;
  }
  if (diffs.length > 0) {
    console.log(chalk.yellow(`${diffs.length} app difference(s) found:`));
    printDiffs(diffs);
  }
  if (soundWarnings.length > 0) {
    console.log(chalk.yellow('System sound warnings:'));
    for (const w of soundWarnings) {
      console.log(`  ${chalk.yellow(w)}`);
    }
  }
  return false;
}

export function applyNotifs(prefs: NcPrefs, config: NotifsConfig): void {
  const diffs = computeDiffs(prefs, config);
  if (diffs.length === 0) {
    console.log(chalk.green('Nothing to apply -- all apps match config.'));
    return;
  }

  // Group diffs by app so we write flags once per app
  const userApps = getUserApps(prefs);
  const appNames = [...new Set(diffs.map((d) => d.app))];

  for (const name of appNames) {
    const app = userApps.find((a) => appName(a) === name)!;
    const desired = config.apps[name];
    const newFlags = applyPrefs(app.flags, desired);

    console.log(`Updating ${chalk.bold(name)} (${app['bundle-id']})`);
    console.log(chalk.dim(`  flags: ${app.flags} -> ${newFlags}`));
    writeNotificationFlag(app['bundle-id'], newFlags);
  }

  console.log(chalk.green('Done. Notification daemons restarted.'));
}

export function toggleFlag(app: NcApp, flag: number, enable: boolean, label: string): void {
  const name = appName(app);
  const isSet = (app.flags & flag) !== 0;

  if (isSet === enable) {
    console.log(`${name}: ${label} is already ${enable ? 'on' : 'off'}`);
    return;
  }

  const newFlags = enable ? app.flags | flag : app.flags & ~flag;
  const action = enable ? 'Enabling' : 'Disabling';
  console.log(`${action} ${label} for ${chalk.bold(name)} (${app['bundle-id']})`);
  console.log(chalk.dim(`  flags: ${app.flags} -> ${newFlags}`));

  writeNotificationFlag(app['bundle-id'], newFlags);
  console.log(chalk.green('Done. Notification daemons restarted.'));
}
