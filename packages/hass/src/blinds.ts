import chalk from 'chalk';
import { type HomeAssistantConfig, callService, resolveKnownEntity } from './ha-client.ts';
import { resolveEntity, settings } from './settings.ts';

const blindAliases = (): Record<string, string> => settings().aliases?.blinds ?? {};

export function getBlindEntityId(name: string): string {
  return resolveEntity('cover', name, blindAliases());
}

/** `all` is every aliased blind; anything else is itself. */
export function getBlindNamesForTarget(target: string): string[] {
  if (target !== 'all') return [target];
  const names = Object.keys(blindAliases());
  if (names.length === 0) {
    throw new Error("'all' needs aliases.blinds in the settings file, to know which blinds.");
  }
  return names;
}

/**
 * Some tilt blinds (SwitchBot's among them) ignore open_cover_tilt and
 * close_cover_tilt, so open and close are explicit tilt positions. Set
 * blinds.tiltOpen and blinds.tiltClosed to match yours.
 */
export const tiltOpen = (): number => settings().blinds?.tiltOpen ?? 50;
export const tiltClosed = (): number => settings().blinds?.tiltClosed ?? 100;

export async function setTilt(
  config: HomeAssistantConfig,
  entityId: string,
  action: 'open' | 'close',
): Promise<void> {
  await callService(config, 'cover/set_cover_tilt_position', {
    entity_id: entityId,
    tilt_position: action === 'open' ? tiltOpen() : tiltClosed(),
  });
}

async function controlSingleBlind(
  config: HomeAssistantConfig,
  name: string,
  action: 'open' | 'close',
): Promise<void> {
  const entityId = await resolveKnownEntity(config, 'blind', 'cover', name, blindAliases());
  await setTilt(config, entityId, action);
  console.log(chalk.green(`${action === 'open' ? 'Opened' : 'Closed'} ${name} (${entityId})`));
}

export async function controlBlinds(
  config: HomeAssistantConfig,
  target: string,
  action: 'open' | 'close',
): Promise<void> {
  const names = getBlindNamesForTarget(target);
  for (const name of names) {
    await controlSingleBlind(config, name, action);
  }
}
