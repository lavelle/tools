import chalk from 'chalk';
import { type HomeAssistantConfig, callService, resolveKnownEntity } from './ha-client.ts';
import { resolveEntity, settings } from './settings.ts';

// Short names come from aliases.lights in the settings file, so a room can
// map to its Hue room group even when the group's entity ID does not follow
// the room name (light.living_room_2). Any other name is taken as an entity
// ID, or as light.<name>.

const lightAliases = (): Record<string, string> => settings().aliases?.lights ?? {};
const lightGroups = (): Record<string, string[]> => settings().aliases?.lightGroups ?? {};

export function getLightEntityId(name: string): string {
  return resolveEntity('light', name, lightAliases());
}

/**
 * The light names a target means: `all` is every aliased light, a name from
 * aliases.lightGroups is its members, and anything else is itself.
 */
export function getLightNamesForTarget(target: string): string[] {
  if (target === 'all') {
    const names = Object.keys(lightAliases());
    if (names.length === 0) {
      throw new Error("'all' needs aliases.lights in the settings file, to know which lights.");
    }
    return names;
  }
  return lightGroups()[target] ?? [target];
}

async function controlSingleLight(
  config: HomeAssistantConfig,
  name: string,
  action: 'on' | 'off',
): Promise<void> {
  const entityId = await resolveKnownEntity(config, 'light', 'light', name, lightAliases());
  const service = action === 'on' ? 'light/turn_on' : 'light/turn_off';
  await callService(config, service, { entity_id: entityId });
  console.log(chalk.green(`Turned ${action} ${name} (${entityId})`));
}

export async function controlLights(
  config: HomeAssistantConfig,
  target: string,
  action: 'on' | 'off',
): Promise<void> {
  const names = getLightNamesForTarget(target);
  for (const name of names) {
    await controlSingleLight(config, name, action);
  }
}
