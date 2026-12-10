import { execFile } from 'node:child_process';
import chalk from 'chalk';
import { apiCall, type HomeAssistantConfig } from './ha-client.ts';
import { listConfigEntries, type ConfigEntry } from './inspect.ts';
import { sshTarget } from './settings.ts';
import { withWS } from './ws-client.ts';
// HA's config directory as the SSH add-on mounts it (HA itself calls it /config)
const CONFIG_ENTRIES_PATH = '/homeassistant/.storage/core.config_entries';

const RESTART_SERVICES = new Set(['homeassistant.restart', 'homeassistant.stop']);
const RESTART_ENDPOINTS = [
  /^\/api\/services\/homeassistant\/(restart|stop)\b/,
  /^\/api\/hassio\/(core|host|supervisor)\/(restart|stop|reboot|shutdown|rebuild|update)\b/,
];

const BLOCKED =
  'Restarting or stopping HA directly is blocked. Use `hass restart`, which checks that every integration is saved to disk, takes a backup, and verifies nothing went missing afterwards.';

/**
 * Why a raw call must not go through, or undefined if it may. Covers services
 * (`hass service homeassistant.restart`), REST endpoints and WebSocket commands.
 */
export function restartBlockReason(call: {
  service?: string;
  endpoint?: string;
  wsType?: string;
  wsParams?: Record<string, unknown>;
  supervisorArgs?: string[];
}): string | undefined {
  if (call.service && RESTART_SERVICES.has(call.service)) return BLOCKED;
  if (call.endpoint && RESTART_ENDPOINTS.some((re) => re.test(call.endpoint!.split('?')[0])))
    return BLOCKED;
  if (call.wsType === 'call_service' && call.wsParams) {
    const service = `${String(call.wsParams.domain)}.${String(call.wsParams.service)}`;
    if (RESTART_SERVICES.has(service)) return BLOCKED;
  }
  if (call.wsType === 'supervisor/api' && typeof call.wsParams?.endpoint === 'string') {
    const endpoint = `/api/hassio${call.wsParams.endpoint}`;
    if (RESTART_ENDPOINTS.some((re) => re.test(endpoint))) return BLOCKED;
  }
  if (call.supervisorArgs) {
    const [group, action] = call.supervisorArgs;
    if (
      ['core', 'host', 'supervisor', 'os'].includes(group ?? '') &&
      ['restart', 'stop', 'reboot', 'shutdown', 'rebuild', 'update'].includes(action ?? '')
    )
      return BLOCKED;
  }
  return undefined;
}

export function assertNotRestart(call: Parameters<typeof restartBlockReason>[0]): void {
  const reason = restartBlockReason(call);
  if (reason) throw new Error(reason);
}

function ssh(command: string): Promise<string> {
  const { host, port } = sshTarget();
  return new Promise((resolve, reject) => {
    execFile(
      'ssh',
      ['-o', 'ConnectTimeout=10', '-p', String(port), host, command],
      { maxBuffer: 20 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) reject(new Error(`ssh ${host} failed: ${stderr || err.message}`));
        else resolve(stdout);
      },
    );
  });
}

/** Entry ids in core.config_entries on disk, which is what HA loads at startup. */
export async function savedConfigEntryIds(): Promise<Set<string>> {
  const raw = await ssh(`cat ${CONFIG_ENTRIES_PATH}`);
  const parsed = JSON.parse(raw) as { data: { entries: { entry_id: string }[] } };
  return new Set(parsed.data.entries.map((e) => e.entry_id));
}

/** Entries HA has in memory that are missing from disk and so would vanish on restart. */
export function unsavedEntries(running: ConfigEntry[], saved: Set<string>): ConfigEntry[] {
  return running.filter((e) => !saved.has(e.entry_id));
}

export async function findUnsavedEntries(config: HomeAssistantConfig): Promise<ConfigEntry[]> {
  const [running, saved] = await Promise.all([listConfigEntries(config), savedConfigEntryIds()]);
  return unsavedEntries(running, saved);
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Make HA write core.config_entries now. Any change to an entry schedules a
 * save of the whole file, so this flips pref_disable_new_entities on the entry
 * and back. That setting does not reload the entry.
 */
export async function saveConfigEntry(config: HomeAssistantConfig, entryId: string): Promise<void> {
  const entry = (await listConfigEntries(config)).find((e) => e.entry_id === entryId);
  if (!entry) throw new Error(`No config entry ${entryId}. See: hass integration list`);
  const current = Boolean(
    (entry as { pref_disable_new_entities?: boolean }).pref_disable_new_entities,
  );
  await withWS(config, async (ws) => {
    await ws.send('config_entries/update', {
      entry_id: entryId,
      pref_disable_new_entities: !current,
    });
    await ws.send('config_entries/update', {
      entry_id: entryId,
      pref_disable_new_entities: current,
    });
  });
  for (let i = 0; i < 6; i++) {
    await sleep(2000);
    if ((await savedConfigEntryIds()).has(entryId)) {
      console.log(chalk.green(`Saved ${entry.domain}: ${entry.title} (${entryId}) to disk`));
      return;
    }
  }
  throw new Error(`${entry.domain}: ${entry.title} (${entryId}) is still not on disk after 12s`);
}

interface BackupInfo {
  backups: { backup_id: string; name: string; date: string }[];
}

/** Take a full local backup and wait until it is listed. */
export async function takeBackup(config: HomeAssistantConfig, name: string): Promise<void> {
  await withWS(config, async (ws) => {
    const before = new Set(
      (await ws.send<BackupInfo>('backup/info')).backups.map((b) => b.backup_id),
    );
    await ws.send('backup/generate', {
      agent_ids: ['hassio.local'],
      include_homeassistant: true,
      include_database: true,
      include_all_addons: true,
      include_folders: ['share', 'ssl', 'media'],
      name,
    });
    const started = Date.now();
    while (Date.now() - started < 15 * 60 * 1000) {
      await sleep(5000);
      const info = await ws.send<BackupInfo>('backup/info');
      const made = info.backups.find((b) => !before.has(b.backup_id));
      const secs = Math.round((Date.now() - started) / 1000);
      if (made) {
        console.log(chalk.green(`Backup "${made.name}" done after ${secs}s (${made.backup_id})`));
        return;
      }
      console.log(`  backup running, ${secs}s`);
    }
    throw new Error('Backup did not finish within 15 minutes; not restarting');
  });
}

async function coreState(config: HomeAssistantConfig): Promise<string> {
  try {
    const c = (await apiCall(config, 'GET', '/api/config')) as { state?: string };
    return c.state ?? 'unknown';
  } catch (err) {
    return `not answering (${err instanceof Error ? err.message.split('\n')[0] : err})`;
  }
}

/**
 * Restart HA, refusing if anything would be lost. In order: config check,
 * every config entry saved to disk, a backup, the restart, then a check that
 * every integration came back.
 */
export async function safeRestart(
  config: HomeAssistantConfig,
  opts: { backup: boolean },
): Promise<void> {
  const check = (await apiCall(config, 'POST', '/api/config/core/check_config')) as {
    result: string;
    errors: string | null;
  };
  if (check.result !== 'valid')
    throw new Error(`Config check failed, not restarting:\n${check.errors}`);
  console.log(chalk.green('Config check passed'));

  const before = await listConfigEntries(config);
  const unsaved = unsavedEntries(before, await savedConfigEntryIds());
  if (unsaved.length > 0) {
    const lines = unsaved.map((e) => `  ${e.entry_id}  ${e.domain}: ${e.title}`).join('\n');
    throw new Error(
      `Not restarting: these integrations exist only in memory and would be deleted by a restart:\n${lines}\n` +
        `Save each with: hass integration save <entry_id>`,
    );
  }
  console.log(chalk.green(`All ${before.length} config entries are saved to disk`));

  if (opts.backup) {
    const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
    console.log('Taking a backup before restarting...');
    await takeBackup(config, `Before restart ${stamp} (hass restart)`);
  }

  console.log('Restarting...');
  try {
    await apiCall(config, 'POST', '/api/services/homeassistant/restart', {});
  } catch {
    // HA drops the connection as it goes down, so an error here is expected.
  }

  const started = Date.now();
  await sleep(10000);
  let state = '';
  while (Date.now() - started < 10 * 60 * 1000) {
    state = await coreState(config);
    console.log(`  ${Math.round((Date.now() - started) / 1000)}s: ${state}`);
    if (state === 'RUNNING') break;
    await sleep(5000);
  }
  if (state !== 'RUNNING') throw new Error('HA did not reach RUNNING within 10 minutes');

  const after = await listConfigEntries(config);
  const afterIds = new Set(after.map((e) => e.entry_id));
  const lost = before.filter((e) => !afterIds.has(e.entry_id));
  const wasLoaded = new Set(before.filter((e) => e.state === 'loaded').map((e) => e.entry_id));
  const notLoaded = after.filter((e) => wasLoaded.has(e.entry_id) && e.state !== 'loaded');

  for (const e of lost) console.log(chalk.red(`LOST: ${e.domain}: ${e.title} (${e.entry_id})`));
  for (const e of notLoaded)
    console.log(chalk.yellow(`Not loaded yet: ${e.domain}: ${e.title} (${e.state})`));
  if (lost.length > 0) throw new Error(`${lost.length} integration(s) disappeared in the restart`);
  console.log(chalk.green(`HA is running with all ${before.length} integrations`));
}
