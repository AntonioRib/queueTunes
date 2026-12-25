import { describe, expect, it } from 'vitest';
import { spotifyLink } from './spotifyLink';

describe('spotifyLink', () => {
    it('builds item URLs from IDs and matching Spotify URIs', () => {
        expect(spotifyLink('episode', 'abc123')).toBe('https://open.spotify.com/episode/abc123');
        expect(spotifyLink('artist', 'spotify:artist:abc123')).toBe('https://open.spotify.com/artist/abc123');
    });

    it('rejects invalid IDs and URIs for a different item type', () => {
        expect(spotifyLink('artist', 'spotify:track:abc123')).toBeUndefined();
        expect(spotifyLink('playlist', '../other')).toBeUndefined();
        expect(spotifyLink('show', undefined)).toBeUndefined();
    });
});
