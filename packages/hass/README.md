# hass

A command-line client for [Home Assistant](https://www.home-assistant.io): entities and services, lights, blinds and Sonos by short name, the area, floor, device and entity registries, integrations, history, the Supervisor, health checks, and a restart that refuses to lose anything.

It works well as a tool for a coding agent too: every command is one line, output is plain text or `--json`, and the riskiest operation, restarting HA, can only be done the safe way.

```console
$ hass lights kitchen on
Turned on kitchen (light.kitchen)

$ hass sonos play living fip
$ hass history binary_sensor.front_door --hours 6
$ hass registry entity rename light.hue_color_lamp_3 light.desk_lamp
$ hass registry device set-area study 6d2c...e41
$ hass integration unsaved
$ hass restart
Config check passed
All 64 config entries are saved to disk
Taking a backup before restarting...
```

## Install

```sh
pnpm add -g @lavelle/hass
export HASS_SERVER=http://homeassistant.local:8123
export HASS_TOKEN=...      # your HA profile, Security, Long-lived access tokens
hass list light
```

Or put the server and token in `~/.config/hass/hass.config.yaml`; see [examples/hass.config.yaml](examples/hass.config.yaml) for every setting. Requires Node 22 or later (for the built-in WebSocket client).

## Commands

### Entities and services

| Command |  |
| --- | --- |
| `hass list [domain]` | Every entity, or those in one domain. |
| `hass get <entity_id>` | State and attributes, as JSON. |
| `hass call <service> <entity_id> [json]` | Call a service on an entity, e.g. `hass call light.turn_on light.desk '{"brightness_pct": 40}'`. |
| `hass service <service> [json]` | Call a service with no target. |
| `hass trigger`, `hass scene` | Trigger an automation, activate a scene. |
| `hass reload <domain>` | Reload automations, scripts, scenes and so on. |
| `hass history <entity_ids..> [--hours 24]` | State changes over a period. |
| `hass api <GET\|POST\|DELETE> <endpoint> [json]` | Any REST call. |
| `hass ws <type> [json]` | Any WebSocket command, e.g. `hass ws config/entity_registry/list`. |

### Lights, blinds and speakers

| Command |  |
| --- | --- |
| `hass lights <name\|group\|all> <on\|off>` |  |
| `hass blinds <name\|all> <open\|close>`, `hass open`, `hass close` | Covers driven by tilt (most smart blinds) are set to a tilt position; others use `open_cover` and `close_cover`. |
| `hass sonos play <speaker> <station\|playlist\|spotify-url>` | Plus `pause`, `resume`, `stop`, `next`, `previous`, `volume`, `shuffle`, `tv`, `join`, `unjoin`, `status`, `stations`, `playlists`. |

Names are aliases from the settings file, or entity IDs, or a bare name that becomes `<domain>.<name>`. Aliases are worth setting where entity IDs do not match room names, as often happens with Hue room groups (`light.living_room_2`).

### Registry

`hass registry area|floor` lists, creates, updates and deletes areas and floors. `hass registry device|entity` lists devices and entities, assigns them to areas, names them, and enables, disables or renames entity IDs. This is the work that takes the longest in the UI when setting up a house: naming forty new devices and putting them in rooms.

### Integrations and the Supervisor

| Command |  |
| --- | --- |
| `hass integration list [domain]` | Config entries and their state. |
| `hass integration reload <entry_id\|domain>` |  |
| `hass integration unsaved` | Entries HA holds in memory but has not written to disk. A restart deletes them. |
| `hass integration save <entry_id>` | Make HA write one to disk. |
| `hass logs [core\|supervisor\|host\|<add-on>]` | The journal. |
| `hass ha <args..>` | The Supervisor CLI (`ha`) on the HA host, over SSH. |

### Restarting safely

`hass restart` checks the config, refuses if any integration exists only in memory, takes a full backup, restarts, waits until HA is running, and then checks that every integration came back. Restarting any other way (`hass service homeassistant.restart`, `hass api`, `hass ws`, `hass ha core restart`) is refused with a pointer to it.

The unsaved-integration check exists because of a real failure: an integration added through a config flow can sit in memory without being written to `core.config_entries`, and the next restart silently deletes it. The check reads that file over SSH, so `hass restart` needs `ssh.host` set.

### Health checks

`hass healthcheck` runs a set of checks and records each run, so the report shows what changed since last time:

- **config-entries**: integrations HA holds in memory but has not saved, which the next restart would delete.
- **hue-reachability**: Hue bulbs that are unavailable, and for how long.
- **hue-automations**: bulbs that no automation turns on, or none turns off, worked out from your automations, scripts and scenes, following Hue room groups, Hue and YAML scenes, scripts, and area and device targets. Needs `configDir`.

`--only`, `--quiet` and `--json` narrow and format the report.

## Settings

All optional except the connection. See [examples/hass.config.yaml](examples/hass.config.yaml).

| Setting |  |
| --- | --- |
| `server`, `token` or `tokenFile` | The connection. `HASS_SERVER` and `HASS_TOKEN` take precedence. |
| `ssh.host`, `ssh.port` | The HA host, through the SSH add-on, for `hass ha` and `hass restart`. |
| `configDir` | A local copy of HA's config directory, for the automation coverage check. |
| `aliases.lights`, `aliases.lightGroups`, `aliases.blinds`, `aliases.speakers` | Short names. |
| `blinds.tiltOpen`, `blinds.tiltClosed` | Tilt positions (default 50 and 100). |
| `sonos.playlists`, `sonos.radio` | Names for Spotify playlists and stream URLs. |
| `failOnTailscale` | Refuse to run while Tailscale is up, for networks where that stops HA answering on the LAN. |

`.local` hostnames are resolved to IPv4 before each request, since Node often fails on the IPv6 link-local addresses mDNS returns. Requests time out after 6 seconds, except config flows and Supervisor calls, which can take minutes and lose work if cut short.

## Licence

MIT
