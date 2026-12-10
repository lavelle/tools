import chalk from 'chalk';
import {
  type HomeAssistantConfig,
  callService,
  getState,
  resolveKnownEntity,
} from './ha-client.ts';
import { resolveEntity, settings, settingsPath } from './settings.ts';

interface SpeakerMap {
  [key: string]: string;
}

export interface SonosConfig {
  playlists: SpeakerMap;
  radio: SpeakerMap;
}

/** Stations available with no settings, as Sonos stream URIs. */
export const DEFAULT_RADIO: SpeakerMap = {
  fip: 'x-rincon-mp3radio://direct.fipradio.fr/live/fip-midfi.mp3',
  jazz24: 'x-rincon-mp3radio://live.streamtheworld.com/JAZZ24_JAZZ_SC',
  'classic-fm': 'x-rincon-mp3radio://media-ice.musicradio.com/ClassicFMMP3',
  'radio-4': 'x-rincon-mp3radio://stream.live.vc.bbcmedia.co.uk/bbc_radio_fourfm',
  '6music': 'x-rincon-mp3radio://stream.live.vc.bbcmedia.co.uk/bbc_6music',
};

/** Playlists and stations from the settings file, over the default stations. */
export function loadSonosConfig(): SonosConfig {
  const sonos = settings().sonos ?? {};
  return {
    playlists: sonos.playlists ?? {},
    radio: { ...DEFAULT_RADIO, ...sonos.radio },
  };
}

/** A speaker alias from aliases.speakers, an entity ID, or media_player.<name>. */
export function getSpeakerEntityId(speaker: string): string {
  return resolveEntity('media_player', speaker, settings().aliases?.speakers ?? {});
}

/** getSpeakerEntityId, checked against HA when the name has no alias. */
function speakerEntity(config: HomeAssistantConfig, speaker: string): Promise<string> {
  return resolveKnownEntity(
    config,
    'speaker',
    'media_player',
    speaker,
    settings().aliases?.speakers ?? {},
  );
}

export interface ResolvedMedia {
  contentId: string;
  description: string;
  isPlaylist: boolean;
}

export function resolveMedia(
  urlOrStation: string,
  playlists: SpeakerMap,
  radioStations: SpeakerMap,
): ResolvedMedia {
  // Check if it's a pre-configured playlist
  if (playlists[urlOrStation.toLowerCase()]) {
    return {
      contentId: playlists[urlOrStation.toLowerCase()],
      description: `playlist "${urlOrStation}"`,
      isPlaylist: true,
    };
  }
  // Check if it's a pre-configured radio station
  if (radioStations[urlOrStation.toLowerCase()]) {
    return {
      contentId: radioStations[urlOrStation.toLowerCase()],
      description: `${urlOrStation} radio`,
      isPlaylist: false,
    };
  }
  // Direct radio stream URL
  if (urlOrStation.startsWith('x-rincon-mp3radio://')) {
    return {
      contentId: urlOrStation,
      description: 'radio stream',
      isPlaylist: false,
    };
  }
  // Spotify URL
  if (urlOrStation.startsWith('https://open.spotify.com/')) {
    return {
      contentId: urlOrStation,
      description: 'Spotify content',
      isPlaylist: urlOrStation.includes('/playlist/'),
    };
  }

  throw new Error(
    'URL must be either:\n' +
      '  - A playlist name from config (run: hass sonos list)\n' +
      '  - A radio station name (run: hass sonos stations)\n' +
      '  - A Spotify URL (https://open.spotify.com/...)\n' +
      '  - A radio stream URL (x-rincon-mp3radio://...)',
  );
}

export async function play(
  config: HomeAssistantConfig,
  speaker: string,
  urlOrStation: string,
  sonosConfig: SonosConfig,
): Promise<void> {
  const entityId = await speakerEntity(config, speaker);
  const media = resolveMedia(urlOrStation, sonosConfig.playlists, sonosConfig.radio);

  await callService(config, 'media_player/play_media', {
    entity_id: entityId,
    media_content_type: 'music',
    media_content_id: media.contentId,
  });

  console.log(chalk.green(`Playing ${media.description} on ${speaker}`));

  if (media.isPlaylist) {
    await callService(config, 'media_player/volume_set', {
      entity_id: entityId,
      volume_level: 0.1,
    });
    console.log(chalk.cyan('Set volume to 10%'));

    await callService(config, 'media_player/shuffle_set', {
      entity_id: entityId,
      shuffle: true,
    });
    console.log(chalk.cyan('Enabled shuffle'));

    await new Promise((resolve) => setTimeout(resolve, 1000));
    await callService(config, 'media_player/media_next_track', {
      entity_id: entityId,
    });
    console.log(chalk.cyan('Skipped to random track'));
  }
}

export async function pause(config: HomeAssistantConfig, speaker: string): Promise<void> {
  const entityId = await speakerEntity(config, speaker);
  await callService(config, 'media_player/media_pause', { entity_id: entityId });
  console.log(chalk.yellow(`Paused ${speaker}`));
}

export async function resume(config: HomeAssistantConfig, speaker: string): Promise<void> {
  const entityId = await speakerEntity(config, speaker);
  await callService(config, 'media_player/media_play', { entity_id: entityId });
  console.log(chalk.green(`Resumed ${speaker}`));
}

export async function stop(config: HomeAssistantConfig, speaker: string): Promise<void> {
  const entityId = await speakerEntity(config, speaker);
  await callService(config, 'media_player/media_stop', { entity_id: entityId });
  console.log(chalk.red(`Stopped ${speaker}`));
}

export async function next(config: HomeAssistantConfig, speaker: string): Promise<void> {
  const entityId = await speakerEntity(config, speaker);
  await callService(config, 'media_player/media_next_track', { entity_id: entityId });
  console.log(chalk.blue(`Next track on ${speaker}`));
}

export async function previous(config: HomeAssistantConfig, speaker: string): Promise<void> {
  const entityId = await speakerEntity(config, speaker);
  await callService(config, 'media_player/media_previous_track', { entity_id: entityId });
  console.log(chalk.blue(`Previous track on ${speaker}`));
}

export async function setVolume(
  config: HomeAssistantConfig,
  speaker: string,
  volume: number,
): Promise<void> {
  if (volume < 0 || volume > 100) {
    throw new Error('Volume must be between 0 and 100');
  }

  const entityId = await speakerEntity(config, speaker);
  await callService(config, 'media_player/volume_set', {
    entity_id: entityId,
    volume_level: volume / 100,
  });
  console.log(chalk.cyan(`Set ${speaker} volume to ${volume}%`));
}

export async function setShuffle(
  config: HomeAssistantConfig,
  speaker: string,
  enabled: boolean,
): Promise<void> {
  const entityId = await speakerEntity(config, speaker);
  await callService(config, 'media_player/shuffle_set', {
    entity_id: entityId,
    shuffle: enabled,
  });
  console.log(chalk.cyan(`Set shuffle ${enabled ? 'on' : 'off'} for ${speaker}`));
}

export async function switchToTV(config: HomeAssistantConfig, speaker: string): Promise<void> {
  const entityId = await speakerEntity(config, speaker);

  const state = (await getState(config, entityId)) as {
    attributes: { source_list?: string[] };
  };

  if (!state.attributes.source_list?.includes('TV')) {
    throw new Error(`${speaker} does not have a TV source (not a Beam/Arc?)`);
  }

  await callService(config, 'media_player/select_source', {
    entity_id: entityId,
    source: 'TV',
  });
  console.log(chalk.green(`Switched ${speaker} to TV input`));
}

export async function joinSpeaker(
  config: HomeAssistantConfig,
  speaker: string,
  master: string,
): Promise<void> {
  const speakerEntityId = await speakerEntity(config, speaker);
  const masterEntityId = await speakerEntity(config, master);

  const masterState = (await getState(config, masterEntityId)) as {
    attributes: { volume_level?: number };
  };

  const masterVolume = masterState.attributes.volume_level ?? 0.5;

  await callService(config, 'media_player/join', {
    entity_id: masterEntityId,
    group_members: [speakerEntityId],
  });

  await callService(config, 'media_player/volume_set', {
    entity_id: speakerEntityId,
    volume_level: masterVolume,
  });

  const volumePercent = Math.round(masterVolume * 100);
  console.log(chalk.green(`${speaker} now mirroring ${master} at ${volumePercent}% volume`));
}

export async function unjoin(config: HomeAssistantConfig, speaker: string): Promise<void> {
  const entityId = await speakerEntity(config, speaker);
  await callService(config, 'media_player/unjoin', { entity_id: entityId });
  console.log(chalk.yellow(`${speaker} unjoined from group`));
}

export async function status(config: HomeAssistantConfig, speaker: string): Promise<void> {
  const entityId = await speakerEntity(config, speaker);

  const state = (await getState(config, entityId)) as {
    state: string;
    attributes: {
      volume_level?: number;
      is_volume_muted?: boolean;
      media_title?: string;
      media_artist?: string;
      media_album_name?: string;
      shuffle?: boolean;
    };
  };

  console.log(chalk.bold(`\nStatus for ${speaker}:`));
  console.log(`  State: ${state.state}`);
  console.log(`  Volume: ${((state.attributes.volume_level ?? 0) * 100).toFixed(0)}%`);
  console.log(`  Muted: ${state.attributes.is_volume_muted ?? false}`);
  console.log(`  Shuffle: ${state.attributes.shuffle ?? false}`);

  if (state.attributes.media_title) {
    console.log('  Now playing:');
    console.log(`    ${state.attributes.media_artist} - ${state.attributes.media_title}`);
    console.log(`    Album: ${state.attributes.media_album_name ?? 'Unknown'}`);
  }
}

export function listRadioStations(radioStations: SpeakerMap): void {
  console.log(chalk.bold('\nAvailable radio stations:\n'));
  Object.keys(radioStations).forEach((name) => {
    console.log(`  ${chalk.cyan(name)}`);
  });
  console.log(chalk.dim('\nUsage: hass sonos play <speaker> <station-name>'));
}

export function listPlaylists(playlists: SpeakerMap): void {
  console.log(chalk.bold('\nConfigured Spotify playlists:\n'));
  if (Object.keys(playlists).length === 0) {
    console.log(chalk.yellow('  No playlists configured yet.'));
    console.log(chalk.dim(`\nAdd playlists under sonos.playlists in ${settingsPath()}`));
  } else {
    Object.keys(playlists).forEach((name) => {
      console.log(`  ${chalk.green(name)}`);
    });
    console.log(chalk.dim('\nUsage: hass sonos play <speaker> <playlist-name>'));
  }
}

export function listAll(sonosConfig: SonosConfig): void {
  listPlaylists(sonosConfig.playlists);
  console.log('');
  listRadioStations(sonosConfig.radio);
}
