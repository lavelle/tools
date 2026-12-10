import { defineConfig } from 'tsup';
import { cliConfig } from '../../tsup.shared.ts';

export default defineConfig(cliConfig({ senv: 'index.ts' }));
