import chalk from 'chalk';
import {
  type HAState,
  type HomeAssistantConfig,
  type HttpMethod,
  apiCall,
  callService,
} from './ha-client.ts';
import { withWS } from './ws-client.ts';
import { setTilt } from './blinds.ts';
import { assertNotRestart } from './restart.ts';

export async function listEntities(config: HomeAssistantConfig, domain?: string): Promise<void> {
  const states = (await apiCall(config, 'GET', '/api/states')) as HAState[];

  const filtered = domain ? states.filter((s) => s.entity_id.startsWith(`${domain}.`)) : states;

  filtered.forEach((state) => {
    const friendlyName = state.attributes.friendly_name || 'No name';
    console.log(`${state.entity_id} - ${friendlyName}`);
  });
}

export async function getEntity(config: HomeAssistantConfig, entityId: string): Promise<void> {
  const state = await apiCall(config, 'GET', `/api/states/${entityId}`);
  await writeJson(state);
}

export async function callServiceOnEntity(
  config: HomeAssistantConfig,
  service: string,
  entityId: string,
  data?: Record<string, unknown>,
): Promise<void> {
  if (!service.includes('.')) {
    throw new Error('Service must be in format domain.service (e.g., light.turn_on)');
  }
  assertNotRestart({ service });

  const [domain, serviceName] = service.split('.');

  const serviceData: Record<string, unknown> = { entity_id: entityId };
  if (data) {
    Object.assign(serviceData, data);
  }

  const result = await callService(config, `${domain}/${serviceName}`, serviceData);
  console.log(chalk.green('Service called successfully'));
  console.log(JSON.stringify(result));
}

export async function callServiceGlobal(
  config: HomeAssistantConfig,
  service: string,
  data?: Record<string, unknown>,
): Promise<void> {
  if (!service.includes('.')) {
    throw new Error('Service must be in format domain.service (e.g., light.turn_off)');
  }
  assertNotRestart({ service });

  const [domain, serviceName] = service.split('.');

  const result = await callService(config, `${domain}/${serviceName}`, data || {});
  console.log(chalk.green('Service called successfully'));
  console.log(JSON.stringify(result));
}

export async function triggerAutomation(
  config: HomeAssistantConfig,
  entityId: string,
): Promise<void> {
  await callService(config, 'automation/trigger', { entity_id: entityId });
  console.log(chalk.green(`Triggered ${entityId}`));
}

export async function activateScene(config: HomeAssistantConfig, entityId: string): Promise<void> {
  await callService(config, 'scene/turn_on', { entity_id: entityId });
  console.log(chalk.green(`Activated ${entityId}`));
}

export async function reloadDomain(config: HomeAssistantConfig, domain: string): Promise<void> {
  await callService(config, `${domain}/reload`, {});
  console.log(chalk.green(`Reloaded ${domain}`));
}

export async function rawApiCall(
  config: HomeAssistantConfig,
  method: HttpMethod,
  endpoint: string,
  data?: string,
): Promise<void> {
  assertNotRestart({ endpoint });
  const parsedData = data ? JSON.parse(data) : undefined;
  const result = await apiCall(config, method, endpoint, parsedData);
  if (typeof result === 'string') {
    await writeOut(`${result}\n`);
    return;
  }
  await writeJson(result);
}

/** Raw WebSocket command, for registry and other APIs REST does not expose. */
export async function rawWsCall(
  config: HomeAssistantConfig,
  type: string,
  data?: string,
): Promise<void> {
  const params = data ? (JSON.parse(data) as Record<string, unknown>) : {};
  assertNotRestart({ wsType: type, wsParams: params });
  const result = await withWS(config, (ws) => ws.send(type, params));
  await writeJson(result);
}

/**
 * Print JSON and wait for stdout to drain. console.log writes to a pipe
 * asynchronously, so a large payload (e.g. /api/states into jq) was cut off
 * at ~80 KB when the process exited before the write finished.
 */
export function writeJson(value: unknown): Promise<void> {
  return writeOut(`${JSON.stringify(value)}\n`);
}

function writeOut(text: string): Promise<void> {
  return new Promise((resolve, reject) => {
    process.stdout.write(text, (err) => (err ? reject(err) : resolve()));
  });
}

/** CoverEntityFeature.SET_TILT_POSITION */
const SUPPORTS_SET_TILT_POSITION = 128;

/** Pure: whether a cover is driven by tilt (SwitchBot blinds, 240) rather
 *  than by position (Bloc blackouts and SwitchBot curtains, 15). */
export function usesTilt(supportedFeatures: unknown): boolean {
  return (
    typeof supportedFeatures === 'number' && (supportedFeatures & SUPPORTS_SET_TILT_POSITION) !== 0
  );
}

/**
 * Open or close any cover the way it responds to. Tilt blinds ignore
 * open_cover_tilt/close_cover_tilt, so they get an explicit tilt position;
 * position covers have no tilt, so they get open_cover/close_cover.
 */
async function moveCover(
  config: HomeAssistantConfig,
  entityId: string,
  action: 'open' | 'close',
): Promise<void> {
  const state = (await apiCall(config, 'GET', `/api/states/${entityId}`)) as HAState;
  if (usesTilt(state.attributes['supported_features'])) {
    await setTilt(config, entityId, action);
  } else {
    await callService(config, `cover/${action}_cover`, { entity_id: entityId });
  }
}

export async function openCover(config: HomeAssistantConfig, entityId: string): Promise<void> {
  await moveCover(config, entityId, 'open');
  console.log(chalk.green(`Opened ${entityId}`));
}

export async function closeCover(config: HomeAssistantConfig, entityId: string): Promise<void> {
  await moveCover(config, entityId, 'close');
  console.log(chalk.green(`Closed ${entityId}`));
}
