import { describe, it, expect } from 'vitest';
import { hidDeviceMatches } from './verify.ts';

// Trimmed from a real `ioreg -c IOHIDDevice -r -d 1 -w0` run. Note that 1240 and 61139
// (the Drop ALT) appear here only in separate blocks, never together.
const MOCK_IOREG = `+-o AppleSPUHIDDevice  <class AppleSPUHIDDevice, id 0x100000622>
      "VendorID" = 1452
      "Product" = "Apple Internal Keyboard / Trackpad"
      "ProductID" = 61139
+-o IOHIDUserDevice  <class IOHIDUserDevice, id 0x101ce4afa>
      "VendorID" = 1240
      "Product" = "Some other device"
      "ProductID" = 45108
+-o IOUSBHostHIDDevice  <class IOUSBHostHIDDevice, id 0x101ce4b02>
      "VendorID" = 1133
      "Product" = "MX Master 3S"
      "ProductID" = 45108
`;

describe('hidDeviceMatches', () => {
  it('matches a device whose vendor and product ids are both in the same block', () => {
    expect(hidDeviceMatches(MOCK_IOREG, '046d:b034')).toBe(true);
  });

  it('does not match ids that only co-occur across different device blocks', () => {
    // 1240 is in block 2, 61139 is in block 1 -- the Drop ALT itself is absent.
    expect(hidDeviceMatches(MOCK_IOREG, '04d8:eed3')).toBe(false);
  });

  it('returns false when neither id is present', () => {
    expect(hidDeviceMatches(MOCK_IOREG, 'ffff:fffe')).toBe(false);
  });

  it('does not match an id that is only a prefix of a longer number', () => {
    // 113 must not match "1133", nor 4510 match "45108".
    expect(hidDeviceMatches(MOCK_IOREG, '0071:119e')).toBe(false);
  });

  it('returns false for a malformed usbId rather than matching everything', () => {
    expect(hidDeviceMatches(MOCK_IOREG, 'not-an-id')).toBe(false);
  });
});
