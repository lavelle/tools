export interface UsbDeviceMapping {
  /** Slug for programmatic/CLI use (e.g. 'behringer', 'c920') */
  name: string;
  /** Human-readable display name */
  displayName: string;
  /** 'vendor:product' hex id. Display, plus the identity `kind: 'keyboard'` verifies against. */
  usbId: string;
  /** Substring uhubctl (-s) and system_profiler output are matched against */
  match: string;
  /**
   * Substring to match against uhubctl port descriptions, when that differs from `match`.
   * Needed for a device sitting behind its own downstream hub: uhubctl only lists hubs with
   * per-port power switching, so a device behind a ganged hub never appears as a port of its
   * own -- the nearest thing we can see (and the port worth cycling) is that inner hub.
   */
  hubMatch?: string;
  kind: 'audio' | 'camera' | 'disk' | 'keyboard' | 'other';
  /**
   * Port this device occupies on its hub. Stable across reboots (it's physical),
   * unlike the bus-relative hub location. Used by both the sibling and fallback tiers.
   */
  hubPort?: string;
  /**
   * `name` of another registered device on the same physical hub. When this device is
   * invisible to uhubctl we can't read its location directly, so we borrow the sibling's
   * hub location instead -- that survives the bus renumbering that makes
   * `fallbackLocation` go stale.
   */
  hubSibling?: string;
  /** Last-known absolute hub location. Last resort: goes stale whenever buses renumber. */
  fallbackLocation?: string;
}

/** Identity function that gives a config file its types. */
export function defineConfig(config: { devices: UsbDeviceMapping[] }): {
  devices: UsbDeviceMapping[];
} {
  return config;
}
