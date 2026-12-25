type SpotifyItemType = 'episode' | 'show' | 'track' | 'artist' | 'playlist';

/**
 * Builds a Spotify web link from an item ID or URI.
 * @param type - The Spotify item type.
 * @param idOrUri - A Spotify ID or URI for that item.
 * @returns The item link, or undefined if the identifier is invalid.
 */
export function spotifyLink(type: SpotifyItemType, idOrUri: string | undefined): string | undefined {
    if (!idOrUri) return undefined;
    const prefix = `spotify:${type}:`;
    const id = idOrUri.startsWith(prefix) ? idOrUri.slice(prefix.length) : idOrUri;
    return /^[a-zA-Z0-9]+$/.test(id) ? `https://open.spotify.com/${type}/${id}` : undefined;
}
