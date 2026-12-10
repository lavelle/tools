import { describe, it, expect } from 'vitest';
import { isExternalPhysicalDisk, parseMountedVolumes } from './disks.ts';

describe('isExternalPhysicalDisk', () => {
  it('accepts an external physical disk', () => {
    expect(isExternalPhysicalDisk({ internal: false, virtualOrPhysical: 'Physical' })).toBe(true);
  });

  it('rejects an internal disk', () => {
    expect(isExternalPhysicalDisk({ internal: true, virtualOrPhysical: 'Physical' })).toBe(false);
  });

  it('rejects a virtual (e.g. APFS container) disk', () => {
    expect(isExternalPhysicalDisk({ internal: false, virtualOrPhysical: 'Virtual' })).toBe(false);
  });
});

describe('parseMountedVolumes', () => {
  const MOCK_MOUNT_OUTPUT = `
/dev/disk1s1 on / (apfs, local, journaled)
/dev/disk5s1 on /Volumes/MyPassport (exfat, local, nodev, nosuid, read-only, noowners)
/dev/disk6s2 on /Volumes/Backup (hfs, local, journaled, noowners)
map auto_home on /home (autofs, nosuid, automounted, nobrowse)
`;

  it('finds mounted volumes belonging to the given whole disks', () => {
    const result = parseMountedVolumes(MOCK_MOUNT_OUTPUT, ['disk5', 'disk6']);
    expect(result).toEqual([
      '/dev/disk5s1 on /Volumes/MyPassport',
      '/dev/disk6s2 on /Volumes/Backup',
    ]);
  });

  it('excludes disks not in the given list', () => {
    const result = parseMountedVolumes(MOCK_MOUNT_OUTPUT, ['disk6']);
    expect(result).toEqual(['/dev/disk6s2 on /Volumes/Backup']);
  });

  it('returns empty array when given no disks', () => {
    expect(parseMountedVolumes(MOCK_MOUNT_OUTPUT, [])).toEqual([]);
  });

  it('returns empty array when no lines match', () => {
    expect(parseMountedVolumes(MOCK_MOUNT_OUTPUT, ['disk99'])).toEqual([]);
  });
});
