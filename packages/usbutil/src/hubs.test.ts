import { describe, it, expect } from 'vitest';
import {
  parseHubTree,
  findDevicePort,
  resolveDeviceLocation,
  diagnoseHubTree,
  usb3Companion,
} from './hubs.ts';
import type { UsbDeviceMapping } from './config.ts';

// Captured verbatim from a real `uhubctl` run (bus prefix trimmed to what's relevant).
const MOCK_UHUBCTL_OUTPUT = `
Current status for hub 2-1.2 [0bda:5483 Generic 4-Port USB 2.0 Hub, USB 2.10, 5 ports, ppps]
  Port 1: 0103 power enable connect [04d8:eec5 Massdrop Inc. Massdrop Hub 1551771897, USB 2.00, 2 ports, ganged]
  Port 2: 0503 power highspeed enable connect [1397:0508 BEHRINGER UMC204HD 192k]
  Port 3: 0100 power
  Port 4: 0503 power highspeed enable connect [046d:08e5 HD Pro Webcam C920]
  Port 5: 0503 power highspeed enable connect [0bda:1100 Realtek USB2.0 HID]
Current status for hub 2-1.3 [0bda:5483 Generic 4-Port USB 2.0 Hub, USB 2.10, 3 ports, ppps]
  Port 1: 0100 power
  Port 2: 0100 power
  Port 3: 0100 power
Current status for hub 2-2 [0bda:0483 Generic 4-Port USB 3.0 Hub, USB 3.20, 3 ports, ppps]
  Port 1: 0203 power 5gbps U0 enable connect [0bda:8156 Realtek USB 10/100/1G/2.5G LAN 0113000001]
  Port 2: 0203 power 5gbps U0 enable connect [0bda:0483 Generic 4-Port USB 3.0 Hub, USB 3.20, 4 ports, ppps]
  Port 3: 0203 power 5gbps U0 enable connect [0bda:0483 Generic 4-Port USB 3.0 Hub, USB 3.20, 3 ports, ppps]
`;

describe('parseHubTree', () => {
  const hubs = parseHubTree(MOCK_UHUBCTL_OUTPUT);

  it('parses all hub headers with location and vendor:product', () => {
    expect(hubs.map((h) => h.location)).toEqual(['2-1.2', '2-1.3', '2-2']);
    expect(hubs[0].vendorProduct).toBe('0bda:5483');
    expect(hubs[0].hubDescription).toBe('Generic 4-Port USB 2.0 Hub, USB 2.10, 5 ports, ppps');
  });

  it('parses the major USB version off each hub header', () => {
    expect(hubs.map((h) => h.usbMajorVersion)).toEqual([2, 2, 3]);
  });

  it('marks a port with an attached device description as connected', () => {
    const port2 = hubs[0].ports.find((p) => p.port === 2);
    expect(port2?.connected).toBe(true);
    expect(port2?.description).toBe('1397:0508 BEHRINGER UMC204HD 192k');
  });

  it('marks an empty powered port as not connected, with no description', () => {
    const port3 = hubs[0].ports.find((p) => p.port === 3);
    expect(port3?.connected).toBe(false);
    expect(port3?.description).toBeUndefined();
  });

  it('parses every port across every hub', () => {
    expect(hubs[0].ports).toHaveLength(5);
    expect(hubs[1].ports).toHaveLength(3);
    expect(hubs[2].ports).toHaveLength(3);
  });
});

describe('findDevicePort', () => {
  const hubs = parseHubTree(MOCK_UHUBCTL_OUTPUT);

  it('finds a device by exact-case substring match', () => {
    const result = findDevicePort('BEHRINGER', hubs);
    expect(result).toEqual({
      location: '2-1.2',
      port: 2,
      description: '1397:0508 BEHRINGER UMC204HD 192k',
    });
  });

  it('matches case-insensitively', () => {
    const result = findDevicePort('c920', hubs);
    expect(result?.location).toBe('2-1.2');
    expect(result?.port).toBe(4);
  });

  it('returns null when nothing matches', () => {
    expect(findDevicePort('nonexistent-device', hubs)).toBeNull();
  });

  it('never matches an unconnected port even if location text coincidentally overlaps', () => {
    expect(findDevicePort('0100 power', hubs)).toBeNull();
  });
});

// The same rig with the Behringer dropped off the bus: its port is still powered, but
// nothing is answering enumeration. This is the state that triggers a fix.
const MOCK_BEHRINGER_MISSING = MOCK_UHUBCTL_OUTPUT.replace(
  '  Port 2: 0503 power highspeed enable connect [1397:0508 BEHRINGER UMC204HD 192k]',
  '  Port 2: 0100 power',
);

describe('resolveDeviceLocation', () => {
  const hubs = parseHubTree(MOCK_UHUBCTL_OUTPUT);

  // Note the stale `fallbackLocation`: the mock tree is on bus 2, these say bus 1, which
  // is exactly the renumbering that the sibling tier exists to survive.
  const behringer: UsbDeviceMapping = {
    name: 'behringer',
    displayName: 'Behringer UMC204HD Audio Interface',
    usbId: '1397:0508',
    match: 'BEHRINGER',
    kind: 'audio',
    hubPort: '2',
    hubSibling: 'c920',
    fallbackLocation: '1-1.2',
  };

  const c920: UsbDeviceMapping = {
    name: 'c920',
    displayName: 'Logitech HD Pro Webcam C920',
    usbId: '046d:08e5',
    match: 'C920',
    kind: 'camera',
    hubPort: '4',
    hubSibling: 'behringer',
    fallbackLocation: '1-1.2',
  };

  const registry = [behringer, c920];

  it('prefers live discovery over sibling and fallback', () => {
    const resolved = resolveDeviceLocation(behringer, hubs, registry);
    expect(resolved).toEqual({ location: '2-1.2', port: '2', method: 'discovered' });
  });

  it('borrows a visible sibling hub location when the device itself is missing', () => {
    const missing = parseHubTree(MOCK_BEHRINGER_MISSING);
    const resolved = resolveDeviceLocation(behringer, missing, registry);
    expect(resolved).toEqual({ location: '2-1.2', port: '2', method: 'sibling' });
  });

  it('ignores a stale fallbackLocation whenever a sibling can be found', () => {
    const missing = parseHubTree(MOCK_BEHRINGER_MISSING);
    const resolved = resolveDeviceLocation(behringer, missing, registry);
    expect(resolved?.location).not.toBe('1-1.2');
  });

  it('falls back to the absolute location when the sibling is missing too', () => {
    const resolved = resolveDeviceLocation(behringer, parseHubTree(''), registry);
    expect(resolved).toEqual({ location: '1-1.2', port: '2', method: 'fallback' });
  });

  it('does not loop when mutual siblings are both missing', () => {
    const empty = parseHubTree('');
    expect(resolveDeviceLocation(behringer, empty, registry)?.method).toBe('fallback');
    expect(resolveDeviceLocation(c920, empty, registry)?.method).toBe('fallback');
  });

  it('skips the sibling tier when the sibling name is not registered', () => {
    const orphan: UsbDeviceMapping = { ...behringer, hubSibling: 'nonexistent' };
    const missing = parseHubTree(MOCK_BEHRINGER_MISSING);
    expect(resolveDeviceLocation(orphan, missing, registry)?.method).toBe('fallback');
  });

  const missingWithFallback: UsbDeviceMapping = {
    name: 'ghost',
    displayName: 'Ghost Device',
    usbId: 'ffff:ffff',
    match: 'TOTALLY-ABSENT',
    kind: 'other',
    fallbackLocation: '9-9.9',
    hubPort: '9',
  };

  it('falls back to the configured location when not currently hub-visible', () => {
    const resolved = resolveDeviceLocation(missingWithFallback, hubs, registry);
    expect(resolved).toEqual({ location: '9-9.9', port: '9', method: 'fallback' });
  });

  const missingNoFallback: UsbDeviceMapping = {
    name: 'ghost2',
    displayName: 'Ghost Device 2',
    usbId: 'ffff:ffff',
    match: 'TOTALLY-ABSENT',
    kind: 'other',
  };

  it('returns null when not hub-visible and no fallback is configured', () => {
    expect(resolveDeviceLocation(missingNoFallback, hubs, registry)).toBeNull();
  });

  // The Drop ALT hides behind its own ganged hub, so it is never a port in its own right.
  const dropalt: UsbDeviceMapping = {
    name: 'dropalt',
    displayName: 'Drop ALT Keyboard',
    usbId: '04d8:eed3',
    match: 'Massdrop',
    hubMatch: '04d8:eec5',
    kind: 'keyboard',
    hubPort: '1',
    hubSibling: 'behringer',
    fallbackLocation: '1-1.2',
  };

  it('locates a device behind its own hub via hubMatch, not match', () => {
    const resolved = resolveDeviceLocation(dropalt, hubs, [...registry, dropalt]);
    expect(resolved).toEqual({ location: '2-1.2', port: '1', method: 'discovered' });
  });
});

// Captured verbatim from `uhubctl -e` while the rig's USB 2.0 side was dead: the USB 3.x
// hubs enumerate, their USB 2.0 companions do not, and every USB 2.0 device is gone.
const MOCK_USB2_DEAD = `
Current status for hub 1-2.3 [0bda:0483 Generic 4-Port USB 3.0 Hub, USB 3.20, 3 ports, ppps]
  Port 1: 02a0 power 5gbps Rx.Detect
  Port 2: 02a0 power 5gbps Rx.Detect
  Port 3: 02a0 power 5gbps Rx.Detect
Current status for hub 1-2 [0bda:0483 Generic 4-Port USB 3.0 Hub, USB 3.20, 3 ports, ppps]
  Port 1: 0203 power 5gbps U0 enable connect [0bda:8156 Realtek USB 10/100/1G/2.5G LAN 0113000001]
  Port 2: 0203 power 5gbps U0 enable connect [0bda:0483 Generic 4-Port USB 3.0 Hub, USB 3.20, 4 ports, ppps]
`;

describe('diagnoseHubTree', () => {
  it('reports no fault on a healthy tree that includes USB 2.0 hubs', () => {
    expect(diagnoseHubTree(parseHubTree(MOCK_UHUBCTL_OUTPUT))).toBeNull();
  });

  it('flags a tree with only USB 3.x hubs as a dead USB 2.0 side', () => {
    expect(diagnoseHubTree(parseHubTree(MOCK_USB2_DEAD))?.code).toBe('usb2-missing');
  });

  it('flags an empty tree separately, since that is a different fault', () => {
    expect(diagnoseHubTree(parseHubTree(''))?.code).toBe('no-hubs');
  });
});

describe('usb3Companion', () => {
  // The Dell U4924DW's hub as macOS sees it: each hub is a USB 2.0 / USB 3.x pair.
  const hubs = parseHubTree(`
Current status for hub 0-1.3 [0bda:5483 Generic 4-Port USB 2.0 Hub, USB 2.10, 3 ports, ppps]
  Port 1: 0100 power
Current status for hub 0-1.2 [0bda:5483 Generic 4-Port USB 2.0 Hub, USB 2.10, 5 ports, ppps]
  Port 2: 0503 power highspeed enable connect [1397:0508 BEHRINGER UMC204HD 192k]
Current status for hub 0-2.3 [0bda:0483 Generic 4-Port USB 3.0 Hub, USB 3.20, 3 ports, ppps]
  Port 1: 02a0 power 5gbps Rx.Detect
Current status for hub 0-2.2 [0bda:0483 Generic 4-Port USB 3.0 Hub, USB 3.20, 4 ports, ppps]
  Port 2: 02a0 power 5gbps Rx.Detect
Current status for hub 0-2 [0bda:0483 Generic 4-Port USB 3.0 Hub, USB 3.20, 3 ports, ppps]
  Port 2: 0203 power 5gbps U0 enable connect [0bda:0483 Generic 4-Port USB 3.0 Hub, USB 3.20, 4 ports, ppps]
Current status for hub 0-1 [0bda:5483 Generic 4-Port USB 2.0 Hub, USB 2.10, 4 ports, ppps]
  Port 2: 0503 power highspeed enable connect [0bda:5483 Generic 4-Port USB 2.0 Hub, USB 2.10, 5 ports, ppps]
`);

  it('pairs each USB 2.0 hub with the USB 3.x hub at the matching path', () => {
    expect(usb3Companion('0-1.2', hubs)?.location).toBe('0-2.2');
    expect(usb3Companion('0-1.3', hubs)?.location).toBe('0-2.3');
    expect(usb3Companion('0-1', hubs)?.location).toBe('0-2');
  });

  it('returns null for a USB 3.x hub or an unknown location', () => {
    expect(usb3Companion('0-2.2', hubs)).toBeNull();
    expect(usb3Companion('9-9', hubs)).toBeNull();
  });

  it('returns null when the vendor differs', () => {
    const mixed = parseHubTree(`
Current status for hub 0-1.2 [0bda:5483 Generic 4-Port USB 2.0 Hub, USB 2.10, 5 ports, ppps]
  Port 2: 0100 power
Current status for hub 0-2.2 [0424:7216 Microchip USB7216 Smart Hub, USB 3.20, 4 ports, ppps]
  Port 2: 02a0 power 5gbps Rx.Detect
`);
    expect(usb3Companion('0-1.2', mixed)).toBeNull();
  });
});
