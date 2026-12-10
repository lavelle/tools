import { lookup } from 'dns/promises';
import type { HomeAssistantConfig } from './ha-client.ts';
import { LAN_TIMEOUT_MS, LanTimeoutError, untilAborted } from './network.ts';

interface WSMessage {
  type: string;
  [key: string]: unknown;
}

interface WSResultMessage {
  id: number;
  type: 'result';
  success: boolean;
  result?: unknown;
  error?: { code: string; message: string };
}

export class HAWebSocketClient {
  private ws: WebSocket;
  private nextId = 1;
  private pending = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: Error) => void }
  >();

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.onmessage = (event: MessageEvent): void => this.handleMessage(event);
  }

  static async connect(config: HomeAssistantConfig): Promise<HAWebSocketClient> {
    const signal = AbortSignal.timeout(LAN_TIMEOUT_MS);
    try {
      return await HAWebSocketClient.open(config, signal);
    } catch (err) {
      if (signal.aborted) throw new LanTimeoutError(`connecting to ${config.server}`);
      throw err;
    }
  }

  private static async open(
    config: HomeAssistantConfig,
    signal: AbortSignal,
  ): Promise<HAWebSocketClient> {
    let baseUrl = config.server;
    const httpUrl = new URL(baseUrl);
    if (httpUrl.hostname.endsWith('.local')) {
      const { address } = await untilAborted(lookup(httpUrl.hostname, { family: 4 }), signal);
      httpUrl.hostname = address;
      baseUrl = httpUrl.toString().replace(/\/$/, '');
    }

    const wsUrl = baseUrl.replace(/^http/, 'ws') + '/api/websocket';

    const socket = new WebSocket(wsUrl);
    const onAbort = (): void => socket.close();
    signal.addEventListener('abort', onAbort, { once: true });

    const ws = await untilAborted(
      new Promise<WebSocket>((resolve, reject) => {
        socket.onmessage = (event: MessageEvent): void => {
          const msg = JSON.parse(event.data as string) as WSMessage;
          if (msg.type === 'auth_required') {
            socket.send(JSON.stringify({ type: 'auth', access_token: config.token }));
          } else if (msg.type === 'auth_ok') {
            resolve(socket);
          } else if (msg.type === 'auth_invalid') {
            reject(new Error('WebSocket auth failed: invalid token'));
          }
        };

        socket.onerror = (): void => reject(new Error(`WebSocket connection failed: ${wsUrl}`));
      }),
      signal,
    ).finally(() => signal.removeEventListener('abort', onAbort));

    return new HAWebSocketClient(ws);
  }

  private handleMessage(event: MessageEvent): void {
    const msg = JSON.parse(event.data as string) as WSResultMessage;
    if (msg.type !== 'result') return;

    const handler = this.pending.get(msg.id);
    if (!handler) return;

    this.pending.delete(msg.id);
    if (msg.success) {
      handler.resolve(msg.result);
    } else {
      handler.reject(new Error(msg.error?.message ?? 'Unknown WebSocket error'));
    }
  }

  async send<T = unknown>(type: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: (v) => resolve(v as T),
        reject,
      });
      this.ws.send(JSON.stringify({ id, type, ...params }));
    });
  }

  close(): void {
    this.ws.close();
  }
}

export async function withWS<T>(
  config: HomeAssistantConfig,
  fn: (client: HAWebSocketClient) => Promise<T>,
): Promise<T> {
  const client = await HAWebSocketClient.connect(config);
  try {
    return await fn(client);
  } finally {
    client.close();
  }
}
