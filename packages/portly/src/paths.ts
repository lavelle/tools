import { homedir } from 'node:os';
import { join } from 'node:path';

export interface PortlyPaths {
  stateDir: string;
  /** process-compose's REST API. */
  socket: string;
  /** The process-compose config generated from the portly config. */
  composeFile: string;
  logDir: string;
}

/** The launchd label and systemd unit name of the daemon. */
export const DAEMON_LABEL = 'io.github.lavelle.portly';
export const SYSTEMD_UNIT = 'portly.service';

export function portlyPaths(
  home = homedir(),
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): PortlyPaths {
  const stateDir = join(env.XDG_STATE_HOME ?? join(home, '.local/state'), 'portly');
  return {
    stateDir,
    socket: join(stateDir, 'pc.sock'),
    composeFile: join(stateDir, 'process-compose.yaml'),
    logDir: platform === 'darwin' ? join(home, 'Library/Logs/portly') : join(stateDir, 'logs'),
  };
}

export function serviceLog(paths: PortlyPaths, name: string): string {
  return join(paths.logDir, `${name}.log`);
}

/** How to start the daemon by hand, for error messages. */
export function startHint(platform: NodeJS.Platform = process.platform): string {
  if (platform === 'darwin') {
    return `Start it with: launchctl kickstart gui/$(id -u)/${DAEMON_LABEL} (or run portly install)`;
  }
  return `Start it with: systemctl --user start ${SYSTEMD_UNIT} (or run portly install)`;
}
