import { defineConfig } from 'tsup';
import { cliConfig } from '../../tsup.shared.ts';

export default defineConfig([
  // @lavelle/diag is internal and unpublished, so it is bundled in.
  cliConfig({ usbutil: 'index.ts' }, { noExternal: ['@lavelle/diag'] }),
  // The module a config file imports defineConfig and the types from.
  { entry: { types: 'src/types.ts' }, format: 'esm', platform: 'node', dts: true, clean: false },
]);
