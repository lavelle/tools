import { execFileSync } from 'child_process';
import type { UsbDeviceMapping } from './config.ts';
import { getHubTree, resolveDeviceLocation, type Hub } from './hubs.ts';
import { externalDisks, mountedVolumesForDisks } from './disks.ts';

export interface VerifyResult {
  working: boolean;
  detail: string;
}

function systemProfilerContains(dataType: string, match: string): boolean {
  try {
    const output = execFileSync('system_profiler', [dataType], {
      encoding: 'utf-8',
      timeout: 10_000,
      maxBuffer: 32 * 1024 * 1024,
    });
    return output.toLowerCase().includes(match.toLowerCase());
  } catch {
    return false;
  }
}

function verifyAudio(device: UsbDeviceMapping): VerifyResult {
  const working = systemProfilerContains('SPAudioDataType', device.match);
  return {
    working,
    detail: working ? 'visible in system_profiler SPAudioDataType' : 'not found in CoreAudio',
  };
}

function verifyCamera(device: UsbDeviceMapping): VerifyResult {
  const working = systemProfilerContains('SPCameraDataType', device.match);
  return {
    working,
    detail: working ? 'visible in system_profiler SPCameraDataType' : 'not found in CoreMediaIO',
  };
}

/**
 * True when macOS has a live HID device with this exact vendor/product pair.
 *
 * ioreg reports the ids in decimal, so the hex `usbId` is converted first. Matching is done
 * per device block (ioreg separates them with `+-o`) rather than across the whole dump, so
 * a vendor id from one device can't combine with a product id from another.
 */
export function hidDeviceMatches(ioregOutput: string, usbId: string): boolean {
  const [vendorHex, productHex] = usbId.split(':');
  const vendor = Number.parseInt(vendorHex, 16);
  const product = Number.parseInt(productHex, 16);
  if (!Number.isInteger(vendor) || !Number.isInteger(product)) return false;

  return ioregOutput
    .split(/^\+-o /m)
    .some(
      (block) =>
        new RegExp(`"VendorID"\\s*=\\s*${vendor}\\b`).test(block) &&
        new RegExp(`"ProductID"\\s*=\\s*${product}\\b`).test(block),
    );
}

function verifyKeyboard(device: UsbDeviceMapping): VerifyResult {
  let output = '';
  try {
    output = execFileSync('ioreg', ['-c', 'IOHIDDevice', '-r', '-d', '1', '-w0'], {
      encoding: 'utf-8',
      timeout: 10_000,
      // HID report descriptors are bulky -- this dump runs to a couple of MB, well past
      // execFileSync's 1 MB default, which would otherwise fail as a bogus 'ioreg failed'.
      maxBuffer: 32 * 1024 * 1024,
    });
  } catch {
    return { working: false, detail: 'ioreg failed' };
  }

  const working = hidDeviceMatches(output, device.usbId);
  return {
    working,
    detail: working
      ? `bound as a HID device (${device.usbId})`
      : `no HID device with id ${device.usbId}`,
  };
}

function verifyDisk(device: UsbDeviceMapping, hubs: Hub[]): VerifyResult {
  const disks = externalDisks();
  const mounted = mountedVolumesForDisks(disks);
  const working = mounted.some((line) => line.toLowerCase().includes(device.match.toLowerCase()));
  if (working) return { working: true, detail: 'mounted volume found' };

  const hubVisible = resolveDeviceLocation(device, hubs)?.method === 'discovered';
  return {
    working: false,
    detail: hubVisible ? 'hub-visible but no matching mounted volume' : 'not hub-visible',
  };
}

function verifyOther(device: UsbDeviceMapping, hubs: Hub[]): VerifyResult {
  const working = resolveDeviceLocation(device, hubs)?.method === 'discovered';
  return { working, detail: working ? 'hub-visible' : 'not hub-visible' };
}

/** Check whether a registered device is actually working, using the check appropriate to its kind. */
export function verifyDevice(device: UsbDeviceMapping, hubs: Hub[] = getHubTree()): VerifyResult {
  switch (device.kind) {
    case 'audio':
      return verifyAudio(device);
    case 'camera':
      return verifyCamera(device);
    case 'disk':
      return verifyDisk(device, hubs);
    case 'keyboard':
      return verifyKeyboard(device);
    case 'other':
      return verifyOther(device, hubs);
  }
}
