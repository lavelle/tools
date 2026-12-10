// ~/.config/macperms/macperms.config.ts
import { defineConfig } from '@lavelle/macperms';

export default defineConfig({
  notifs: {
    // Apps by name (as in System Settings, Notifications) or bundle ID.
    // Apps not listed are left as they are.
    apps: {
      Slack: { enabled: true, sound: false },
      Spotify: { enabled: false },
      'Microsoft Teams': { enabled: true, sound: true },
    },
    system: {
      // Warn if the alert volume is below this (0-100).
      minAlertVolume: 50,
      // Warn if the alert sound is not this one.
      alertSound: 'Blow',
    },
  },

  startup: {
    // Must never open at login: `check` exits 1 if one is registered, and
    // `apply` unregisters it. Case-insensitive substrings of the item name,
    // launchd label or path.
    blocked: ['Spotify', 'Adobe', 'zoom', 'com.docker.helper'],

    // Expected to open at login: `check` warns if one disappears.
    allowed: ['1password', 'Raycast', 'Rectangle'],

    // Left out of the report entirely.
    ignore: ['com.apple.'],
  },
});
