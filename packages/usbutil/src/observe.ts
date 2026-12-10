import type { Observation } from '@lavelle/diag/diaglog';
import { devices, type UsbDeviceMapping } from './config.ts';
import { getHubTree, resolveDeviceLocation, type Hub, type ResolvedLocation } from './hubs.ts';
import { verifyDevice, type VerifyResult } from './verify.ts';

/** Map one device's current state into a loggable observation. */
export function toObservation(
  device: UsbDeviceMapping,
  resolved: ResolvedLocation | null,
  verified: VerifyResult,
): Observation {
  return {
    key: device.name,
    status: verified.working ? 'ok' : 'fail',
    message: verified.detail,
    attributes: {
      location: resolved?.location ?? null,
      port: resolved?.port ?? null,
      method: resolved?.method ?? null,
    },
  };
}

/**
 * Snapshot every registered device.
 *
 * Always covers all devices, even when the command only acted on one -- a partial
 * snapshot would make every other device look like it had disappeared when the next
 * run diffs against it.
 */
export function observeDevices(hubs: Hub[] = getHubTree()): Observation[] {
  return devices.map((device) =>
    toObservation(device, resolveDeviceLocation(device, hubs), verifyDevice(device, hubs)),
  );
}
