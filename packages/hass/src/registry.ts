import type { HomeAssistantConfig } from './ha-client.ts';
import { HAWebSocketClient, withWS } from './ws-client.ts';

export interface Area {
  area_id: string;
  name: string;
  floor_id: string | null;
  icon: string | null;
  aliases: string[];
  labels: string[];
}

export interface Floor {
  floor_id: string;
  name: string;
  level: number;
  icon: string | null;
  aliases: string[];
}

export interface Device {
  id: string;
  name: string | null;
  name_by_user: string | null;
  manufacturer: string | null;
  model: string | null;
  area_id: string | null;
}

export interface EntityEntry {
  entity_id: string;
  name: string | null;
  area_id: string | null;
  platform: string;
  device_id: string | null;
  disabled_by: string | null;
}

// --- Area registry ---

export async function listAreas(config: HomeAssistantConfig): Promise<Area[]> {
  return withWS(config, (ws) => ws.send('config/area_registry/list'));
}

export async function createArea(
  config: HomeAssistantConfig,
  params: { name: string; floor_id?: string | null; icon?: string | null },
): Promise<Area> {
  return withWS(config, (ws) => ws.send('config/area_registry/create', params));
}

export async function updateArea(
  config: HomeAssistantConfig,
  areaId: string,
  params: { name?: string; floor_id?: string | null; icon?: string | null },
): Promise<Area> {
  return withWS(config, (ws) =>
    ws.send('config/area_registry/update', { area_id: areaId, ...params }),
  );
}

export async function deleteArea(config: HomeAssistantConfig, areaId: string): Promise<void> {
  return withWS(config, (ws) => ws.send('config/area_registry/delete', { area_id: areaId }));
}

// --- Floor registry ---

export async function listFloors(config: HomeAssistantConfig): Promise<Floor[]> {
  return withWS(config, (ws) => ws.send('config/floor_registry/list'));
}

export async function createFloor(
  config: HomeAssistantConfig,
  params: { name: string; level: number; icon?: string | null },
): Promise<Floor> {
  return withWS(config, (ws) => ws.send('config/floor_registry/create', params));
}

export async function updateFloor(
  config: HomeAssistantConfig,
  floorId: string,
  params: { name?: string; level?: number; icon?: string | null },
): Promise<Floor> {
  return withWS(config, (ws) =>
    ws.send('config/floor_registry/update', { floor_id: floorId, ...params }),
  );
}

export async function deleteFloor(config: HomeAssistantConfig, floorId: string): Promise<void> {
  return withWS(config, (ws) => ws.send('config/floor_registry/delete', { floor_id: floorId }));
}

// --- Device registry ---

export async function listDevices(config: HomeAssistantConfig): Promise<Device[]> {
  return withWS(config, (ws) => ws.send('config/device_registry/list'));
}

export async function updateDevice(
  config: HomeAssistantConfig,
  deviceId: string,
  params: { area_id?: string | null; name_by_user?: string | null },
): Promise<Device> {
  return withWS(config, (ws) =>
    ws.send('config/device_registry/update', { device_id: deviceId, ...params }),
  );
}

// --- Entity registry ---

export async function listEntitiesRegistry(config: HomeAssistantConfig): Promise<EntityEntry[]> {
  return withWS(config, (ws) => ws.send('config/entity_registry/list'));
}

export async function updateEntityRegistry(
  config: HomeAssistantConfig,
  entityId: string,
  params: { area_id?: string | null; name?: string | null },
): Promise<EntityEntry> {
  return withWS(config, (ws) =>
    ws.send('config/entity_registry/update', { entity_id: entityId, ...params }),
  );
}

// --- Batch helper for the areas generator ---

export async function runBatch<T>(
  config: HomeAssistantConfig,
  fn: (ws: HAWebSocketClient) => Promise<T>,
): Promise<T> {
  return withWS(config, fn);
}
