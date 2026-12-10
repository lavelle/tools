import { networkInterfaces, type NetworkInterfaceInfo } from 'os';

// Home Assistant is on the LAN, so anything slower than this means the
// request is going somewhere it shouldn't.
export const LAN_TIMEOUT_MS = 6000;

// Some requests legitimately take minutes. Giving up on them early is not
// harmless: when the client disconnects, HA cancels the request handler. A
// config flow cancelled that way leaves its new entry in memory without ever
// saving it to core.config_entries, so the integration disappears at the next
// restart.
export const SLOW_TIMEOUT_MS = 5 * 60 * 1000;

/** How long a REST request may take before the client gives up on it. */
export function requestTimeoutMs(method: string, endpoint: string): number {
  const path = endpoint.split('?')[0];
  // config flows, options flows and entry reloads
  if (method !== 'GET' && path.startsWith('/api/config/config_entries/')) return SLOW_TIMEOUT_MS;
  // the Supervisor proxy: logs, backups, add-ons
  if (path.startsWith('/api/hassio/')) return SLOW_TIMEOUT_MS;
  return LAN_TIMEOUT_MS;
}

// Tailscale assigns IPv4 addresses from the CGNAT range 100.64.0.0/10 and
// IPv6 addresses from fd7a:115c:a1e0::/48.
export function tailscaleAddress(
  interfaces: NodeJS.Dict<NetworkInterfaceInfo[]>,
): string | undefined {
  for (const infos of Object.values(interfaces)) {
    for (const { family, address } of infos ?? []) {
      if (family === 'IPv4') {
        const [a, b] = address.split('.').map(Number);
        if (a === 100 && b >= 64 && b <= 127) return address;
      } else if (address.toLowerCase().startsWith('fd7a:115c:a1e0:')) {
        return address;
      }
    }
  }
  return undefined;
}

export function assertNotOnTailscale(): void {
  const address = tailscaleAddress(networkInterfaces());
  if (address) {
    throw new Error(
      `Tailscale is running (${address}), which stops Home Assistant on the LAN from responding. Turn it off and try again.`,
    );
  }
}

export class LanTimeoutError extends Error {
  constructor(target: string, timeoutMs = LAN_TIMEOUT_MS) {
    super(
      `Home Assistant did not respond within ${
        timeoutMs / 1000
      }s (${target}). Is this machine on the home network?`,
    );
  }
}

// Rejects with the signal's reason as soon as it aborts, for promises such as
// DNS lookups that do not accept an AbortSignal themselves.
export function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  let onAbort = (): void => {};
  const aborted = new Promise<never>((_, reject) => {
    onAbort = (): void => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
  });
  return Promise.race([promise, aborted]).finally(() =>
    signal.removeEventListener('abort', onAbort),
  );
}
