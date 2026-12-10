// Reference schema for the JSON object Claude Code pipes to statusline.sh on stdin.
// Captured from real payloads logged via statusline.sh on 2026-09-18 (Claude Code v2.1.275).
// Not used by any build step -- kept for documentation when editing statusline.sh.

export interface StatuslineInput {
  session_id: string;
  transcript_path: string;
  cwd: string;
  scratchpad_dir: string;
  prompt_id: string;
  effort: {
    level: 'high' | string;
  };
  session_name: string;
  model: {
    id: string; // e.g. "claude-opus-5[1m]", "claude-sonnet-5"
    display_name: string; // e.g. "Opus 5 (1M context)", "Sonnet 5"
  };
  workspace: {
    current_dir: string;
    project_dir: string;
    added_dirs: string[];
    repo?: {
      host: string; // e.g. "github.com"
      owner: string;
      name: string;
    };
  };
  version: string; // e.g. "2.1.275"
  output_style: {
    name: string; // e.g. "default"
  };
  cost: {
    total_cost_usd: number;
    total_duration_ms: number;
    total_api_duration_ms: number;
    total_lines_added: number;
    total_lines_removed: number;
  };
  context_window: {
    total_input_tokens: number;
    total_output_tokens: number;
    context_window_size: number; // e.g. 1000000, 200000
    current_usage: {
      input_tokens: number;
      output_tokens: number;
      cache_creation_input_tokens: number;
      cache_read_input_tokens: number;
    } | null; // null before the first API call in a session, or after /compact
    used_percentage: number | null;
    remaining_percentage: number | null;
  };
  exceeds_200k_tokens: boolean;
  prompt_cache: {
    warm: boolean;
    caching_observed: boolean;
    ttl: string; // e.g. "1h"
    expires_at: number; // unix timestamp
    requests: number;
    misses: number;
    expected_rebuilds: number;
    hit_ratio: number;
    cache_write_tokens: number;
    miss_recache_tokens: number;
    last_miss_at: number | null;
    last_miss_cause: string | null;
    miss_causes: Record<string, unknown>;
    recache_tokens_if_cold: number;
  };
  fast_mode: boolean;
  thinking: {
    enabled: boolean;
  };
  // Only observed on some payloads -- appears to populate periodically rather than every call.
  rate_limits?: {
    five_hour: {
      used_percentage: number;
      resets_at: number; // unix timestamp
    };
    seven_day: {
      used_percentage: number;
      resets_at: number;
    };
  };
}
