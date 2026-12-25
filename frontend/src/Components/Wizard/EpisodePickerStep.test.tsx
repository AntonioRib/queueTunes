import { StrictMode } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import axios from 'axios';
import toast from 'react-hot-toast';
import { afterEach, expect, it, vi } from 'vitest';
import { EPISODE_CACHE_KEY, EpisodePickerStep } from './EpisodePickerStep';
import { strings } from '../../strings';

vi.mock('../../Utils/Login', () => ({
    getValidAccessToken: async () => 'test',
    isLoggedOut: () => false,
    getAuthGeneration: () => 0,
}));
vi.mock('react-hot-toast', () => ({ default: { error: vi.fn() } }));

const hour = 3600000;
const show = (id: string, total?: number) => ({ show: { id, name: id, images: [], total_episodes: total } });
const episode = (id: string, showId: string) => ({
    id, name: id, showId, showImages: [], showName: showId, images: [],
    uri: `spotify:episode:${id}`, duration_ms: 60000, release_date: new Date().toISOString(),
});
const picker = (selected = new Set<string>()) => ({
    episodeCache: { current: null },
    selectedIds: selected, onSelectedIdsChange: vi.fn(), onEpisodesResolved: vi.fn(),
    onNext: vi.fn(), lookbackDays: 7 as const, onLookbackChange: vi.fn(),
});

afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.restoreAllMocks();
    vi.clearAllMocks();
    vi.useRealTimers();
});

it.each([[85, 2, 1], [125, 3, 2]])('checks %i shows once per hour on access, not on idle or remount', async (size, pages, batches) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const get = vi.spyOn(axios, 'get').mockImplementation(async (_, config) => {
        const params = config?.params;
        if (!params || typeof params !== 'object' || !('offset' in params) || typeof params.offset !== 'number') {
            throw new Error('Missing saved-show page offset');
        }
        const offset = params.offset;
        const items = Array.from({ length: Math.min(50, size - offset) }, (__, i) => show(`s${offset + i}`, 12));
        return { data: { items, next: offset + 50 < size ? 'next' : null } };
    });
    const post = vi.spyOn(axios, 'post').mockImplementation(async (_, body) => {
        const { showIds } = body as { showIds: string[] };
        return { data: Object.fromEntries(showIds.map(id => [id, { status: 'ok', episodes: [] }])) };
    });
    const props = picker();
    const first = render(<StrictMode><EpisodePickerStep {...props} /></StrictMode>);
    await waitFor(() => expect(props.onEpisodesResolved).toHaveBeenCalled());
    expect(get).toHaveBeenCalledTimes(pages);
    expect(post).toHaveBeenCalledTimes(batches);
    first.unmount();
    const second = render(<EpisodePickerStep {...props} />);
    vi.setSystemTime(Date.now() + hour);
    expect(get).toHaveBeenCalledTimes(pages);
    second.rerender(<EpisodePickerStep {...props} lookbackDays={3} />);
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2 * batches));
    expect(get).toHaveBeenCalledTimes(2 * pages);
});

it('replaces successful shows, removes unfollowed and empty ones, and preserves failed selections for retry', async () => {
    const timestamp = Date.now() - 2 * hour;
    const episodes = ['a', 'b', 'c', 'd'].map(id => episode(`old${id}`, id));
    localStorage.setItem(EPISODE_CACHE_KEY, JSON.stringify({ timestamp, episodes }));
    vi.spyOn(axios, 'get').mockResolvedValue({ data: { items: [show('a', 8), show('b'), show('c', 0)] } });
    const post = vi.spyOn(axios, 'post').mockResolvedValue({ data: {
        a: { status: 'ok', episodes: [episode('new', 'a')] },
        b: { status: 'error', episodes: [] },
    } });
    const props = picker(new Set(episodes.map(ep => ep.id)));
    render(<EpisodePickerStep {...props} />);
    await screen.findByText('new');
    expect(post).toHaveBeenCalledWith(expect.any(String), {
        showIds: ['a', 'b'], limit: 5, episodeCounts: { a: 8 }, includeStatus: true,
    });
    expect(screen.getByText('oldb')).toBeInTheDocument();
    expect(screen.queryAllByRole('checkbox')).toHaveLength(2);
    expect(props.onSelectedIdsChange).toHaveBeenCalledWith(new Set(['oldb']));
    expect(toast.error).toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem(EPISODE_CACHE_KEY)!).timestamp).toBeLessThanOrEqual(timestamp);
});

it('keeps the last list on failed Refresh, then caches a confirmed empty library', async () => {
    const cached = JSON.stringify({ timestamp: Date.now(), episodes: [episode('old', 'a')] });
    localStorage.setItem(EPISODE_CACHE_KEY, cached);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const get = vi.spyOn(axios, 'get').mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValueOnce({ data: { items: [], next: null } });
    const props = picker(new Set(['old']));
    render(<EpisodePickerStep {...props} />);
    const refresh = screen.getByRole('button', { name: strings.episodePicker.refreshTitle });
    fireEvent.click(refresh);
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(screen.getByText('old')).toBeInTheDocument();
    expect(localStorage.getItem(EPISODE_CACHE_KEY)).toBe(cached);
    expect(props.onSelectedIdsChange).not.toHaveBeenCalled();
    fireEvent.click(refresh);
    await waitFor(() => expect(props.onSelectedIdsChange).toHaveBeenCalledWith(new Set()));
    expect(get).toHaveBeenCalledTimes(2);
    expect(JSON.parse(localStorage.getItem(EPISODE_CACHE_KEY)!).episodes).toEqual([]);
});

it('keeps selected episodes on partial failure when browser storage is full', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    vi.spyOn(axios, 'get').mockResolvedValue({ data: { items: [show('a', 1)] } });
    vi.spyOn(axios, 'post')
        .mockResolvedValueOnce({ data: { a: { status: 'ok', episodes: [episode('saved', 'a')] } } })
        .mockResolvedValueOnce({ data: { a: { status: 'error', episodes: [] } } });
    const props = picker(new Set(['saved']));
    render(<EpisodePickerStep {...props} />);
    await screen.findByText('saved');
    fireEvent.click(screen.getByRole('button', { name: strings.episodePicker.refreshTitle }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(screen.getByText('saved')).toBeInTheDocument();
    expect(props.onSelectedIdsChange).not.toHaveBeenCalled();
});

it('finishes a pending manual refresh with the latest date filter', async () => {
    localStorage.setItem(EPISODE_CACHE_KEY, JSON.stringify({
        timestamp: Date.now(), episodes: [episode('previous', 'a')],
    }));
    const earlier = { ...episode('earlier', 'a'), release_date: new Date(Date.now() - 48 * hour).toISOString() };
    vi.spyOn(axios, 'get').mockResolvedValue({ data: { items: [show('a', 5)] } });
    const post = vi.spyOn(axios, 'post').mockResolvedValue({ data: {
        a: { status: 'ok', episodes: [episode('today', 'a'), earlier] },
    } });
    const props = picker();
    const view = render(<EpisodePickerStep {...props} />);
    fireEvent.click(screen.getByRole('button', { name: strings.episodePicker.refreshTitle }));
    view.rerender(<EpisodePickerStep {...props} lookbackDays={1} />);
    await screen.findByText('today');
    expect(screen.queryByText('earlier')).toBeNull();
    expect(post).toHaveBeenCalledTimes(1);
});

it('retains the wizard fallback across Back navigation when storage and the next batch fail', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    vi.spyOn(axios, 'get').mockResolvedValue({ data: { items: [show('a', 1)] } });
    vi.spyOn(axios, 'post')
        .mockResolvedValueOnce({ data: { a: { status: 'ok', episodes: [episode('saved', 'a')] } } })
        .mockResolvedValueOnce({ data: { a: { status: 'error', episodes: [] } } });
    const props = picker();
    const first = render(<EpisodePickerStep {...props} />);
    await screen.findByText('saved');
    first.unmount();
    vi.setSystemTime(Date.now() + 2 * hour);
    render(<EpisodePickerStep {...props} selectedIds={new Set(['saved'])} />);
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(screen.getByRole('checkbox')).toBeChecked();
    expect(props.onSelectedIdsChange).not.toHaveBeenCalled();
});

it('reconciles a narrower date range even when the library refresh fails', async () => {
    const earlier = { ...episode('earlier', 'b'), release_date: new Date(Date.now() - 48 * hour).toISOString() };
    localStorage.setItem(EPISODE_CACHE_KEY, JSON.stringify({
        timestamp: 0, episodes: [episode('today', 'a'), earlier],
    }));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(axios, 'get').mockRejectedValue(new Error('offline'));
    const props = picker(new Set(['today', 'earlier']));
    render(<EpisodePickerStep {...props} lookbackDays={1} />);
    await screen.findByText('today');
    expect(props.onSelectedIdsChange).toHaveBeenCalledWith(new Set(['today']));
});
