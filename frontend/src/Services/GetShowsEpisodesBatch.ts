import axios from 'axios';
import { SpotifyEpisode } from '../Models/SpotifyEpisode';
import { backendUrl } from '../config/endpoints';

/**
 * Maximum number of show ids per HTTP request.
 * Must stay in lockstep with `MAX_SHOW_IDS` on the backend.
 */
const MAX_IDS_PER_REQUEST = 100;

interface EpisodeResult {
    status: 'ok' | 'stale' | 'error';
    episodes: SpotifyEpisode[];
}

type Batch = Partial<Record<string, EpisodeResult>>;
type BatchResponse = Partial<Record<string, EpisodeResult | (SpotifyEpisode | null)[]>>;

/**
 * Split `arr` into chunks of at most `size` items. Preserves order.
 *
 * @param arr - Array to split.
 * @param size - Max items per chunk (>= 1).
 * @returns Array of chunks. Empty input yields `[]`.
 */
const chunk = <T,>(arr: T[], size: number): T[][] => {
    const out: T[][] = [];
    for (let i = 0; i < arr.length; i += size) {
        out.push(arr.slice(i, i + size));
    }
    return out;
};

/**
 * Fetch the latest N episodes for one chunk of shows from the backend
 * SWR cache (`POST /api/shows/episodes`). Never throws; returns an empty
 * map on failure so a single flaky chunk doesn't blow up the whole call.
 */
const requestChunk = async (
    showIds: string[],
    limit: number,
    counts: Record<string, number>,
    manualRefresh: boolean,
): Promise<Batch> => {
    const episodeCounts = Object.fromEntries(showIds
        .filter(id => Number.isSafeInteger(counts[id]) && counts[id] >= 0)
        .map(id => [id, counts[id]]));
    try {
        const response = await axios.post<BatchResponse>(
            backendUrl('/api/shows/episodes'),
            { showIds, limit, episodeCounts, includeStatus: true, ...(manualRefresh && { manualRefresh }) },
        );
        const batch: Batch = {};
        for (const id of showIds) {
            const result = response.data[id];
            // Older servers return arrays even on failure; don't certify them as fresh.
            batch[id] = Array.isArray(result)
                ? { status: 'stale', episodes: result.filter(ep => ep !== null) }
                : result;
        }
        return batch;
    } catch (error: unknown) {
        const msg = error instanceof Error ? error.message : String(error);
        console.error('Error fetching batched show episodes:', msg);
        return {};
    }
};

/**
 * Batch-fetch the latest episodes for the given show ids via the backend
 * SWR cache. Requests are chunked at `MAX_IDS_PER_REQUEST` and issued in
 * parallel.
 *
 * @param showIds - Spotify show ids.
 * @param limit - Max episodes per show. Default 5.
 * @param counts - Episode totals from the live saved-show pages.
 * @param manualRefresh - Request an earlier check for active shows, not an unconditional Spotify fetch.
 * @returns Per-show status and episodes. A missing result means a failed chunk.
 */
export const GetShowsEpisodesBatch = async (
    showIds: string[],
    limit: number = 5,
    counts: Record<string, number> = {},
    manualRefresh = false,
): Promise<Batch> => {
    if (showIds.length === 0) return {};

    const chunks = chunk(showIds, MAX_IDS_PER_REQUEST);
    const results = await Promise.all(chunks.map(c => requestChunk(c, limit, counts, manualRefresh)));
    return Object.assign({}, ...results);
};
