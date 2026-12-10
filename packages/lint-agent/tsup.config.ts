import { defineConfig } from 'tsup';
import { cliConfig } from '../../tsup.shared.ts';

export default defineConfig([
  cliConfig({ index: 'index.ts' }),
  { entry: { lint: 'src/lint.ts' }, format: 'esm', dts: true, clean: false },
]);
