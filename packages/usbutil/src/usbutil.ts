#!/usr/bin/env tsx
import chalk from 'chalk';
import Table from 'cli-table3';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import { configPath, devices, type UsbDeviceMapping } from './config.ts';
import { recordAndFormat, type Observation } from '@lavelle/diag/diaglog';
import {
  getHubTree,
  resolveDeviceLocation,
  cyclePort,
  diagnoseHubTree,
  usb3Companion,
} from './hubs.ts';
import { verifyDevice } from './verify.ts';
import { observeDevices } from './observe.ts';
import { sweepAndMountExternalDisks } from './disks.ts';
import { closePortPower } from './power.ts';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Poll until the device verifies or `timeoutMs` passes. CoreAudio can take several seconds
 * longer than USB enumeration to list an audio interface, so a single fixed wait is too short.
 */
async function waitForDevice(device: UsbDeviceMapping, timeoutMs = 15_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await sleep(2000);
    if (verifyDevice(device, getHubTree()).working) return true;
  }
  return false;
}

/**
 * Log this run and print how it differed from previous ones. The log is always
 * written; `showStats` only controls whether the comparison is displayed.
 */
async function reportRun(
  command: string,
  observations: Observation[],
  showStats: boolean,
): Promise<void> {
  const report = await recordAndFormat('usbutil', command, observations);
  if (showStats && report) console.log(`\n${report}`);
}

function printAvailableDevices(): void {
  if (devices.length === 0) {
    console.log(
      `\nNo devices registered. Add them to ${configPath}; see examples/usbutil.config.ts.`,
    );
    return;
  }
  console.log('\nAvailable devices:');
  for (const d of devices) {
    console.log(`  - ${d.name} (${d.displayName})`);
  }
}

async function listCommand(options: { stats: boolean }): Promise<void> {
  const hubs = getHubTree();
  const observations = observeDevices(hubs);
  const byKey = new Map(observations.map((o) => [o.key, o]));

  const table = new Table({
    head: ['Name', 'Kind', 'Hub location', 'Working', 'Detail'],
    style: { head: ['cyan'] },
  });

  for (const device of devices) {
    const observed = byKey.get(device.name);
    const { location, port, method } = observed?.attributes ?? {};

    table.push([
      device.displayName,
      device.kind,
      location ? `${location} port ${port} (${method})` : chalk.red('not found'),
      observed?.status === 'ok' ? chalk.green('yes') : chalk.red('no'),
      observed?.message ?? '',
    ]);
  }

  console.log(table.toString());

  const diagnosis = diagnoseHubTree(hubs);
  if (diagnosis) console.log(chalk.yellow(`\nHub fault: ${diagnosis.message}`));

  await reportRun('list', observations, options.stats);
}

async function fixCommand(argv: { name?: string; all?: boolean; stats: boolean }): Promise<void> {
  if (!argv.all && !argv.name) {
    console.error(chalk.red('Error: provide a device name, or use --all'));
    printAvailableDevices();
    process.exit(1);
  }

  const targets = argv.all
    ? devices
    : devices.filter((d) => d.name.toLowerCase() === argv.name!.toLowerCase());

  if (targets.length === 0) {
    console.error(chalk.red(`Error: Device "${argv.name}" not found in config`));
    printAvailableDevices();
    process.exit(1);
  }

  // A dead USB 2.0 side breaks every USB 2.0 device at once, from upstream of all of them.
  // Cycling their ports would just be noise, so say what's actually wrong and stop.
  const diagnosis = diagnoseHubTree(getHubTree());
  if (diagnosis?.code === 'usb2-missing') {
    console.error(chalk.yellow(`\nHub fault: ${diagnosis.message}`));
    await reportRun('fix', observeDevices(), argv.stats);
    process.exit(1);
  }

  let hadFailure = false;

  for (const device of targets) {
    console.log(chalk.blue(`\n${device.displayName}`));
    const hubs = getHubTree();

    if (argv.all) {
      const before = verifyDevice(device, hubs);
      if (before.working) {
        console.log(chalk.gray(`  already working (${before.detail}), skipping`));
        continue;
      }
    }

    const resolved = resolveDeviceLocation(device, hubs);
    if (!resolved) {
      console.error(
        chalk.red(
          "  not hub-visible and no fallback location configured -- can't fix without checking the physical connection",
        ),
      );
      hadFailure = true;
      continue;
    }

    const companion = usb3Companion(resolved.location, hubs);
    const halves = companion ? ` and its USB 3 half ${companion.location}` : '';
    console.log(
      chalk.gray(
        `  cycling ${resolved.location}${halves} port ${resolved.port} (${resolved.method})...`,
      ),
    );
    try {
      await cyclePort(resolved.location, resolved.port, hubs);
    } catch (error) {
      console.error(
        chalk.red(`  uhubctl failed: ${error instanceof Error ? error.message : error}`),
      );
      hadFailure = true;
      continue;
    }

    console.log(chalk.gray('  waiting for device to re-enumerate...'));
    if (device.kind === 'disk') {
      await sleep(3000);
      const sweep = sweepAndMountExternalDisks();
      console.log(
        chalk.gray(
          sweep.mountedVolumes.length > 0
            ? `  mounted: ${sweep.mountedVolumes.join(', ')}`
            : '  no external disks visible after cycling',
        ),
      );
    }
    await waitForDevice(device);

    const after = verifyDevice(device, getHubTree());
    if (after.working) {
      console.log(chalk.green(`  fixed: ${after.detail}`));
    } else {
      console.log(chalk.red(`  still not working: ${after.detail}`));
      hadFailure = true;
    }
  }

  closePortPower();

  // Snapshot after the fix attempt, so the log records the outcome rather than the
  // problem, and log before exiting non-zero.
  await reportRun('fix', observeDevices(), argv.stats);

  if (hadFailure) process.exit(1);
}

function mountCommand(): void {
  const result = sweepAndMountExternalDisks();

  if (result.disks.length === 0) {
    console.log('No external drives detected.');
    return;
  }

  console.log(`External drives found: ${result.disks.join(', ')}\n`);

  for (const attempt of result.attempts) {
    if (attempt.ok) {
      console.log(chalk.green(`  /dev/${attempt.disk}: mounted`));
    } else if (attempt.timedOut) {
      console.log(
        chalk.yellow(
          `  /dev/${attempt.disk}: slow drive -- request issued but not confirmed. ` +
            'macOS may still finish the mount in the background; re-run to confirm.',
        ),
      );
    } else {
      console.log(
        chalk.red(
          `  /dev/${attempt.disk}: diskutil mountDisk failed (volumes may be corrupt/unmountable)`,
        ),
      );
    }
  }

  console.log('\nMounted external volumes now:');
  if (result.mountedVolumes.length === 0) {
    console.log('  (none)');
  } else {
    for (const v of result.mountedVolumes) console.log(`  ${v}`);
  }
}

async function main(): Promise<void> {
  if (process.platform !== 'darwin') {
    console.error(
      chalk.red('usbutil only works on macOS (uses uhubctl, diskutil, system_profiler).'),
    );
    process.exit(1);
  }

  await yargs(hideBin(process.argv))
    .scriptName('usbutil')
    .option('stats', {
      type: 'boolean',
      default: true,
      description: 'Show how this run differed from previous runs (the log is written regardless)',
    })
    .command(
      'list',
      'Show registered devices and their current status',
      () => {},
      (argv) => listCommand(argv as { stats: boolean }),
    )
    .command(
      'fix [name]',
      "Power-cycle a device's hub port and re-verify it, with zero replugging",
      (yargs) =>
        yargs
          .positional('name', {
            type: 'string',
            description: 'Registered device name to fix (see `usbutil list`)',
          })
          .option('all', {
            alias: 'a',
            type: 'boolean',
            description: 'Fix every registered device currently failing verification',
          }),
      (argv) => fixCommand(argv as { name?: string; all?: boolean; stats: boolean }),
    )
    .command(
      'mount',
      "Mount volumes on plugged-in external drives macOS didn't auto-mount",
      () => {},
      () => mountCommand(),
    )
    .demandCommand(1, 'You must specify a command')
    .help()
    .parse();
}

main();
