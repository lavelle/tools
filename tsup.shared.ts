import { readFile, writeFile } from 'node:fs/promises';
import type { Options } from 'tsup';

/** Replaces the tsx shebang in a built entry with a node one. */
function fixShebang(files: string[]): () => Promise<void> {
  return async (): Promise<void> => {
    for (const file of files) {
      const content = await readFile(file, 'utf-8');
      await writeFile(file, `#!/usr/bin/env node\n${content.replace(/^#!.*\n/, '')}`);
    }
  };
}

/**
 * Build config shared by every package: one ESM bundle per bin entry, with
 * dependencies left external so npm installs them.
 */
export function cliConfig(bins: Record<string, string>, extra: Options = {}): Options {
  return {
    entry: bins,
    format: 'esm',
    platform: 'node',
    target: 'node20',
    clean: true,
    onSuccess: fixShebang(Object.keys(bins).map((name) => `dist/${name}.js`)),
    ...extra,
  };
}
