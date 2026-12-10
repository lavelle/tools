import { describe, it, expect } from 'vitest';
import { resolveMedia, type SonosConfig } from './sonos.ts';

const testConfig: SonosConfig = {
  playlists: {
    chill: 'https://open.spotify.com/playlist/abc123',
    jazz: 'https://open.spotify.com/playlist/def456',
  },
  radio: {
    jazz: 'x-rincon-mp3radio://stream.example.com/jazz',
    'classic-fm': 'x-rincon-mp3radio://stream.example.com/classic',
  },
};

describe('sonos', () => {
  describe('resolveMedia', () => {
    it('resolves playlist name from config', () => {
      const result = resolveMedia('chill', testConfig.playlists, testConfig.radio);
      expect(result).toEqual({
        contentId: 'https://open.spotify.com/playlist/abc123',
        description: 'playlist "chill"',
        isPlaylist: true,
      });
    });

    it('resolves radio station name from config', () => {
      const result = resolveMedia('classic-fm', testConfig.playlists, testConfig.radio);
      expect(result).toEqual({
        contentId: 'x-rincon-mp3radio://stream.example.com/classic',
        description: 'classic-fm radio',
        isPlaylist: false,
      });
    });

    it('prefers playlist over radio when name matches both', () => {
      const result = resolveMedia('jazz', testConfig.playlists, testConfig.radio);
      expect(result.isPlaylist).toBe(true);
    });

    it('resolves direct radio stream URL', () => {
      const url = 'x-rincon-mp3radio://stream.example.com/test';
      const result = resolveMedia(url, testConfig.playlists, testConfig.radio);
      expect(result).toEqual({
        contentId: url,
        description: 'radio stream',
        isPlaylist: false,
      });
    });

    it('resolves Spotify playlist URL', () => {
      const url = 'https://open.spotify.com/playlist/xyz789';
      const result = resolveMedia(url, testConfig.playlists, testConfig.radio);
      expect(result).toEqual({
        contentId: url,
        description: 'Spotify content',
        isPlaylist: true,
      });
    });

    it('resolves Spotify track URL as non-playlist', () => {
      const url = 'https://open.spotify.com/track/abc123';
      const result = resolveMedia(url, testConfig.playlists, testConfig.radio);
      expect(result).toEqual({
        contentId: url,
        description: 'Spotify content',
        isPlaylist: false,
      });
    });

    it('is case-insensitive for named lookups', () => {
      const result = resolveMedia('Chill', testConfig.playlists, testConfig.radio);
      expect(result.contentId).toBe('https://open.spotify.com/playlist/abc123');
    });

    it('throws for unrecognized input', () => {
      expect(() => resolveMedia('random-string', testConfig.playlists, testConfig.radio)).toThrow(
        'URL must be either',
      );
    });

    it('throws for http URL', () => {
      expect(() =>
        resolveMedia('http://example.com/stream', testConfig.playlists, testConfig.radio),
      ).toThrow('URL must be either');
    });
  });
});
