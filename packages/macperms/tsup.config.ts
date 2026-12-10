import { defineConfig } from 'tsup';
import { cliConfig } from '../../tsup.shared.ts';

export default defineConfig([
  cliConfig({ macperms: 'index.ts' }),
  // The module a config file imports defineConfig and the types from.
  { entry: { config: 'src/config.ts' }, format: 'esm', platform: 'node', dts: true, clean: false },
]);
