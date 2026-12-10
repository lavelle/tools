# macperms

Keeps two macOS settings in a config file instead of in System Settings: which apps may send notifications (and with what sound), and what opens at login.

```console
$ macperms check
Notifications
2 app difference(s) found:
  Slack: enabled is off, want on
  Slack: sound is on, want off

Startup items
Blocked apps opening at startup (1):
  com.spotify.client.startuphelper [background-item]
Expected at startup but not registered (1):
  Rectangle

$ macperms apply
```

Apps add login items and launch agents when they update, and switch their notifications back on after a reinstall. Neither is in a file you can keep in git, so on a new Mac, or months later, there is no record of how things were meant to be. `macperms check` exits 1 when the Mac has drifted from the config, so it can run from a setup script or on a schedule. `macperms apply` puts it back.

## Install

```sh
pnpm add -g @lavelle/macperms
mkdir -p ~/.config/macperms
macperms init > ~/.config/macperms/macperms.config.ts   # then edit it
```

Reading and writing notification settings needs [uv](https://docs.astral.sh/uv/), which runs a short Python script against the CoreFoundation preferences API (PyObjC). Going through that API rather than editing the plist keeps the preferences daemon's cache in step, so a change takes effect without logging out.

## Config

```ts
import { defineConfig } from '@lavelle/macperms';

export default defineConfig({
  notifs: {
    apps: {
      Slack: { enabled: true, sound: false },
      Spotify: { enabled: false },
    },
    system: { minAlertVolume: 50, alertSound: 'Blow' },
  },
  startup: {
    blocked: ['Spotify', 'Adobe', 'zoom'],
    allowed: ['1password', 'Raycast'],
    ignore: ['com.apple.'],
  },
});
```

Startup rules match as case-insensitive substrings of an item's name, launchd label or path. Apps are matched by display name or bundle ID. `$MACPERMS_CONFIG` points at a config elsewhere.

## Commands

| Command |  |
| --- | --- |
| `macperms`, `macperms check` | Compare both against the config. `check` exits 1 on any difference. |
| `macperms apply` | Apply both. |
| `macperms notifs [check\|apply]` | Every app's notification settings, or just the check or apply. |
| `macperms notifs enable\|disable\|mute\|unmute <app>` | Change one app. |
| `macperms startup [check\|apply]` | Everything registered to open at startup: login items, launch agents and daemons, and background items. |

## What it can and cannot change

- **Login items**: removed through System Events.
- **Launch agents**: switched off with `launchctl disable`, which needs no sudo and survives the app rewriting its plist.
- **Background items** registered by an app with `SMAppService`, and root-owned launch daemons: reported only. macOS offers no supported way to remove them without the app or sudo, so `apply` says which ones to switch off in System Settings, General, Login Items.

## Licence

MIT
