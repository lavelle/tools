import { defineConfig } from 'tsup';
import { cliConfig } from '../../tsup.shared.ts';

export default defineConfig(
  cliConfig(
    { mdview: 'index.ts' },
    {
      esbuildOptions: (o) =>
        Object.assign(o, { jsx: 'transform', jsxFactory: 'h', jsxFragment: 'Fragment' }),
    },
  ),
);
