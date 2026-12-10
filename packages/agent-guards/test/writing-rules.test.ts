import { describe, expect, it } from 'vitest';
import { findViolations, SKIP_SELF } from '../src/opencode/writing-rules/rules.ts';

const shouldFlag: [string, boolean][] = [
  ['every id resolves to a distinct, uuid-shaped page uuid', true],
  ["It's worth noting the function is recursive.", true],
  ['The genuine issue is the cache.', true],
  ['This is essentially a lookup table.', true],
  ["Let's unpack the auth flow.", true],
  ['That gets at the crux of it.', true],
  ['The load-bearing assumption is that users are logged in.', true],
  ["This isn't a styling bug, it's a state bug.", true],
  ["It's not a styling bug, it's a state bug.", true],
  ['This config would kill the duplication.', true],
  ['That per-app two-repo dance is what the catalog removes.', true],
  ['At its core the system is a queue.', true],
  ['Notably, the cache is cold.', true],
  ['The key insight is that env wins.', true],
  ['This underscores the need for a gate.', true],
  ['We should surface the error to the user.', true],
  ['Ship it \u{1F680} now', true],
  ['The seam between the two services is where auth breaks.', true],
  ["It doesn't change the shape of the conclusion.", true],
  ['There was a real problem behind it though.', true],
  ['The real problem is the cache.', true],
  ['the underlying enqueue-vs-terminal-state race', true],
];

const shouldPass: [string, boolean][] = [
  ['The R\u00B2 gallery app clones on signup.', true],
  ['A pentagon is a five-sided shape.', true],
  ['Set R2_GALLERY_SOURCE_ORG_ID to 56673.', false],
  ['const uuids = GALLERY_APP_IDS.map(envVarForId)', false],
  ['read-only file, third-party library, left-hand side', true],
  ['Env is read per call, not at module load.', false],
  ['Prod helm values come from cloud-release branches, not master.', true],
  ['kill the process listening on port 3000', false],
  ['const [a, b] = unpack the tuple', false],
  ['surface area of the change', true],
  ['The value matches the uuid format.', true],
  ['Compare real user monitoring against synthetic checks.', true],
  ['The column stores a real number, not an integer.', true],
  ['Updates arrive in real time.', true],
  ["const CLOUD_RELEASE = 'cloud-release-4.35.0'", false],
  ['Header: x-goog-content-length-range', false],
  ['The pipeline is acme-development-dot-tests.', true],
  ["If the env isn't set, it's the default that applies.", true],
  ["When the flag isn't registered, it's off in prod.", true],
];

describe('findViolations', () => {
  it.each(shouldFlag)('flags: %s', (text, prose) => {
    expect(findViolations(text, prose)).not.toHaveLength(0);
  });

  it.each(shouldPass)('allows: %s', (text, prose) => {
    expect(findViolations(text, prose)).toEqual([]);
  });
});

describe('SKIP_SELF', () => {
  it.each([
    'src/opencode/writing-rules/index.ts',
    'src/opencode/writing-rules/rules.ts',
    'test/writing-rules.test.ts',
    'docs/writing-rules.md',
    'CLAUDE.md',
    'AGENTS.md',
  ])('skips %s', (path) => {
    expect(SKIP_SELF.test(path)).toBe(true);
  });

  it.each(['src/opencode/deny-dangerous/rules.ts', 'docs/rules.md'])('checks %s', (path) => {
    expect(SKIP_SELF.test(path)).toBe(false);
  });
});
