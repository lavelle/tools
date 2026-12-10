# usbutil

Fixes USB devices that are plugged in but not showing up on a Mac, by switching their hub port off and on again, so you never have to reach behind the desk and replug them.

```console
$ usbutil list
$ usbutil fix behringer
$ usbutil fix --all
```

An audio interface that wakes from sleep with no sound, a webcam that is not in the list in Zoom, a keyboard that types nothing until it is replugged: on a Mac these are usually the device failing to enumerate again after sleep or a hub reset, and the cure is a power cycle. A powered hub with per-port power switching can do that from software, through [uhubctl](https://github.com/mvp/uhubctl). usbutil finds which port each device is on, cycles that port, and then checks that the device works again: that macOS lists the audio interface in CoreAudio, the camera in CoreMediaIO, the keyboard in the HID registry, and the disk as mounted.

Each run is recorded, so `usbutil list` can say how this run differs from earlier ones, for example that a device which has worked every day for a month went missing today.

## Install

```sh
brew install uhubctl
pnpm add -g @lavelle/usbutil
mkdir -p ~/.config/usbutil
```

macOS only. Needs a hub that uhubctl supports with per-port power switching; [uhubctl's list](https://github.com/mvp/uhubctl#compatible-usb-hubs) names many.

Switching a port needs root. usbutil asks for your password once per run. To skip the prompt, allow uhubctl in sudoers (`sudo visudo -f /etc/sudoers.d/uhubctl`):

```
yourname ALL=(root) NOPASSWD: /opt/homebrew/bin/uhubctl
```

## Config

`~/.config/usbutil/usbutil.config.ts` lists the devices to manage. [examples/usbutil.config.ts](examples/usbutil.config.ts) has three real ones.

```ts
import { defineConfig } from '@lavelle/usbutil';

export default defineConfig({
  devices: [
    {
      name: 'webcam', // for usbutil fix webcam
      displayName: 'Logitech C920',
      usbId: '046d:08e5', // vendor:product
      match: 'C920', // matched against uhubctl and system_profiler
      kind: 'camera', // audio, camera, disk, keyboard or other
      hubPort: '4',
      hubSibling: 'audio',
      fallbackLocation: '1-1.2',
    },
  ],
});
```

A device that has dropped off the bus cannot be seen, which is exactly when its port needs cycling. So usbutil finds the port in three ways, in order: the device itself, if uhubctl still lists it; the current location of a `hubSibling` on the same hub plus the device's `hubPort`, which survives the bus renumbering that happens after sleep; and `fallbackLocation`, the last known location. `hubMatch` covers a device behind a hub of its own, such as a keyboard with built-in USB ports, where the port worth cycling is the inner hub's.

## Commands

| Command |  |
| --- | --- |
| `usbutil list` | Every registered device, its port, and whether it works. |
| `usbutil fix <name>`, `usbutil fix --all` | Cycle the port of one device, or of every device that is failing, then check them again. |
| `usbutil mount` | Mount external drives macOS left unmounted. |

## Licence

MIT
