import { StrictMode, useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import axios from 'axios';
import toast from 'react-hot-toast';
import { afterEach, expect, it, vi } from 'vitest';
import { EPISODE_CACHE_KEY, EpisodePickerStep } from './EpisodePickerStep';
import { strings } from '../../strings';
import { LookbackDays } from '../../Models/EpisodeWithShow';

vi.mock('../../Utils/Login', () => ({
    getValidAccessToken: async () => 'test',
    isLoggedOut: () => false,
    getAuthGeneration: () => 0,
}));
vi.mock('react-hot-toast', () => ({ default: { error: vi.fn() } }));

const hour = 3600000;
const fillerIds = Array.from({ length: 24 }, (_, i) => `filler${i}`);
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

it('makes first-page episodes selectable before a later page and anchors the list when a newer result arrives', async ({ onTestFinished }) => {
    const later = Promise.withResolvers<{ data: { items: ReturnType<typeof show>[]; next: null } }>();
    onTestFinished(() => { later.resolve({ data: { items: [], next: null } }); });
    vi.spyOn(axios, 'get')
        .mockResolvedValueOnce({
            data: { items: ['a', ...fillerIds, 'slow'].map(id => show(id, 1)), next: 'next' },
        })
        .mockReturnValueOnce(later.promise);
    const slow = Promise.withResolvers<{ data: object }>();
    const older = { ...episode('older', 'a'), release_date: new Date(Date.now() - 48 * hour).toISOString() };
    const newer = episode('newer', 'b');
    const post = vi.spyOn(axios, 'post')
        .mockResolvedValueOnce({ data: {
            a: { status: 'ok', episodes: [older] },
            ...Object.fromEntries(fillerIds.map(id => [id, { status: 'ok', episodes: [] }])),
        } })
        .mockReturnValueOnce(slow.promise)
        .mockResolvedValueOnce({ data: { b: { status: 'ok', episodes: [newer] } } });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const props = picker();
    function Picker() {
        const [selectedIds, onSelectedIdsChange] = useState(new Set<string>());
        const [lookbackDays, onLookbackChange] = useState<LookbackDays>(7);
        return <EpisodePickerStep {...props} {...{ selectedIds, onSelectedIdsChange, lookbackDays, onLookbackChange }} />;
    }
    render(<Picker />);
    const olderCheckbox = await screen.findByRole('checkbox', { name: strings.episodePicker.selectEpisode('older') });
    expect(screen.queryByRole('button', { name: strings.episodePicker.selectAll })).not.toBeInTheDocument();
    expect(olderCheckbox.compareDocumentPosition(screen.getByRole('status')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(olderCheckbox);
    const earlyNext = screen.getByRole('button', { name: strings.episodePicker.nextWithCount(1) });
    expect(earlyNext).toBeEnabled();
    fireEvent.click(earlyNext);
    expect(props.onNext).toHaveBeenCalledOnce();
    expect(props.onEpisodesResolved).toHaveBeenLastCalledWith([older]);
    expect(localStorage.getItem(EPISODE_CACHE_KEY)).toBeNull();

    const lookback = screen.getByRole('combobox');
    fireEvent.change(lookback, { target: { value: '1' } });
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByText(strings.episodeList.emptyTitle)).not.toBeInTheDocument();
    fireEvent.change(lookback, { target: { value: '7' } });
    expect(screen.getByRole('checkbox')).toBeChecked();

    vi.spyOn(window, 'scrollY', 'get').mockReturnValue(200);
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        const top = this.textContent?.includes('older') && screen.queryByText('newer') ? 100 : 20;
        return new DOMRect(0, top, 100, 70);
    });

    await act(async () => later.resolve({ data: { items: [show('a', 1), show('b', 1)], next: null } }));
    expect(screen.getAllByRole('checkbox')).toEqual([
        screen.getByRole('checkbox', { name: strings.episodePicker.selectEpisode('newer') }),
        screen.getByRole('checkbox', { name: strings.episodePicker.selectEpisode('older') }),
    ]);
    expect(screen.getByRole('checkbox', { name: strings.episodePicker.selectEpisode('older') })).toBeChecked();
    expect(scrollBy).toHaveBeenCalledWith(0, 80);
    expect(post.mock.calls.map(([, data]) => data)).toMatchObject([
        { showIds: ['a', ...fillerIds] }, { showIds: ['slow'] }, { showIds: ['b'] },
    ]);

    await act(async () => slow.reject(new Error('connection interrupted')));
    expect(screen.getByRole('button', { name: strings.episodePicker.selectAll })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(EPISODE_CACHE_KEY)!)).toMatchObject({ timestamp: 0 });
    expect(toast.error).toHaveBeenCalledWith(strings.episodePicker.incomplete);
});

it('removes cached episodes for empty and unfollowed shows before a slow episode batch settles', async () => {
    const cached = [episode('unfollowedEpisode', 'gone'), episode('emptyEpisode', 'empty'), episode('keepEpisode', 'live')];
    localStorage.setItem(EPISODE_CACHE_KEY, JSON.stringify({ timestamp: 0, episodes: cached }));
    vi.spyOn(axios, 'get').mockResolvedValue({ data: { items: [show('empty', 0), show('live', 1)], next: null } });
    const batch = Promise.withResolvers<{ data: object }>();
    vi.spyOn(axios, 'post').mockReturnValue(batch.promise);
    const props = picker(new Set(['unfollowedEpisode', 'emptyEpisode']));
    render(<EpisodePickerStep {...props} />);
    await waitFor(() => expect(screen.getAllByRole('checkbox')).toEqual([
        screen.getByRole('checkbox', { name: strings.episodePicker.selectEpisode('keepEpisode') }),
    ]));
    expect(screen.getByRole('button', { name: strings.episodePicker.nextEmpty })).toBeDisabled();
    expect(props.onSelectedIdsChange).not.toHaveBeenCalled();
    await act(async () => batch.resolve({ data: { live: { status: 'error', episodes: [] } } }));
    expect(screen.getByText('keepEpisode')).toBeInTheDocument();
});

it('continues the same refresh while picking songs and resumes it on Back', async () => {
    const get = vi.spyOn(axios, 'get').mockResolvedValue({
        data: { items: ['a', ...fillerIds, 'b'].map(id => show(id, 1)), next: null },
    });
    const remainder = Promise.withResolvers<{ data: object }>();
    const first = episode('first', 'a');
    const post = vi.spyOn(axios, 'post')
        .mockResolvedValueOnce({ data: {
            a: { status: 'ok', episodes: [first] },
            ...Object.fromEntries(fillerIds.map(id => [id, { status: 'ok', episodes: [] }])),
        } })
        .mockReturnValueOnce(remainder.promise);
    const props = picker(new Set(['first']));
    function WizardSteps() {
        const [active, setActive] = useState(true);
        return <>
            <EpisodePickerStep {...props} active={active} onNext={() => setActive(false)} />
            {!active && <button onClick={() => setActive(true)}>Back</button>}
        </>;
    }
    render(<WizardSteps />);
    fireEvent.click(await screen.findByRole('button', { name: strings.episodePicker.nextWithCount(1) }));
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    const second = episode('second', 'b');
    await act(async () => remainder.resolve({ data: { b: { status: 'ok', episodes: [second] } } }));
    expect(props.onEpisodesResolved).toHaveBeenLastCalledWith([first]);
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    await screen.findByText('second');
    expect(screen.getByRole('checkbox', { name: strings.episodePicker.selectEpisode('first') })).toBeChecked();
    expect(get).toHaveBeenCalledOnce();
    expect(post).toHaveBeenCalledTimes(2);
});

it.each([
    { size: 0, sizes: [] }, { size: 3, sizes: [3] }, { size: 25, sizes: [25] },
    { size: 50, sizes: [25, 25] }, { size: 90, sizes: [25, 25, 25, 15] },
    { size: 125, sizes: [25, 25, 25, 25, 25] },
])('batches $size shows as $sizes, once per hour on access', async ({ size, sizes }) => {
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
    await screen.findByText(strings.episodeList.emptyTitle);
    const pages = Math.max(1, Math.ceil(size / 50));
    expect(get).toHaveBeenCalledTimes(pages);
    expect(post.mock.calls.map(([, data]) => (data as { showIds: string[] }).showIds.length)).toEqual(sizes);
    expect(post.mock.calls.flatMap(([, data]) => (data as { showIds: string[] }).showIds))
        .toEqual(Array.from({ length: size }, (_, i) => `s${i}`));
    first.unmount();
    const second = render(<EpisodePickerStep {...props} />);
    vi.setSystemTime(Date.now() + hour);
    expect(get).toHaveBeenCalledTimes(pages);
    second.rerender(<EpisodePickerStep {...props} lookbackDays={3} />);
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2 * pages));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2 * sizes.length));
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
    const refresh = screen.getByRole('button', { name: strings.episodePicker.refreshTitle });
    fireEvent.click(refresh);
    expect(refresh).toBeDisabled();
    expect(refresh).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('checkbox')).toBeEnabled();
    expect(screen.queryByText(strings.episodePicker.loading)).not.toBeInTheDocument();
    view.rerender(<EpisodePickerStep {...props} lookbackDays={1} />);
    await screen.findByText('today');
    await waitFor(() => expect(refresh).toBeEnabled());
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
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
