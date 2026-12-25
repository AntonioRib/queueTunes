import axios from 'axios';
import { getAuthGeneration, getValidAccessToken, isLoggedOut } from '../Utils/Login';
import { spotifyUrl } from '../config/endpoints';
import { USE_MY_SHOWS_CACHE } from '../featureFlags';

export interface SpotifyShow {
    id: string;
    name: string;
    images: { url: string; height: number; width: number }[];
    publisher: string;
    total_episodes?: number;
}

interface SavedShowItem {
    added_at: string;
    show: SpotifyShow;
}

interface SavedShowsResponse {
    items: SavedShowItem[];
    total: number;
    next: string | null;
}

export const MY_SHOWS_CACHE_KEY = 'quick_queue_my_shows_cache_v1';
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;

interface CachedShows {
    shows: SpotifyShow[];
    fetchedAt: number;
}

const readCache = (): CachedShows | null => {
    try {
        const raw = localStorage.getItem(MY_SHOWS_CACHE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as CachedShows;
        if (!parsed || !Array.isArray(parsed.shows)) return null;
        return parsed;
    } catch {
        return null;
    }
};

const writeCache = (shows: SpotifyShow[]): void => {
    try {
        const payload: CachedShows = { shows, fetchedAt: Date.now() };
        if (!isLoggedOut()) localStorage.setItem(MY_SHOWS_CACHE_KEY, JSON.stringify(payload));
    } catch {
        // localStorage may be unavailable or full; non-fatal.
    }
};

interface LibraryResult {
    status: 'live' | 'cached' | 'stale' | 'error';
    shows: SpotifyShow[];
}

const fetchAllShows = async (generation: number): Promise<LibraryResult> => {
    const url = spotifyUrl('/me/shows');
    const token = await getValidAccessToken();
    if (isLoggedOut() || generation !== getAuthGeneration()) return { status: 'error', shows: [] };
    if (!token) throw new Error('No Spotify access token available');
    const allShows: SpotifyShow[] = [];
    let offset = 0;
    const limit = 50;

    while (true) {
        const response = await axios.get<SavedShowsResponse>(url, {
            headers: { Authorization: `Bearer ${token}` },
            params: { limit, offset },
        });
        if (isLoggedOut() || generation !== getAuthGeneration()) return { status: 'error', shows: [] };
        allShows.push(...response.data.items.map(item => item.show));
        if (!response.data.next) break;
        offset += limit;
    }
    if (USE_MY_SHOWS_CACHE) writeCache(allShows);
    return { status: 'live', shows: allShows };
};

let pending: { generation: number; request: Promise<LibraryResult> } | undefined;

export const GetMyShows = async (
    options: { forceRefresh?: boolean } = {},
): Promise<LibraryResult> => {
    const { forceRefresh = false } = options;

    if (USE_MY_SHOWS_CACHE && !forceRefresh) {
        const cached = readCache();
        if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
            return { status: 'cached', shows: cached.shows };
        }
    }

    const generation = getAuthGeneration();
    if (pending?.generation === generation) return pending.request;
    const request = fetchAllShows(generation).catch((error: unknown): LibraryResult => {
        console.error('Error fetching shows:', error instanceof Error ? error.message : String(error));
        const stale = USE_MY_SHOWS_CACHE && generation === getAuthGeneration() && readCache();
        return stale ? { status: 'stale', shows: stale.shows } : { status: 'error', shows: [] };
    }).finally(() => {
        if (pending?.generation === generation) pending = undefined;
    });
    pending = { generation, request };
    return request;
};
