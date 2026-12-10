import { defineConfig } from 'tsup';
import { cliConfig } from '../../tsup.shared.ts';

// @lavelle/diag is internal and unpublished, so it is bundled in.
export default defineConfig(cliConfig({ hass: 'index.ts' }, { noExternal: ['@lavelle/diag'] }));
