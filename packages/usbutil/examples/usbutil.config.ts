// ~/.config/usbutil/usbutil.config.ts
// Three devices on one hub: an audio interface, a webcam, and a keyboard with a
// built-in hub of its own, which needs hubMatch.
import { defineConfig } from '@lavelle/usbutil';

export default defineConfig({
  devices: [
    {
      name: 'behringer',
      displayName: 'Behringer UMC204HD Audio Interface',
      usbId: '1397:0508',
      match: 'BEHRINGER',
      kind: 'audio',
      hubPort: '2',
      hubSibling: 'c920',
      fallbackLocation: '1-1.2',
    },
    {
      name: 'c920',
      displayName: 'Logitech HD Pro Webcam C920',
      usbId: '046d:08e5',
      match: 'C920',
      kind: 'camera',
      hubPort: '4',
      hubSibling: 'behringer',
      fallbackLocation: '1-1.2',
    },
    {
      name: 'dropalt',
      displayName: 'Drop ALT Keyboard',
      usbId: '04d8:eed3',
      match: 'Massdrop',
      // The ALT has a built-in 2-port hub (04d8:eec5) and the keyboard hangs off it. That
      // inner hub is ganged, so uhubctl never lists the keyboard's own port -- port 1 of the
      // outer hub, where the Massdrop hub is plugged, is what we can see and cycle.
      hubMatch: '04d8:eec5',
      kind: 'keyboard',
      hubPort: '1',
      hubSibling: 'behringer',
      fallbackLocation: '1-1.2',
    },
  ],
});
