import { describe, expect, it } from 'vitest';
import { usesTilt } from './core.ts';

describe('usesTilt', () => {
  it('drives SwitchBot tilt blinds by tilt position', () => {
    expect(usesTilt(240)).toBe(true);
  });

  it('drives Bloc blackouts and SwitchBot curtains by open/close', () => {
    expect(usesTilt(15)).toBe(false);
  });

  it('treats a missing feature mask as not tilt', () => {
    expect(usesTilt(undefined)).toBe(false);
  });
});
