// Shared types for the startup-items side of macperms.

/**
 * Where a startup item is registered. Each has different removal rules.
 * `background-item` is an SMAppService helper (an app registering a bundled
 * LoginItems helper); it has no plist of its own but launchd still knows it.
 */
export type StartupSource = 'login-item' | 'launch-agent' | 'launch-daemon' | 'background-item';

export interface StartupItem {
  /** Display name -- app name for login items, launchd label for agents. */
  name: string;
  source: StartupSource;
  /** Path to the app bundle or the plist backing this item. */
  path?: string;
  /** launchd label or BTM identifier. */
  identifier?: string;
  /** False when registered but switched off (RunAtLoad false, BTM disabled). */
  enabled: boolean;
  /**
   * True when macOS exposes no supported way for us to remove it, so `apply`
   * can only report it. BTM/SMAppService items and root-owned plists.
   */
  manualOnly: boolean;
  /** Why it is manual-only, shown to the user in `apply` output. */
  manualReason?: string;
}

export interface StartupConfig {
  /** Names that must never launch at login. `check` exits 1 if any is registered. */
  blocked: string[];
  /** Names expected to launch at login. `check` warns if one disappears. */
  allowed: string[];
  /** Names to leave out of the report entirely (OS and vendor updater noise). */
  ignore?: string[];
}
