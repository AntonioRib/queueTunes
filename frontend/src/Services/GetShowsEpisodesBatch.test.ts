import axios from 'axios';
import { expect, it, vi } from 'vitest';
import { GetShowsEpisodesBatch } from './GetShowsEpisodesBatch';

it('makes legacy arrays available without treating an ambiguous empty response as a removal', async () => {
    const item = { id: 'episode' };
    vi.spyOn(axios, 'post').mockResolvedValue({ data: { a: [null, item], b: [] } });
    try {
        const result = await GetShowsEpisodesBatch(['a', 'b']);
        expect(result.a?.episodes).toEqual([item]);
        expect(result.b?.status).not.toBe('ok');
    } finally {
        vi.restoreAllMocks();
    }
});

it('restricts count hints to their batch and retains success when another chunk fails', async () => {
    const ids = Array.from({ length: 101 }, (_, index) => `s${index}`);
    const post = vi.spyOn(axios, 'post').mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValueOnce({ data: { s100: { episodes: [], status: 'ok' } } });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
        const result = await GetShowsEpisodesBatch(ids, 5, { s1: 4, s2: -1, s100: 2 }, true);
        expect(post.mock.calls[0][1]).toMatchObject({ episodeCounts: { s1: 4 }, manualRefresh: true });
        expect(post.mock.calls[1][1]).toEqual({
            showIds: ['s100'], limit: 5, episodeCounts: { s100: 2 }, includeStatus: true, manualRefresh: true,
        });
        expect(result.s100).toEqual({ episodes: [], status: 'ok' });
        expect(result.s1).toBeUndefined();
    } finally {
        vi.restoreAllMocks();
    }
});
