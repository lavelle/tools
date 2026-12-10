import { lookup } from 'dns/promises';
import {
  LAN_TIMEOUT_MS,
  LanTimeoutError,
  assertNotOnTailscale,
  requestTimeoutMs,
  untilAborted,
} from './network.ts';
import { connection, resolveEntity, settings } from './settings.ts';

export interface HomeAssistantConfig {
  server: string;
  token: string;
}

/** An HTTP error from the HA API, with its status, so callers can tell a 404 apart. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    statusText: string,
    body: string,
  ) {
    super(`API call failed: ${status} ${statusText}\n${body}`);
  }
}

export interface HAState {
  entity_id: string;
  state: string;
  attributes: Record<string, unknown>;
  last_changed: string;
  last_updated: string;
}

export function getHAConfig(): HomeAssistantConfig {
  if (settings().failOnTailscale) assertNotOnTailscale();
  return connection();
}

export type HttpMethod = 'GET' | 'POST' | 'DELETE';
export const HTTP_METHODS: readonly HttpMethod[] = ['GET', 'POST', 'DELETE'];

export async function apiCall(
  config: HomeAssistantConfig,
  method: HttpMethod,
  endpoint: string,
  data?: Record<string, unknown>,
): Promise<unknown> {
  // The lookup gets the short LAN deadline, so being off the home network
  // still fails fast. One deadline then covers the request and any retries.
  const timeoutMs = requestTimeoutMs(method, endpoint);

  // Resolve .local hostnames to IPv4 to avoid Node/undici failing on
  // unreachable IPv6 link-local addresses from mDNS resolution.
  let baseUrl = config.server;
  const urlObj = new URL(baseUrl);
  if (urlObj.hostname.endsWith('.local')) {
    const lookupSignal = AbortSignal.timeout(LAN_TIMEOUT_MS);
    try {
      const { address } = await untilAborted(lookup(urlObj.hostname, { family: 4 }), lookupSignal);
      urlObj.hostname = address;
    } catch (err) {
      if (lookupSignal.aborted) throw new LanTimeoutError(`resolving ${urlObj.hostname}`);
      throw err;
    }
    baseUrl = urlObj.toString().replace(/\/$/, '');
  }
  const url = `${baseUrl}${endpoint}`;
  const signal = AbortSignal.timeout(timeoutMs);

  const options: RequestInit = {
    signal,
    method,
    headers: {
      Authorization: `Bearer ${config.token}`,
      'Content-Type': 'application/json',
    },
  };

  if (data) {
    options.body = JSON.stringify(data);
  }

  const maxRetries = 2;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    let response: Response;
    try {
      response = await fetch(url, options);
    } catch (err) {
      if (signal.aborted) throw new LanTimeoutError(`${method} ${url}`, timeoutMs);
      // A POST that failed mid-flight may already have run on HA, and sending
      // a config flow step twice can create or abort the entry, so only GETs retry.
      if (attempt < maxRetries && method === 'GET') continue;
      throw new Error(`Network error: ${err instanceof Error ? err.message : err}`);
    }

    if (response.ok) {
      // Some endpoints (e.g. POST /api/template) answer in plain text.
      const type = response.headers?.get('content-type') ?? 'application/json';
      return type.includes('json') ? response.json() : response.text();
    }

    // 504 Gateway Timeout on POST typically means HA accepted the action
    // but couldn't confirm completion in time (e.g. waking a sleeping device).
    if (response.status === 504 && method === 'POST') {
      console.error(`Warning: 504 Gateway Timeout on ${endpoint} (action likely still executed)`);
      return null;
    }

    // Retry on other transient server errors
    if (response.status >= 500 && attempt < maxRetries) {
      continue;
    }

    const errorText = await response.text();
    throw new ApiError(response.status, response.statusText, errorText);
  }
  // Every pass of the loop returns, retries or throws, so this is never reached.
  throw new Error(`API call failed: ${method} ${endpoint}`);
}

export async function callService(
  config: HomeAssistantConfig,
  service: string,
  data: Record<string, unknown>,
): Promise<unknown> {
  return apiCall(config, 'POST', `/api/services/${service}`, data);
}

export async function getState(config: HomeAssistantConfig, entityId: string): Promise<unknown> {
  return apiCall(config, 'GET', `/api/states/${entityId}`);
}

/**
 * Resolves a short name as resolveEntity does, but checks a name with no alias
 * against HA first. HA accepts a service call on an entity that does not exist
 * and does nothing, so without this a typo would report success.
 */
export async function resolveKnownEntity(
  config: HomeAssistantConfig,
  kind: string,
  domain: string,
  name: string,
  aliases: Record<string, string>,
): Promise<string> {
  const entityId = resolveEntity(domain, name, aliases);
  if (aliases[name] ?? aliases[name.toLowerCase()]) return entityId;
  try {
    await getState(config, entityId);
  } catch (err) {
    if (!(err instanceof ApiError) || err.status !== 404) throw err;
    const known = Object.keys(aliases);
    const hint = known.length > 0 ? ` Aliases: ${known.join(', ')}.` : '';
    throw new Error(
      `Unknown ${kind} '${name}': it has no alias and ${entityId} does not exist.${hint}`,
    );
  }
  return entityId;
}
