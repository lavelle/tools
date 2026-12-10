import { defineConfig } from 'tsup';
import { cliConfig } from '../../tsup.shared.ts';

// Only agent-mcp is built. The Claude Code hooks are shell scripts, and pi and
// opencode load their plugins from TypeScript source, so those ship as they are.
export default defineConfig(cliConfig({ 'agent-mcp': 'src/mcp/index.ts' }));
