#!/usr/bin/env tsx
import { main } from './src/main.ts';

main().catch((err: Error) => {
  console.error(`Error: ${err.message}`);
  process.exit(1);
});
