import { execFileSync } from 'child_process';
import { devices as registeredDevices } from './config.ts';
import type { UsbDeviceMapping } from './config.ts';
import { setPortPower } from './power.ts';

export interface HubPort {
  port: number;
  connected: boolean;
  /** Full bracket contents for a connected port, e.g. '1397:0508 BEHRINGER UMC204HD 192k' */
  description?: string;
}

export interface Hub {
  location: string;
  vendorProduct: string;
  hubDescription: string;
  /** Major USB version the hub reports, e.g. 2 for 'USB 2.10'. Null if unparseable. */
  usbMajorVersion: number | null;
  ports: HubPort[];
}

const HUB_HEADER_RE =
  /^Current status for hub (\S+) \[([0-9a-fA-F]{4}:[0-9a-fA-F]{4})\s+([^\]]*)\]/;
const PORT_RE = /^\s+Port (\d+): (\S+)(.*)$/;
const USB_VERSION_RE = /\bUSB (\d+)\.\d+/;

/** Parse uhubctl's plain-text status output into a structured hub tree. */
export function parseHubTree(output: string): Hub[] {
  const hubs: Hub[] = [];
  let current: Hub | null = null;

  for (const line of output.split('\n')) {
    const hubMatch = line.match(HUB_HEADER_RE);
    if (hubMatch) {
      const description = hubMatch[3].trim();
      const version = description.match(USB_VERSION_RE);
      current = {
        location: hubMatch[1],
        vendorProduct: hubMatch[2],
        hubDescription: description,
        usbMajorVersion: version ? Number(version[1]) : null,
        ports: [],
      };
      hubs.push(current);
      continue;
    }

    const portMatch = line.match(PORT_RE);
    if (portMatch && current) {
      const descMatch = portMatch[3].match(/\[([^\]]+)\]/);
      current.ports.push({
        port: Number(portMatch[1]),
        connected: /\bconnect\b/.test(line),
        description: descMatch ? descMatch[1] : undefined,
      });
    }
  }

  return hubs;
}

/** Find the first connected port whose description contains `match` (case-insensitive). */
export function findDevicePort(
  match: string,
  hubs: Hub[],
): { location: string; port: number; description: string } | null {
  const needle = match.toLowerCase();
  for (const hub of hubs) {
    for (const p of hub.ports) {
      if (p.connected && p.description?.toLowerCase().includes(needle)) {
        return { location: hub.location, port: p.port, description: p.description };
      }
    }
  }
  return null;
}

function runUhubctl(args: string[]): string {
  try {
    return execFileSync('uhubctl', args, { encoding: 'utf-8' });
  } catch (error) {
    // uhubctl exits non-zero when there are no smart hubs at all -- still parse
    // whatever it printed to stdout before bailing.
    return (error as { stdout?: string }).stdout ?? '';
  }
}

/** Fetch and parse the current hub tree by running `uhubctl` (read-only, no sudo needed). */
export function getHubTree(): Hub[] {
  const hubs = parseHubTree(runUhubctl([]));
  if (hubs.length > 0) return hubs;

  // By default uhubctl pairs each USB 3.x hub with its USB 2.0 companion, and drops the
  // hub entirely when that companion is missing -- so a rig whose USB 2.0 side has died
  // reports "No compatible devices detected!" and we go blind on the exact fault we care
  // about most. `-e` disables the pairing, so the surviving USB 3.x half still shows up.
  return parseHubTree(runUhubctl(['-e']));
}

export interface HubDiagnosis {
  /** `usb2-missing` is unfixable by port cycling; `no-hubs` may still be worth a fallback attempt. */
  code: 'no-hubs' | 'usb2-missing';
  message: string;
}

/**
 * Spot faults that affect the whole rig rather than any one device, so callers can report
 * the actual cause instead of listing every device as individually missing.
 */
export function diagnoseHubTree(hubs: Hub[]): HubDiagnosis | null {
  if (hubs.length === 0) {
    return {
      code: 'no-hubs',
      message:
        'uhubctl sees no hubs at all -- the hub is unplugged, unpowered, or not a smart hub.',
    };
  }

  const versions = hubs.map((h) => h.usbMajorVersion).filter((v): v is number => v !== null);
  if (versions.length > 0 && versions.every((v) => v >= 3)) {
    return {
      code: 'usb2-missing',
      message:
        'no USB 2.0 hub is present -- only the USB 3.x half of the hub has enumerated. ' +
        'USB 2.0 devices cannot attach in this state. ' +
        'Cycling a downstream port will not help: the break is upstream of them. ' +
        'Unplug the hub from the Mac and plug it back in.',
    };
  }

  return null;
}

export interface ResolvedLocation {
  location: string;
  port: string;
  method: 'discovered' | 'sibling' | 'fallback';
}

/**
 * Resolve where a registered device currently lives, in descending order of trust:
 *
 * 1. `discovered` -- the device is visible to uhubctl, so read its location directly.
 * 2. `sibling` -- the device is invisible (which is exactly when we need to power-cycle
 *    it), so borrow the current hub location of a sibling on the same physical hub and
 *    pair it with this device's known physical port. Survives bus renumbering.
 * 3. `fallback` -- last-known absolute location. Correct only until the buses renumber.
 */
export function resolveDeviceLocation(
  device: UsbDeviceMapping,
  hubs: Hub[] = getHubTree(),
  registry: readonly UsbDeviceMapping[] = registeredDevices,
): ResolvedLocation | null {
  const found = findDevicePort(device.hubMatch ?? device.match, hubs);
  if (found) {
    return { location: found.location, port: String(found.port), method: 'discovered' };
  }

  if (device.hubSibling && device.hubPort) {
    const siblingName = device.hubSibling.toLowerCase();
    const sibling = registry.find((d) => d.name.toLowerCase() === siblingName);
    // Only one level deep: we look the sibling up in the live tree rather than recursing,
    // so a pair of mutual siblings can't loop when both are missing.
    const siblingLocation = sibling
      ? findDevicePort(sibling.hubMatch ?? sibling.match, hubs)
      : null;
    if (siblingLocation) {
      return { location: siblingLocation.location, port: device.hubPort, method: 'sibling' };
    }
  }

  if (device.fallbackLocation && device.hubPort) {
    return { location: device.fallbackLocation, port: device.hubPort, method: 'fallback' };
  }
  return null;
}

/**
 * The USB 3.x half of the USB 2.0 hub at `location`, if there is one.
 *
 * A USB 3 hub shows up as two hubs: a USB 2.0 half and a USB 3.x half. Switching a port
 * on only one half may leave the socket's power on, so a cycle should switch both.
 * uhubctl doesn't pair the halves on macOS, where they hang off different root ports
 * (e.g. '0-1.2' and '0-2.2'), so we pair them ourselves: a USB 3.x hub from the same
 * vendor whose location differs only in the first port number. Null when there is no
 * such hub, or more than one.
 */
export function usb3Companion(location: string, hubs: Hub[]): Hub | null {
  const hub = hubs.find((h) => h.location === location);
  if (!hub || hub.usbMajorVersion !== 2) return null;

  const pathOf = (loc: string): RegExpMatchArray | null => loc.match(/^(\d+)-(\d+)(.*)$/);
  const own = pathOf(location);
  if (!own) return null;
  const vendor = hub.vendorProduct.split(':')[0];

  const candidates = hubs.filter((h) => {
    if (h.usbMajorVersion === null || h.usbMajorVersion < 3) return false;
    if (h.vendorProduct.split(':')[0] !== vendor) return false;
    const other = pathOf(h.location);
    return other !== null && other[1] === own[1] && other[2] !== own[2] && other[3] === own[3];
  });
  return candidates.length === 1 ? candidates[0] : null;
}

/**
 * Power-cycle a hub port, switching the same port on the hub's USB 3.x half as well when
 * it has one. Requires sudo; see power.ts.
 */
export async function cyclePort(
  location: string,
  port: string,
  hubs: Hub[],
  offSeconds = 5,
): Promise<void> {
  const companion = usb3Companion(location, hubs);
  // The USB 2.0 half often has an extra internal port (e.g. port 5) with no USB 3 twin.
  const pairedPort = companion?.ports.some((p) => String(p.port) === port) ? companion : null;

  if (pairedPort) await setPortPower(pairedPort.location, port, false);
  await setPortPower(location, port, false);
  await new Promise((resolve) => setTimeout(resolve, offSeconds * 1000));
  await setPortPower(location, port, true);
  if (pairedPort) await setPortPower(pairedPort.location, port, true);
}
