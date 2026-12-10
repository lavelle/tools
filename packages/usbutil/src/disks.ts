import { execFileSync } from 'child_process';
import fs from 'node:fs';

const DEV_DIR = '/dev';
const DISK_NAME_RE = /^disk\d+$/;

export interface DiskInfo {
  deviceIdentifier: string;
  internal: boolean;
  virtualOrPhysical: string;
}

/** Decide, from an already-parsed `diskutil info -plist` result, whether a disk is external+physical. */
export function isExternalPhysicalDisk(info: Partial<DiskInfo>): boolean {
  return info.internal === false && info.virtualOrPhysical === 'Physical';
}

function probeDisk(disk: string): DiskInfo | null {
  try {
    const plist = execFileSync('diskutil', ['info', '-plist', disk], {
      encoding: 'utf-8',
      timeout: 10_000,
    });
    const json = execFileSync('plutil', ['-convert', 'json', '-o', '-', '-'], {
      input: plist,
      encoding: 'utf-8',
    });
    const parsed = JSON.parse(json) as {
      Internal?: boolean;
      VirtualOrPhysical?: string;
      DeviceIdentifier?: string;
    };
    if (!parsed.DeviceIdentifier) return null;
    return {
      deviceIdentifier: parsed.DeviceIdentifier,
      internal: parsed.Internal ?? true,
      virtualOrPhysical: parsed.VirtualOrPhysical ?? '',
    };
  } catch {
    return null;
  }
}

/**
 * Whole-disk identifiers (e.g. 'disk5') for external, physical drives.
 *
 * Deliberately avoids `diskutil list`, which enumerates every disk and hangs on a
 * slow/failing enclosure -- probes each whole disk individually instead (each probe
 * has its own timeout as a safety net).
 */
export function externalDisks(): string[] {
  const entries = fs.readdirSync(DEV_DIR).filter((name) => DISK_NAME_RE.test(name));
  const results: string[] = [];
  for (const disk of entries) {
    const info = probeDisk(disk);
    if (info && isExternalPhysicalDisk(info)) {
      results.push(info.deviceIdentifier);
    }
  }
  return results;
}

/** Currently mounted volumes belonging to the given whole disks, parsed from `mount`'s output. */
export function parseMountedVolumes(mountOutput: string, disks: string[]): string[] {
  if (disks.length === 0) return [];
  const pattern = new RegExp(`^/dev/(${disks.join('|')})s[0-9]`);
  return mountOutput
    .split('\n')
    .filter((line) => pattern.test(line))
    .map((line) => line.replace(/ \(.*$/, ''));
}

export function mountedVolumesForDisks(disks: string[]): string[] {
  const output = execFileSync('mount', [], { encoding: 'utf-8' });
  return parseMountedVolumes(output, disks);
}

export interface MountAttempt {
  disk: string;
  ok: boolean;
  timedOut: boolean;
}

const DEFAULT_PER_DISK_TIMEOUT_MS = Number(process.env.MOUNT_TIMEOUT ?? 60) * 1000;

function mountDisk(disk: string, timeoutMs: number): MountAttempt {
  try {
    execFileSync('diskutil', ['mountDisk', `/dev/${disk}`], {
      stdio: 'inherit',
      timeout: timeoutMs,
    });
    return { disk, ok: true, timedOut: false };
  } catch (error) {
    const err = error as { killed?: boolean; signal?: string | null };
    const timedOut = err.killed === true || err.signal === 'SIGTERM';
    return { disk, ok: false, timedOut };
  }
}

export interface DiskSweepResult {
  disks: string[];
  attempts: MountAttempt[];
  mountedVolumes: string[];
}

/**
 * Mount volumes on any plugged-in external drive macOS didn't auto-mount. Subsumes
 * the former tools/mount-external; also used as the post-cycle step for `kind: 'disk'`
 * registry entries in `usbutil fix`.
 */
export function sweepAndMountExternalDisks(
  perDiskTimeoutMs = DEFAULT_PER_DISK_TIMEOUT_MS,
): DiskSweepResult {
  const disks = externalDisks();
  if (disks.length === 0) {
    return { disks: [], attempts: [], mountedVolumes: [] };
  }

  const attempts = disks.map((disk) => mountDisk(disk, perDiskTimeoutMs));

  if (attempts.some((a) => a.timedOut)) {
    // Give slow background mounts a few seconds to settle before reporting final state.
    execFileSync('sleep', ['5']);
  }

  return { disks, attempts, mountedVolumes: mountedVolumesForDisks(disks) };
}
