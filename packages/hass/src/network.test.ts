import { describe, it, expect } from 'vitest';
import type { NetworkInterfaceInfo } from 'os';
import { tailscaleAddress, untilAborted } from './network.ts';

function iface(family: 'IPv4' | 'IPv6', address: string): NetworkInterfaceInfo {
  return { family, address } as NetworkInterfaceInfo;
}

describe('tailscaleAddress', () => {
  it('finds an IPv4 address in 100.64.0.0/10', () => {
    expect(
      tailscaleAddress({
        en0: [iface('IPv4', '192.0.2.20')],
        utun4: [iface('IPv4', '100.101.2.3')],
      }),
    ).toBe('100.101.2.3');
  });

  it('finds an IPv6 address in fd7a:115c:a1e0::/48', () => {
    expect(tailscaleAddress({ utun4: [iface('IPv6', 'fd7a:115c:a1e0::1234')] })).toBe(
      'fd7a:115c:a1e0::1234',
    );
  });

  it('ignores 100.x addresses outside the CGNAT range', () => {
    expect(
      tailscaleAddress({ en0: [iface('IPv4', '100.63.0.1'), iface('IPv4', '100.128.0.1')] }),
    ).toBe(undefined);
  });

  it('returns undefined on an ordinary LAN', () => {
    expect(
      tailscaleAddress({ lo0: [iface('IPv4', '127.0.0.1')], en0: [iface('IPv4', '192.0.2.20')] }),
    ).toBe(undefined);
  });
});

describe('untilAborted', () => {
  it('rejects when the signal aborts before the promise settles', async () => {
    const controller = new AbortController();
    const pending = untilAborted(new Promise(() => {}), controller.signal);
    controller.abort(new Error('too slow'));
    await expect(pending).rejects.toThrow('too slow');
  });

  it('resolves with the promise value when it settles first', async () => {
    expect(await untilAborted(Promise.resolve(42), new AbortController().signal)).toBe(42);
  });
});
