import { describe, expect, it } from 'vitest';
import { HELPER_SCRIPT, PowerHelper } from './power.ts';

// The helper script runs here without sudo, with a stand-in for uhubctl as $0.
const helperWith = (uhubctl: string): PowerHelper =>
  new PowerHelper(['/bin/sh', '-c', HELPER_SCRIPT, uhubctl]);

describe('PowerHelper', () => {
  it('runs several requests through one process', async () => {
    const helper = helperWith('/usr/bin/true');
    await helper.run('0-1.2', '3', 'off');
    await helper.run('0-2.2', '3', 'on');
    helper.close();
  });

  it('rejects when uhubctl fails', async () => {
    const helper = helperWith('/usr/bin/false');
    await expect(helper.run('0-1', '1', 'on')).rejects.toThrow('status 1');
    helper.close();
  });

  it('rejects arguments that are not a hub location or port', async () => {
    const helper = helperWith('/usr/bin/true');
    await expect(helper.run('0-1; rm -rf /', '1', 'on')).rejects.toThrow('invalid');
    helper.close();
  });

  it('rejects when the helper has exited', async () => {
    const helper = new PowerHelper(['/bin/sh', '-c', 'exit 1']);
    await expect(helper.run('0-1', '1', 'on')).rejects.toThrow('exited');
  });
});
