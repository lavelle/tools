// Core logic for reading/writing macOS notification center preferences.
// Uses CFPreferences API via PyObjC to avoid cfprefsd cache issues.

import { execSync } from 'node:child_process';
import { basename } from 'node:path';

// ncprefs.plist flag bits
// Sources: ncprefs.py (drewdiver), Kolide blog, empirical testing on macOS Sequoia
export const FLAGS = {
  SHOW_IN_NOTIFICATION_CENTER: 1 << 0,
  BADGE: 1 << 1,
  SOUND: 1 << 2,
  BANNERS: 1 << 3,
  ALERTS: 1 << 4,
  SHOW_ON_LOCK_SCREEN: 1 << 12,
  SHOW_PREVIEWS_ALWAYS: 1 << 13,
  TIME_SENSITIVE: 1 << 19,
  ALLOW_NOTIFICATIONS: 1 << 25,
  CRITICAL_ALERTS: 1 << 26,
} as const;

export interface NcApp {
  'bundle-id': string;
  flags: number;
  path: string;
}

export interface NcPrefs {
  apps: NcApp[];
}

export interface DecodedFlags {
  enabled: boolean;
  features: string[];
}

export interface AppNotifPrefs {
  enabled?: boolean;
  sound?: boolean;
}

export interface SystemSoundConfig {
  /** Minimum alert volume (0-100). Warns if below this. */
  minAlertVolume: number;
  /** Expected alert sound name (e.g. "Breeze", "Blow", "Glass"). */
  alertSound: string;
}

export interface NotifsConfig {
  apps: Record<string, AppNotifPrefs>;
  system?: SystemSoundConfig;
}

/** Compute new flags by applying config prefs over existing flags. */
export function applyPrefs(currentFlags: number, prefs: AppNotifPrefs): number {
  let flags = currentFlags;
  if (prefs.enabled !== undefined) {
    flags = prefs.enabled ? flags | FLAGS.ALLOW_NOTIFICATIONS : flags & ~FLAGS.ALLOW_NOTIFICATIONS;
  }
  if (prefs.sound !== undefined) {
    flags = prefs.sound ? flags | FLAGS.SOUND : flags & ~FLAGS.SOUND;
  }
  return flags;
}

const UV_PYOBJC = 'uv run --with pyobjc-framework-Cocoa -- python3';

function runPython(script: string): string {
  return execSync(`${UV_PYOBJC} -c '${script}'`, { encoding: 'utf-8' });
}

// Friendly name overrides for system notification bundles
const NAME_OVERRIDES: Record<string, string> = {
  'com.apple.apfsuseragent': 'APFS User Agent',
  'com.apple.appleaccount.notifications': 'Apple Account',
  'com.apple.AppSSOKerberos.notifications': 'Kerberos SSO',
  'com.apple.AppleMediaServicesUI.engagement.notifications.macOS': 'Media Services',
  'com.apple.askpermission.notifications': 'Ask Permission',
  'com.apple.BTMNotificationAgent': 'Background Task Management',
  'com.apple.BTUserNotifications': 'Bluetooth',
  'com.apple.cmio.ContinuityCamera.notifications': 'Continuity Camera',
  'com.apple.controlcenter.notifications.low-battery': 'Low Battery',
  'com.apple.gamecenter': 'Game Center',
  'com.apple.GamePolicyNotifications': 'Game Policy',
  'com.apple.Home': 'Home',
  'com.apple.iCal': 'Calendar',
  'com.apple.iChat': 'iChat (legacy)',
  'com.apple.identityservicesd.firewall': 'Identity Services',
  'com.apple.ManagedClient.PasscodeUserNotification2': 'Managed Passcode',
  'com.apple.mdmclient.usernotifications.v2': 'MDM Client',
  'com.apple.Passbook': 'Wallet',
  'com.apple.PlatformSSO.notifications': 'Platform SSO',
  'com.apple.reminders': 'Reminders',
  'com.apple.ReplayKitNotifications': 'ReplayKit',
  'com.apple.ScreenTimeEnabledNotifications': 'Screen Time (Enabled)',
  'com.apple.ScreenTimeNotifications': 'Screen Time',
  'com.apple.Siri.ActionPredictionNotifications': 'Siri Suggestions',
  'com.apple.studentd.notifications': 'Classroom',
  'com.apple.tccd': 'Privacy & Security',
  'com.apple.TimeZoneUpdates.tznotify': 'Time Zone Updates',
  'com.apple.tips': 'Tips',
  'com.apple.voicebanking.usernotifications': 'Voice Banking',
};

export function appName(app: NcApp): string {
  const override = NAME_OVERRIDES[app['bundle-id']];
  if (override) return override;
  if (app.path) {
    const base = basename(app.path, '.app');
    return basename(base, '.bundle');
  }
  return app['bundle-id'];
}

export function decodeFlags(flags: number): DecodedFlags {
  const enabled = (flags & FLAGS.ALLOW_NOTIFICATIONS) !== 0;
  const features: string[] = [];
  if (flags & FLAGS.SOUND) features.push('Sound');
  if (flags & FLAGS.BANNERS) features.push('Banners');
  if (flags & FLAGS.ALERTS) features.push('Alerts');
  if (flags & FLAGS.TIME_SENSITIVE) features.push('Time Sensitive');
  return { enabled, features };
}

export function readNotificationPrefs(): NcPrefs {
  const script = `
import json, sys
from CoreFoundation import CFPreferencesCopyAppValue
apps_raw = CFPreferencesCopyAppValue("apps", "com.apple.ncprefs")
apps = []
for app in (apps_raw or []):
    app = dict(app)
    apps.append({
        "bundle-id": app.get("bundle-id", ""),
        "flags": int(app.get("flags", 0)),
        "path": app.get("path", ""),
    })
json.dump({"apps": apps}, sys.stdout)
`;
  const out = runPython(script);
  return JSON.parse(out);
}

export function writeNotificationFlag(bundleId: string, newFlags: number): void {
  const script = `
import sys
from CoreFoundation import (
    CFPreferencesCopyAppValue,
    CFPreferencesSetAppValue,
    CFPreferencesAppSynchronize,
)

DOMAIN = "com.apple.ncprefs"
apps = list(CFPreferencesCopyAppValue("apps", DOMAIN))
found = False
for i, app in enumerate(apps):
    app = dict(app)
    if app.get("bundle-id") == "${bundleId}":
        app["flags"] = ${newFlags}
        apps[i] = app
        found = True
        break
if not found:
    print("ERROR: bundle-id not found", file=sys.stderr)
    sys.exit(1)
CFPreferencesSetAppValue("apps", apps, DOMAIN)
CFPreferencesAppSynchronize(DOMAIN)
`;
  runPython(script);
  // Restart notification daemons to pick up changes (both auto-relaunch via launchd)
  execSync('killall usernoted 2>/dev/null; killall NotificationCenter 2>/dev/null || true');
}

export function findApp(apps: NcApp[], search: string): NcApp | undefined {
  const lower = search.toLowerCase();
  const exact = apps.find((a) => a['bundle-id'] === search);
  if (exact) return exact;
  return apps.find((a) => {
    const name = appName(a).toLowerCase();
    const bid = a['bundle-id'].toLowerCase();
    return name === lower || bid.includes(lower) || name.includes(lower);
  });
}

export function getUserApps(prefs: NcPrefs): NcApp[] {
  return prefs.apps
    .filter((a) => !a['bundle-id'].startsWith('_SYSTEM_CENTER_:'))
    .sort((a, b) => appName(a).localeCompare(appName(b)));
}

export interface SystemSoundState {
  /** Alert volume as 0-100 percentage. */
  volume: number;
  /** Alert sound name (derived from filename, e.g. "Breeze"). */
  soundName: string;
}

function tryExec(command: string): string | undefined {
  try {
    return execSync(command, { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
  } catch {
    return undefined;
  }
}

export function readSystemSoundState(): SystemSoundState {
  // Alert volume: try defaults first, fall back to AppleScript
  let volume: number | undefined;
  const volumeRaw = tryExec('defaults read NSGlobalDomain com.apple.sound.beep.volume');
  if (volumeRaw !== undefined) {
    volume = Math.round(parseFloat(volumeRaw) * 100);
  } else {
    const volumeSettings = tryExec('osascript -e "get volume settings"');
    const match = volumeSettings?.match(/alert volume:(\d+)/);
    if (match) volume = parseInt(match[1], 10);
  }

  // Alert sound: try NSGlobalDomain first, fall back to .GlobalPreferences plist
  const soundPath =
    tryExec('defaults read NSGlobalDomain com.apple.sound.beep.sound') ??
    tryExec(
      'defaults read ~/Library/Preferences/.GlobalPreferences.plist com.apple.sound.beep.sound',
    );
  const soundName = soundPath ? basename(soundPath, '.aiff') : '';

  return { volume: volume ?? 100, soundName };
}
