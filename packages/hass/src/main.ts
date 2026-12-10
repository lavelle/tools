import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import { HTTP_METHODS, type HttpMethod, getHAConfig } from './ha-client.ts';
import {
  listEntities,
  getEntity,
  callServiceOnEntity,
  callServiceGlobal,
  triggerAutomation,
  activateScene,
  reloadDomain,
  rawApiCall,
  rawWsCall,
  writeJson,
  openCover,
  closeCover,
} from './core.ts';
import { controlBlinds } from './blinds.ts';
import { controlLights } from './lights.ts';
import { runSupervisorCommand } from './supervisor.ts';
import { listConfigEntries, printHistory, reloadIntegration } from './inspect.ts';
import { runHealthcheck } from '@lavelle/diag/healthcheck';
import { sectionNames, sections } from './health/index.ts';
import { withWS } from './ws-client.ts';
import { findUnsavedEntries, safeRestart, saveConfigEntry } from './restart.ts';
import {
  listAreas,
  createArea,
  updateArea,
  listFloors,
  createFloor,
  updateFloor,
  deleteFloor,
  listDevices,
  listEntitiesRegistry,
} from './registry.ts';
import {
  loadSonosConfig,
  play,
  pause,
  resume,
  stop,
  next,
  previous,
  setVolume,
  setShuffle,
  switchToTV,
  joinSpeaker,
  unjoin,
  status,
  listRadioStations,
  listPlaylists,
  listAll,
} from './sonos.ts';

function coerceShuffle(value: string): boolean {
  const normalized = value.toLowerCase();
  if (['true', 'on', 'yes', '1'].includes(normalized)) return true;
  if (['false', 'off', 'no', '0'].includes(normalized)) return false;
  throw new Error('enabled must be true/false, on/off, yes/no, or 1/0');
}

export async function main(): Promise<void> {
  const rawArgs = hideBin(process.argv);

  // Intercept 'ha' before yargs to pass through arbitrary args/flags
  // to the Supervisor CLI without yargs consuming them.
  if (rawArgs[0] === 'ha') {
    await runSupervisorCommand(rawArgs.slice(1));
    return;
  }

  // Intercept 'api' before yargs because yargs mangles JSON data arguments
  // (it tries to parse JSON values as positionals/flags).
  if (rawArgs[0] === 'api') {
    const [, rawMethod, endpoint, data] = rawArgs;
    const method = rawMethod?.toUpperCase() as HttpMethod | undefined;
    if (!method || !endpoint || !HTTP_METHODS.includes(method)) {
      console.error('Usage: hass api <GET|POST|DELETE> <endpoint> [json-data]');
      process.exit(1);
    }
    const config = getHAConfig();
    await rawApiCall(config, method, endpoint, data);
    return;
  }

  // Same reason as 'api': the JSON params must reach us untouched.
  if (rawArgs[0] === 'ws') {
    const [, type, data] = rawArgs;
    if (!type) {
      console.error(
        'Usage: hass ws <type> [json-params]   e.g. hass ws config/entity_registry/list',
      );
      process.exit(1);
    }
    await rawWsCall(getHAConfig(), type, data);
    return;
  }

  const argv = yargs(rawArgs)
    .scriptName('hass')
    .command(
      'healthcheck',
      'Run the Home Assistant health checks (Hue reachability, automation coverage, ...)',
      (y) =>
        y
          .option('only', {
            alias: 'o',
            type: 'array',
            string: true,
            description: `Limit to specific sections (${sectionNames.join(', ')})`,
          })
          .option('quiet', {
            alias: 'q',
            type: 'boolean',
            description: 'Only show warnings and failures',
          })
          .option('json', { type: 'boolean', description: 'Output the full report as JSON' })
          .option('stats', {
            type: 'boolean',
            default: true,
            description:
              'Show how this run differed from previous runs (full runs only; the log is written regardless)',
          }),
      async (argv) => {
        process.exitCode = await runHealthcheck({
          tool: 'hass',
          sections,
          only: argv.only,
          quiet: argv.quiet,
          json: argv.json,
          stats: argv.stats,
        });
      },
    )
    .command(
      'restart',
      'Restart HA safely: config check, refuse if any integration is unsaved, backup, restart, verify',
      (y) =>
        y.option('backup', {
          type: 'boolean',
          default: true,
          description: 'Take a full backup first (--no-backup to skip)',
        }),
      async (argv) => {
        await safeRestart(getHAConfig(), { backup: argv.backup });
      },
    )
    .command(
      'logs [source]',
      'Print the journal for core (default), supervisor, host or an add-on slug.',
      (y) =>
        y
          .positional('source', { type: 'string', default: 'core' })
          .option('lines', { alias: 'n', type: 'number', default: 200 })
          .option('boot', {
            type: 'number',
            default: 0,
            description: 'Host boot: 0 is the current one, -1 the one before',
          }),
      async (argv) => {
        const source = ['core', 'supervisor', 'host'].includes(argv.source)
          ? argv.source
          : `addons/${argv.source}`;
        await rawApiCall(
          getHAConfig(),
          'GET',
          `/api/hassio/${source}/logs/boots/${argv.boot}?lines=${argv.lines}&verbose`,
        );
      },
    )
    .command(
      'history <entity_ids..>',
      'Show state changes for one or more entities',
      (y) =>
        y
          .positional('entity_ids', { type: 'string', array: true, demandOption: true })
          .option('hours', {
            type: 'number',
            default: 24,
            description: 'How far back to look (the recorder keeps 10 days)',
          })
          .option('json', { type: 'boolean', description: 'Output raw entries as JSON' }),
      async (argv) => {
        await printHistory(getHAConfig(), argv.entity_ids, argv.hours, argv.json ?? false);
      },
    )
    .command('integration', 'List and reload integrations (config entries)', (y) =>
      y
        .command(
          'list [domain]',
          'List config entries, optionally for one domain',
          (y) => y.positional('domain', { type: 'string' }),
          async (argv) => {
            const entries = await listConfigEntries(getHAConfig(), argv.domain);
            for (const e of entries) {
              console.log(`${e.entry_id}  ${e.domain.padEnd(20)} ${e.state.padEnd(14)} ${e.title}`);
            }
          },
        )
        .command(
          'reload <target>',
          'Reload every entry for a domain (e.g. hue) or one entry by id',
          (y) => y.positional('target', { type: 'string', demandOption: true }),
          async (argv) => {
            await reloadIntegration(getHAConfig(), argv.target);
          },
        )
        .command(
          'unsaved',
          'List config entries HA has in memory but not on disk (a restart would delete them)',
          (y) => y,
          async () => {
            const unsaved = await findUnsavedEntries(getHAConfig());
            for (const e of unsaved)
              console.log(`${e.entry_id}  ${e.domain.padEnd(20)} ${e.title}`);
            if (unsaved.length === 0) console.log('Every config entry is saved to disk');
            else process.exitCode = 1;
          },
        )
        .command(
          'save <entry_id>',
          'Force HA to write a config entry that exists only in memory to disk',
          (y) => y.positional('entry_id', { type: 'string', demandOption: true }),
          async (argv) => {
            await saveConfigEntry(getHAConfig(), argv.entry_id);
          },
        )
        .demandCommand(1, 'Specify an integration command'),
    )
    .command(
      'list [domain]',
      'List all entities, optionally filtered by domain',
      (y) =>
        y.positional('domain', {
          describe: 'Domain to filter by (e.g., light, cover, media_player)',
          type: 'string',
        }),
      async (argv) => {
        const config = getHAConfig();
        await listEntities(config, argv.domain);
      },
    )
    .command(
      'get <entity_id>',
      'Get state and attributes of an entity',
      (y) =>
        y.positional('entity_id', {
          describe: 'Entity ID',
          type: 'string',
          demandOption: true,
        }),
      async (argv) => {
        const config = getHAConfig();
        await getEntity(config, argv.entity_id as string);
      },
    )
    .command(
      'call <service> <entity_id> [data]',
      'Call a service on an entity with optional JSON data',
      (y) =>
        y
          .positional('service', {
            describe: 'Service name (domain.service)',
            type: 'string',
            demandOption: true,
          })
          .positional('entity_id', {
            describe: 'Entity ID',
            type: 'string',
            demandOption: true,
          })
          .positional('data', {
            describe: 'Optional JSON data (e.g., \'{"brightness": 255}\')',
            type: 'string',
          }),
      async (argv) => {
        const config = getHAConfig();
        const data = argv.data ? JSON.parse(argv.data as string) : undefined;
        await callServiceOnEntity(config, argv.service as string, argv.entity_id as string, data);
      },
    )
    .command(
      'service <service> [data]',
      'Call a global service (without entity_id)',
      (y) =>
        y
          .positional('service', {
            describe: 'Service name (domain.service)',
            type: 'string',
            demandOption: true,
          })
          .positional('data', {
            describe: 'Optional JSON data',
            type: 'string',
          }),
      async (argv) => {
        const config = getHAConfig();
        const data = argv.data ? JSON.parse(argv.data as string) : undefined;
        await callServiceGlobal(config, argv.service as string, data);
      },
    )
    .command(
      'trigger <entity_id>',
      'Trigger an automation',
      (y) =>
        y.positional('entity_id', {
          describe: 'Automation entity ID',
          type: 'string',
          demandOption: true,
        }),
      async (argv) => {
        const config = getHAConfig();
        await triggerAutomation(config, argv.entity_id as string);
      },
    )
    .command(
      'scene <entity_id>',
      'Activate a scene',
      (y) =>
        y.positional('entity_id', {
          describe: 'Scene entity ID',
          type: 'string',
          demandOption: true,
        }),
      async (argv) => {
        const config = getHAConfig();
        await activateScene(config, argv.entity_id as string);
      },
    )
    .command(
      'reload <domain>',
      'Reload configuration for a domain',
      (y) =>
        y.positional('domain', {
          describe: 'Domain to reload (e.g., automation, script)',
          type: 'string',
          demandOption: true,
        }),
      async (argv) => {
        const config = getHAConfig();
        await reloadDomain(config, argv.domain as string);
      },
    )
    .command(
      'api <method> <endpoint> [data]',
      'Make a raw API call',
      (y) =>
        y
          .positional('method', {
            describe: 'HTTP method',
            type: 'string',
            demandOption: true,
            choices: HTTP_METHODS,
          })
          .positional('endpoint', {
            describe: 'API endpoint (e.g., /api/states)',
            type: 'string',
            demandOption: true,
          })
          .positional('data', {
            describe: 'Optional JSON data for POST requests',
            type: 'string',
          }),
      async (argv) => {
        const config = getHAConfig();
        await rawApiCall(
          config,
          argv.method as HttpMethod,
          argv.endpoint as string,
          argv.data as string | undefined,
        );
      },
    )
    .command(
      'open <entity_id>',
      'Open a cover (tilt position for tilt blinds, open_cover otherwise)',
      (y) =>
        y.positional('entity_id', {
          describe: 'Cover entity ID',
          type: 'string',
          demandOption: true,
        }),
      async (argv) => {
        const config = getHAConfig();
        await openCover(config, argv.entity_id as string);
      },
    )
    .command(
      'close <entity_id>',
      'Close a cover (tilt position for tilt blinds, close_cover otherwise)',
      (y) =>
        y.positional('entity_id', {
          describe: 'Cover entity ID',
          type: 'string',
          demandOption: true,
        }),
      async (argv) => {
        const config = getHAConfig();
        await closeCover(config, argv.entity_id as string);
      },
    )
    .command(
      'blinds <name> <action>',
      'Control blinds by friendly name',
      (y) =>
        y
          .positional('name', {
            describe: 'A blind alias from the settings file, a cover entity ID, or all',
            type: 'string',
            demandOption: true,
          })
          .positional('action', {
            describe: 'Action to perform',
            type: 'string',
            demandOption: true,
            choices: ['open', 'close'] as const,
          }),
      async (argv) => {
        const config = getHAConfig();
        await controlBlinds(config, argv.name as string, argv.action as 'open' | 'close');
      },
    )
    .command(
      'lights <name> <action>',
      'Control lights by friendly name',
      (y) =>
        y
          .positional('name', {
            describe: 'A light alias or group from the settings file, a light entity ID, or all',
            type: 'string',
            demandOption: true,
          })
          .positional('action', {
            describe: 'Action to perform',
            type: 'string',
            demandOption: true,
            choices: ['on', 'off'] as const,
          }),
      async (argv) => {
        const config = getHAConfig();
        await controlLights(config, argv.name as string, argv.action as 'on' | 'off');
      },
    )
    .command('sonos', 'Control Sonos speakers', (y) =>
      y
        .command(
          'play <speaker> <url>',
          'Play a radio station (by name) or Spotify URL',
          (y) =>
            y
              .positional('speaker', {
                describe: 'A speaker alias from the settings file, or a media_player entity ID',
                type: 'string',
                demandOption: true,
              })
              .positional('url', {
                describe: 'Radio station name, playlist name, or Spotify URL',
                type: 'string',
                demandOption: true,
              }),
          async (argv) => {
            const config = getHAConfig();
            const sonosConfig = loadSonosConfig();
            await play(config, argv.speaker as string, argv.url as string, sonosConfig);
          },
        )
        .command(
          'pause <speaker>',
          'Pause playback',
          (y) =>
            y.positional('speaker', {
              describe: 'A speaker alias from the settings file, or a media_player entity ID',
              type: 'string',
              demandOption: true,
            }),
          async (argv) => {
            const config = getHAConfig();
            await pause(config, argv.speaker as string);
          },
        )
        .command(
          'resume <speaker>',
          'Resume playback',
          (y) =>
            y.positional('speaker', {
              describe: 'A speaker alias from the settings file, or a media_player entity ID',
              type: 'string',
              demandOption: true,
            }),
          async (argv) => {
            const config = getHAConfig();
            await resume(config, argv.speaker as string);
          },
        )
        .command(
          'stop <speaker>',
          'Stop playback',
          (y) =>
            y.positional('speaker', {
              describe: 'A speaker alias from the settings file, or a media_player entity ID',
              type: 'string',
              demandOption: true,
            }),
          async (argv) => {
            const config = getHAConfig();
            await stop(config, argv.speaker as string);
          },
        )
        .command(
          'next <speaker>',
          'Skip to next track',
          (y) =>
            y.positional('speaker', {
              describe: 'A speaker alias from the settings file, or a media_player entity ID',
              type: 'string',
              demandOption: true,
            }),
          async (argv) => {
            const config = getHAConfig();
            await next(config, argv.speaker as string);
          },
        )
        .command(
          'previous <speaker>',
          'Go to previous track',
          (y) =>
            y.positional('speaker', {
              describe: 'A speaker alias from the settings file, or a media_player entity ID',
              type: 'string',
              demandOption: true,
            }),
          async (argv) => {
            const config = getHAConfig();
            await previous(config, argv.speaker as string);
          },
        )
        .command(
          'volume <speaker> <level>',
          'Set volume (0-100)',
          (y) =>
            y
              .positional('speaker', {
                describe: 'A speaker alias from the settings file, or a media_player entity ID',
                type: 'string',
                demandOption: true,
              })
              .positional('level', {
                describe: 'Volume level (0-100)',
                type: 'number',
                demandOption: true,
              }),
          async (argv) => {
            const config = getHAConfig();
            await setVolume(config, argv.speaker as string, argv.level as number);
          },
        )
        .command(
          'shuffle <speaker> <enabled>',
          'Enable or disable shuffle',
          (y) =>
            y
              .positional('speaker', {
                describe: 'A speaker alias from the settings file, or a media_player entity ID',
                type: 'string',
                demandOption: true,
              })
              .positional('enabled', {
                describe: 'Enable shuffle (true/false, on/off, yes/no, 1/0)',
                type: 'string',
                demandOption: true,
                coerce: coerceShuffle,
              }),
          async (argv) => {
            const config = getHAConfig();
            await setShuffle(config, argv.speaker as string, argv.enabled as boolean);
          },
        )
        .command(
          'tv <speaker>',
          'Switch speaker to TV input (Beam/Arc only)',
          (y) =>
            y.positional('speaker', {
              describe: 'A speaker alias from the settings file, or a media_player entity ID',
              type: 'string',
              demandOption: true,
            }),
          async (argv) => {
            const config = getHAConfig();
            await switchToTV(config, argv.speaker as string);
          },
        )
        .command(
          'join <speaker> <master>',
          'Make a speaker join/mirror another speaker',
          (y) =>
            y
              .positional('speaker', {
                describe: 'Speaker to join',
                type: 'string',
                demandOption: true,
              })
              .positional('master', {
                describe: 'Speaker to mirror',
                type: 'string',
                demandOption: true,
              }),
          async (argv) => {
            const config = getHAConfig();
            await joinSpeaker(config, argv.speaker as string, argv.master as string);
          },
        )
        .command(
          'unjoin <speaker>',
          'Remove a speaker from its group',
          (y) =>
            y.positional('speaker', {
              describe: 'A speaker alias from the settings file, or a media_player entity ID',
              type: 'string',
              demandOption: true,
            }),
          async (argv) => {
            const config = getHAConfig();
            await unjoin(config, argv.speaker as string);
          },
        )
        .command(
          'status <speaker>',
          'Show current playback status',
          (y) =>
            y.positional('speaker', {
              describe: 'A speaker alias from the settings file, or a media_player entity ID',
              type: 'string',
              demandOption: true,
            }),
          async (argv) => {
            const config = getHAConfig();
            await status(config, argv.speaker as string);
          },
        )
        .command(
          'stations',
          'List available radio stations',
          () => {},
          () => {
            const sonosConfig = loadSonosConfig();
            listRadioStations(sonosConfig.radio);
          },
        )
        .command(
          'playlists',
          'List configured Spotify playlists',
          () => {},
          () => {
            const sonosConfig = loadSonosConfig();
            listPlaylists(sonosConfig.playlists);
          },
        )
        .command(
          'list',
          'List all playlists and radio stations',
          () => {},
          () => {
            const sonosConfig = loadSonosConfig();
            listAll(sonosConfig);
          },
        )
        .demandCommand(1, 'You must specify a sonos command'),
    )
    .command('registry', 'Manage areas, floors, devices and entity registry', (y) =>
      y
        .command('area', 'Manage areas', (y) =>
          y
            .command(
              'list',
              'List all areas',
              (y) =>
                y.option('json', { type: 'boolean', description: 'Output full entries as JSON' }),
              async (argv) => {
                const config = getHAConfig();
                const areas = await listAreas(config);
                if (argv.json) return writeJson(areas);
                const sorted = [...areas].sort((a, b) => a.name.localeCompare(b.name));
                for (const a of sorted) {
                  const floor = a.floor_id ?? '-';
                  const icon = a.icon ?? '-';
                  console.log(
                    `${a.area_id.padEnd(30)} ${a.name.padEnd(25)} floor:${floor.padEnd(
                      12,
                    )} icon:${icon}`,
                  );
                }
              },
            )
            .command(
              'create <name>',
              'Create a new area',
              (y) =>
                y
                  .positional('name', { type: 'string', demandOption: true })
                  .option('floor', { type: 'string', description: 'Floor ID' })
                  .option('icon', { type: 'string', description: 'MDI icon (e.g. mdi:sofa)' }),
              async (argv) => {
                const config = getHAConfig();
                const area = await createArea(config, {
                  name: argv.name as string,
                  floor_id: (argv.floor as string | undefined) ?? null,
                  icon: (argv.icon as string | undefined) ?? null,
                });
                console.log(`Created area: ${area.area_id} (${area.name})`);
              },
            )
            .command(
              'update <area_id>',
              'Update an area (name, floor, icon)',
              (y) =>
                y
                  .positional('area_id', { type: 'string', demandOption: true })
                  .option('name', { type: 'string' })
                  .option('floor', { type: 'string', description: 'Floor ID (pass "" to clear)' })
                  .option('icon', { type: 'string', description: 'MDI icon (pass "" to clear)' }),
              async (argv) => {
                const config = getHAConfig();
                const params: Record<string, string | null> = {};
                if (argv.name !== undefined) params.name = argv.name as string;
                if (argv.floor !== undefined) params.floor_id = (argv.floor as string) || null;
                if (argv.icon !== undefined) params.icon = (argv.icon as string) || null;
                const area = await updateArea(config, argv.area_id as string, params);
                console.log(`Updated area: ${area.area_id} (${area.name})`);
              },
            )
            .command(
              'delete <area_ids..>',
              'Delete one or more areas',
              (y) =>
                y.positional('area_ids', {
                  type: 'string',
                  array: true,
                  demandOption: true,
                }),
              async (argv) => {
                const config = getHAConfig();
                const ids = argv.area_ids as string[];
                await withWS(config, async (ws) => {
                  for (const id of ids) {
                    await ws.send('config/area_registry/delete', { area_id: id });
                    console.log(`Deleted area: ${id}`);
                  }
                });
              },
            )
            .demandCommand(1, 'Specify an area command'),
        )
        .command('floor', 'Manage floors', (y) =>
          y
            .command(
              'list',
              'List all floors',
              (y) =>
                y.option('json', { type: 'boolean', description: 'Output full entries as JSON' }),
              async (argv) => {
                const config = getHAConfig();
                const floors = await listFloors(config);
                if (argv.json) return writeJson(floors);
                for (const f of floors) {
                  console.log(`${f.floor_id.padEnd(20)} ${f.name.padEnd(20)} level:${f.level}`);
                }
              },
            )
            .command(
              'create <name>',
              'Create a floor',
              (y) =>
                y
                  .positional('name', { type: 'string', demandOption: true })
                  .option('level', { type: 'number', demandOption: true })
                  .option('icon', { type: 'string' }),
              async (argv) => {
                const config = getHAConfig();
                const floor = await createFloor(config, {
                  name: argv.name as string,
                  level: argv.level as number,
                  icon: (argv.icon as string | undefined) ?? null,
                });
                console.log(`Created floor: ${floor.floor_id} (${floor.name})`);
              },
            )
            .command(
              'update <floor_id>',
              'Update a floor',
              (y) =>
                y
                  .positional('floor_id', { type: 'string', demandOption: true })
                  .option('name', { type: 'string' })
                  .option('level', { type: 'number' })
                  .option('icon', { type: 'string', description: 'MDI icon (pass "" to clear)' }),
              async (argv) => {
                const config = getHAConfig();
                const params: Record<string, string | number | null> = {};
                if (argv.name !== undefined) params.name = argv.name as string;
                if (argv.level !== undefined) params.level = argv.level as number;
                if (argv.icon !== undefined) params.icon = (argv.icon as string) || null;
                const floor = await updateFloor(config, argv.floor_id as string, params);
                console.log(`Updated floor: ${floor.floor_id} (${floor.name})`);
              },
            )
            .command(
              'delete <floor_id>',
              'Delete a floor',
              (y) => y.positional('floor_id', { type: 'string', demandOption: true }),
              async (argv) => {
                const config = getHAConfig();
                await deleteFloor(config, argv.floor_id as string);
                console.log(`Deleted floor: ${argv.floor_id}`);
              },
            )
            .demandCommand(1, 'Specify a floor command'),
        )
        .command('device', 'Manage devices', (y) =>
          y
            .command(
              'list [filter]',
              'List devices, optionally filtered by name',
              (y) =>
                y
                  .positional('filter', { type: 'string', description: 'Name substring filter' })
                  .option('area', { type: 'string', description: 'Filter by area ID' })
                  .option('json', {
                    type: 'boolean',
                    description: 'Output full entries (model, manufacturer, ...) as JSON',
                  }),
              async (argv) => {
                const config = getHAConfig();
                let devices = await listDevices(config);
                if (argv.filter) {
                  const f = (argv.filter as string).toLowerCase();
                  devices = devices.filter(
                    (d) =>
                      d.name?.toLowerCase().includes(f) ||
                      d.name_by_user?.toLowerCase().includes(f),
                  );
                }
                if (argv.area) {
                  devices = devices.filter((d) => d.area_id === argv.area);
                }
                if (argv.json) return writeJson(devices);
                const sorted = [...devices].sort((a, b) =>
                  (a.name_by_user ?? a.name ?? '').localeCompare(b.name_by_user ?? b.name ?? ''),
                );
                for (const d of sorted) {
                  const display = d.name_by_user ?? d.name ?? d.id;
                  const area = d.area_id ?? '-';
                  console.log(`${d.id}  ${display.padEnd(35)} area:${area}`);
                }
              },
            )
            .command(
              'set-area <area_id> <device_ids..>',
              'Assign one or more devices to an area (use "" as area to unassign)',
              (y) =>
                y
                  .positional('area_id', { type: 'string', demandOption: true })
                  .positional('device_ids', { type: 'string', array: true, demandOption: true }),
              async (argv) => {
                const config = getHAConfig();
                const areaId = (argv.area_id as string) || null;
                const ids = argv.device_ids as string[];
                await withWS(config, async (ws) => {
                  for (const id of ids) {
                    await ws.send('config/device_registry/update', {
                      device_id: id,
                      area_id: areaId,
                    });
                    console.log(`Device ${id} -> area: ${areaId ?? '(unassigned)'}`);
                  }
                });
              },
            )
            .command(
              'set-name <device_id> <name>',
              'Set a device display name (use "" to revert to the integration default)',
              (y) =>
                y
                  .positional('device_id', { type: 'string', demandOption: true })
                  .positional('name', { type: 'string', demandOption: true }),
              async (argv) => {
                const config = getHAConfig();
                const deviceId = argv.device_id as string;
                const name = (argv.name as string) || null;
                await withWS(config, async (ws) => {
                  await ws.send('config/device_registry/update', {
                    device_id: deviceId,
                    name_by_user: name,
                  });
                  console.log(`Device ${deviceId} -> name: ${name ?? '(default)'}`);
                });
              },
            )
            .demandCommand(1, 'Specify a device command'),
        )
        .command('entity', 'Manage entity registry', (y) =>
          y
            .command(
              'list [filter]',
              'List entity registry entries, optionally filtered',
              (y) =>
                y
                  .positional('filter', {
                    type: 'string',
                    description: 'entity_id substring filter',
                  })
                  .option('area', { type: 'string', description: 'Filter by area ID' })
                  .option('no-area', {
                    type: 'boolean',
                    description: 'Show only unassigned entities',
                  })
                  .option('platform', {
                    type: 'string',
                    description: 'Filter by integration (e.g. hue, mqtt)',
                  })
                  .option('json', {
                    type: 'boolean',
                    description: 'Output full entries (platform, device_id, ...) as JSON',
                  }),
              async (argv) => {
                const config = getHAConfig();
                let entities = await listEntitiesRegistry(config);
                if (argv.filter) {
                  const f = (argv.filter as string).toLowerCase();
                  entities = entities.filter((e) => e.entity_id.toLowerCase().includes(f));
                }
                if (argv.area) {
                  entities = entities.filter((e) => e.area_id === argv.area);
                }
                if (argv['no-area']) {
                  entities = entities.filter((e) => e.area_id === null);
                }
                if (argv.platform) {
                  entities = entities.filter((e) => e.platform === argv.platform);
                }
                if (argv.json) return writeJson(entities);
                for (const e of entities) {
                  const area = e.area_id ?? '-';
                  console.log(`${e.entity_id.padEnd(50)} area:${area}`);
                }
              },
            )
            .command(
              'set-area <area_id> <entity_ids..>',
              'Assign one or more entities to an area (use "" as area to unassign)',
              (y) =>
                y
                  .positional('area_id', { type: 'string', demandOption: true })
                  .positional('entity_ids', { type: 'string', array: true, demandOption: true }),
              async (argv) => {
                const config = getHAConfig();
                const areaId = (argv.area_id as string) || null;
                const ids = argv.entity_ids as string[];
                await withWS(config, async (ws) => {
                  for (const id of ids) {
                    await ws.send('config/entity_registry/update', {
                      entity_id: id,
                      area_id: areaId,
                    });
                    console.log(`Entity ${id} -> area: ${areaId ?? '(unassigned)'}`);
                  }
                });
              },
            )
            .command(
              'disable <entity_ids..>',
              'Disable one or more entities (HA stops operating on them)',
              (y) =>
                y.positional('entity_ids', {
                  type: 'string',
                  array: true,
                  demandOption: true,
                }),
              async (argv) => {
                const config = getHAConfig();
                const ids = argv.entity_ids as string[];
                await withWS(config, async (ws) => {
                  for (const id of ids) {
                    await ws.send('config/entity_registry/update', {
                      entity_id: id,
                      disabled_by: 'user',
                    });
                    console.log(`Entity ${id} -> disabled`);
                  }
                });
              },
            )
            .command(
              'enable <entity_ids..>',
              'Re-enable one or more previously disabled entities',
              (y) =>
                y.positional('entity_ids', {
                  type: 'string',
                  array: true,
                  demandOption: true,
                }),
              async (argv) => {
                const config = getHAConfig();
                const ids = argv.entity_ids as string[];
                await withWS(config, async (ws) => {
                  for (const id of ids) {
                    await ws.send('config/entity_registry/update', {
                      entity_id: id,
                      disabled_by: null,
                    });
                    console.log(`Entity ${id} -> enabled`);
                  }
                });
              },
            )
            .command(
              'rename <entity_id> <new_entity_id>',
              'Change an entity_id (e.g. after renaming a Zigbee2MQTT device)',
              (y) =>
                y
                  .positional('entity_id', { type: 'string', demandOption: true })
                  .positional('new_entity_id', { type: 'string', demandOption: true }),
              async (argv) => {
                const config = getHAConfig();
                const entityId = argv.entity_id as string;
                const newEntityId = argv.new_entity_id as string;
                await withWS(config, async (ws) => {
                  await ws.send('config/entity_registry/update', {
                    entity_id: entityId,
                    new_entity_id: newEntityId,
                  });
                  console.log(`Entity ${entityId} -> ${newEntityId}`);
                });
              },
            )
            .command(
              'set-name <entity_id> <name>',
              'Set an entity friendly name (use "" to revert to the integration default)',
              (y) =>
                y
                  .positional('entity_id', { type: 'string', demandOption: true })
                  .positional('name', { type: 'string', demandOption: true }),
              async (argv) => {
                const config = getHAConfig();
                const entityId = argv.entity_id as string;
                const name = (argv.name as string) || null;
                await withWS(config, async (ws) => {
                  await ws.send('config/entity_registry/update', {
                    entity_id: entityId,
                    name,
                  });
                  console.log(`Entity ${entityId} -> name: ${name ?? '(default)'}`);
                });
              },
            )
            .demandCommand(1, 'Specify an entity command'),
        )
        .demandCommand(1, 'Specify a registry command'),
    )
    .demandCommand(1, 'You must specify a command')
    .help()
    .strict()
    // A command that fails is reported in one line by index.ts. Help is shown
    // only for a usage mistake, which yargs reports without an error object.
    .fail((message, err, y) => {
      if (err) throw err;
      y.showHelp();
      console.error(`\n${message}`);
      process.exit(1);
    })
    .parseAsync();

  await argv;
}
