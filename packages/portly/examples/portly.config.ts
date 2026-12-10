// ~/.config/portly/portly.config.ts
import { defineConfig } from '@lavelle/portly';

export default defineConfig({
  // Optional: every port must be 3AP0, where A is the app and P the process.
  // shop gets 31xx, blog 32xx, and so on. The dashboard is 3010.
  portScheme: '3AP0',

  groups: {
    shop: {
      name: 'Shop',
      services: {
        web: {
          description: 'Next.js storefront',
          dir: '~/code/shop',
          command: 'pnpm dev',
          port: 3110,
          dependsOn: ['shop-api'],
          // `portly restart --clean shop-web` deletes these while it is stopped.
          cacheDirs: ['.next'],
        },
        api: {
          description: 'Express API',
          dir: '~/code/shop',
          command: 'pnpm dev:api',
          port: 3120,
        },
        storybook: {
          description: 'Component library',
          dir: '~/code/shop',
          command: 'pnpm storybook',
          port: 3130,
          // Not started with the group, only when named: portly ensure shop-storybook
          optional: true,
          readyTimeout: 300,
        },
      },
    },

    blog: {
      name: 'Blog',
      services: {
        site: {
          description: 'Astro site',
          dir: '~/code/blog',
          command: 'pnpm dev',
          port: 3210,
        },
        search: {
          description: 'Local search index',
          dir: '~/code/blog',
          command: 'pnpm search',
          port: 3220,
          optional: true,
          // The port stays reserved, and portly explains instead of starting it.
          blocked: 'Needs 8 GB free; run it on the build server instead.',
        },
      },
    },
  },
});
