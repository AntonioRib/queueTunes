import { MutableRefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { EpisodeWithShow, LookbackDays } from '../../Models/EpisodeWithShow';
import { GetMyShows, SpotifyShow } from '../../Services/GetMyShows';
import { GetShowsEpisodesBatch } from '../../Services/GetShowsEpisodesBatch';
import { startEpisodeMetrics } from '../../Services/EpisodeMetrics';
import { HIDE_PLAYED_EPISODES } from '../../featureFlags';
import { strings } from '../../strings';
import { isLoggedOut } from '../../Utils/Login';
import { EpisodeList, EpisodeGroup } from './EpisodeList';
import { orderedSelection } from './orderedSelection';
import { EpisodeOrderDialog } from './EpisodeOrderDialog';

/** Props for {@link EpisodePickerStep}. */
export interface EpisodePickerStepProps {
    /** Keep an in-progress refresh alive while the wizard shows another step. */
    active?: boolean;
    episodeCache: MutableRefObject<EpisodeCache | null>;
    lookbackDays: LookbackDays;
    onLookbackChange: (days: LookbackDays) => void;
    selectedIds: Set<string>;
    onSelectedIdsChange: (ids: Set<string>) => void;
    onEpisodesResolved: (episodes: EpisodeWithShow[]) => void;
    onNext: () => void;
}

export const EPISODE_CACHE_KEY = 'wizard_episode_cache_v2';
const CACHE_TTL_MS = 60 * 60 * 1000;
const SHOWS_PER_BATCH = 25;

export interface EpisodeCache {
    episodes: EpisodeWithShow[];
    timestamp: number;
}

/**
 * Read a fresh-or-stale cached list of augmented episodes.
 * Corruption silently clears the key.
 */
const readEpisodeCache = (): EpisodeCache | null => {
    try {
        const raw = localStorage.getItem(EPISODE_CACHE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as EpisodeCache;
        if (!Array.isArray(parsed?.episodes) || typeof parsed?.timestamp !== 'number') {
            localStorage.removeItem(EPISODE_CACHE_KEY);
            return null;
        }
        return parsed;
    } catch {
        // Storage may be inaccessible, including attempts to clear the key.
        return null;
    }
};

const writeEpisodeCache = (payload: EpisodeCache): void => {
    try {
        if (!isLoggedOut()) localStorage.setItem(EPISODE_CACHE_KEY, JSON.stringify(payload));
    } catch {
        // non-fatal
    }
};

/**
 * Convert an ISO release date into "Today" / "Yesterday" / weekday name.
 */
const getRelativeDay = (dateStr: string): string => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const date = new Date(dateStr);
    date.setHours(0, 0, 0, 0);
    const diffDays = Math.floor((today.getTime() - date.getTime()) / (1000 * 60 * 60 * 24));
    if (diffDays === 0) return strings.episodePicker.relativeDayToday;
    if (diffDays === 1) return strings.episodePicker.relativeDayYesterday;
    return date.toLocaleDateString('en-US', { weekday: 'long' });
};

const isWithinDays = (dateStr: string, days: number): boolean => {
    const diffMs = Date.now() - new Date(dateStr).getTime();
    return diffMs <= days * 24 * 60 * 60 * 1000;
};

const filterAndSort = (all: EpisodeWithShow[], lookbackDays: number): EpisodeWithShow[] => {
    const filtered = all.filter(
        ep =>
            isWithinDays(ep.release_date, lookbackDays) &&
            (!HIDE_PLAYED_EPISODES || !ep.resume_point?.fully_played),
    );
    filtered.sort(
        (a, b) => new Date(b.release_date).getTime() - new Date(a.release_date).getTime(),
    );
    return filtered;
};

const groupByDay = (episodes: EpisodeWithShow[]): EpisodeGroup[] => {
    const groups: EpisodeGroup[] = [];
    for (const ep of episodes) {
        const day = getRelativeDay(ep.release_date);
        const existing = groups.find(g => g.day === day);
        if (existing) existing.episodes.push(ep);
        else groups.push({ day, episodes: [ep] });
    }
    return groups;
};

/**
 * Wizard Step 1 — pick episodes.
 *
 * Reads live followed-show counts via {@link GetMyShows},
 * batches per-show episode fetches via {@link GetShowsEpisodesBatch}
 * against the backend SWR cache, filters by the current lookback,
 * groups by relative day, and lets the user check episodes.
 *
 * Owns a 1h localStorage cache so switching lookback chips is instant.
 */
export function EpisodePickerStep({
    active = true,
    episodeCache,
    lookbackDays,
    onLookbackChange,
    selectedIds,
    onSelectedIdsChange,
    onEpisodesResolved,
    onNext,
}: EpisodePickerStepProps) {
    const [allEpisodes, setAllEpisodes] = useState<EpisodeWithShow[]>([]);
    const [editingOrder, setEditingOrder] = useState(false);
    const nextButton = useRef<HTMLButtonElement>(null);
    const lookbackSelect = useRef<HTMLSelectElement>(null);
    const closeOrder = useCallback(() => setEditingOrder(false), []);
    const [loadState, setLoadState] = useState<'loading' | 'refreshing' | 'idle'>('loading');
    const isLoading = loadState !== 'idle';
    const isRefreshing = loadState === 'refreshing';
    const abortRef = useRef<AbortController | null>(null);
    const [metrics, setMetrics] = useState<ReturnType<typeof startEpisodeMetrics>>(null);
    const episodes = useMemo(() => filterAndSort(allEpisodes, lookbackDays), [allEpisodes, lookbackDays]);

    useEffect(() => {
        if (!active || isLoading) return;
        const available = new Set(episodes.map(ep => ep.id));
        const kept = new Set([...selectedIds].filter(id => available.has(id)));
        if (kept.size !== selectedIds.size) onSelectedIdsChange(kept);
    }, [active, episodes, isLoading, selectedIds, onSelectedIdsChange]);

    const fetchEpisodes = useCallback(
        async (forceFullRefresh: boolean) => {
            const started = performance.now();
            abortRef.current?.abort();
            const controller = new AbortController();
            abortRef.current = controller;

            const cached = episodeCache.current ?? readEpisodeCache();
            const fresh = !forceFullRefresh && cached && Date.now() - cached.timestamp < CACHE_TTL_MS;
            const load = startEpisodeMetrics(forceFullRefresh ? 'manual' : fresh ? 'cached' : 'initial', started);
            setMetrics(load);
            setLoadState(forceFullRefresh || cached ? 'refreshing' : 'loading');
            if (cached) setAllEpisodes(cached.episodes);
            try {
                if (fresh) {
                    episodeCache.current = cached;
                    return;
                }

                const previous = new Map<string, EpisodeWithShow[]>();
                for (const ep of cached?.episodes ?? []) {
                    const list = previous.get(ep.showId) ?? [];
                    list.push(ep);
                    previous.set(ep.showId, list);
                }
                const current = new Map(previous);
                const seen = new Set<string>();
                const nonempty = new Set<string>();
                const successful = new Set<string>();
                const requests: Promise<void>[] = [];
                const publish = () => setAllEpisodes([...current.values()].flat());
                const request = (shows: SpotifyShow[]) => {
                    if (shows.length === 0) return;
                    const counts = Object.fromEntries(shows
                        .flatMap(show => show.total_episodes === undefined ? [] : [[show.id, show.total_episodes]]));
                    const batchStarted = performance.now();
                    const ids = shows.map(show => show.id);
                    requests.push(GetShowsEpisodesBatch(ids, 5, counts, forceFullRefresh).then(batch => {
                        if (controller.signal.aborted) return;
                        load?.batch(batchStarted, shows.every(show => batch[show.id]?.status === 'ok'));
                        let changed = false;
                        for (const show of shows) {
                            const { id } = show;
                            const result = batch[id];
                            if (!result) continue;
                            if (result.status === 'ok') successful.add(id);
                            else if (previous.has(id)) continue;
                            if (result.episodes.length === 0 && !current.has(id)) continue;
                            current.set(id, result.episodes.map(ep => ({
                                ...ep, showId: id, showName: show.name, showImages: show.images,
                            })));
                            changed = true;
                        }
                        if (changed) publish();
                    }));
                };
                const onPage = (page: SpotifyShow[]) => {
                    if (controller.signal.aborted) return;
                    const shows: SpotifyShow[] = [];
                    let removed = false;
                    for (const show of page) {
                        if (seen.has(show.id)) continue;
                        seen.add(show.id);
                        if (show.total_episodes === 0) {
                            if (current.delete(show.id)) removed = true;
                            continue;
                        }
                        nonempty.add(show.id);
                        shows.push(show);
                    }
                    if (removed) publish();
                    for (let i = 0; i < shows.length; i += SHOWS_PER_BATCH) {
                        request(shows.slice(i, i + SHOWS_PER_BATCH));
                    }
                };
                const library = await GetMyShows({ forceRefresh: true, onPage });
                if (controller.signal.aborted) return;
                if (library.status === 'live') {
                    let removed = false;
                    for (const id of current.keys()) {
                        if (!nonempty.has(id)) {
                            current.delete(id);
                            removed = true;
                        }
                    }
                    if (removed) publish();
                }
                await Promise.all(requests);
                if (controller.signal.aborted) return;

                if (library.status !== 'live' && requests.length === 0) {
                    toast.error(cached ? strings.episodePicker.incomplete : strings.episodePicker.fetchFailed);
                    return;
                }
                const all = [...current.values()].flat();
                const complete = library.status === 'live' && successful.size === nonempty.size;
                load?.result(complete, library.status === 'live' ? seen.size : undefined);
                episodeCache.current = { episodes: all, timestamp: complete ? Date.now() : 0 };
                writeEpisodeCache(episodeCache.current);
                setAllEpisodes(all);
                if (!complete) toast.error(strings.episodePicker.incomplete);
            } catch (error) {
                if (controller.signal.aborted) return;
                console.error('Error fetching episodes:', error);
                toast.error(strings.episodePicker.fetchFailed);
            } finally {
                if (!controller.signal.aborted) {
                    abortRef.current = null;
                    setLoadState('idle');
                }
            }
        },
        [episodeCache],
    );

    useEffect(() => () => {
        abortRef.current?.abort();
        abortRef.current = null;
    }, []);

    useEffect(() => {
        // An active refresh covers all dates; the current filter applies as data arrives.
        if (active && !abortRef.current) fetchEpisodes(false);
    }, [active, lookbackDays, fetchEpisodes]);

    useEffect(() => {
        if (active && episodes.length) metrics?.visible();
        if (!isLoading) metrics?.finish();
    }, [active, episodes, isLoading, metrics]);

    const toggleEpisode = (id: string) => {
        const next = new Set(selectedIds);
        if (next.has(id)) next.delete(id);
        else {
            metrics?.selection();
            next.add(id);
        }
        onSelectedIdsChange(next);
    };

    const toggleAll = () => {
        if (allSelected) onSelectedIdsChange(new Set());
        else {
            metrics?.selection();
            onSelectedIdsChange(new Set([...selectedIds, ...episodes.map(ep => ep.id)]));
        }
    };

    const forceRefresh = () => {
        fetchEpisodes(true);
    };

    const grouped = useMemo(() => groupByDay(episodes), [episodes]);
    const visibleSelection = orderedSelection(episodes, selectedIds);
    const allSelected = visibleSelection.length === episodes.length && episodes.length > 0;
    useEffect(() => {
        if (editingOrder && visibleSelection.length < 2) {
            // The Edit order trigger disappeared, so the dialog cannot restore focus to it.
            (visibleSelection.length ? nextButton : lookbackSelect).current?.focus();
        }
    }, [editingOrder, visibleSelection.length]);

    const saveOrder = (ids: Set<string>) => {
        // While refreshing, temporarily hidden picks keep their slots until pruning settles.
        const reordered = [...ids];
        let index = 0;
        onSelectedIdsChange(new Set(Array.from(selectedIds, id => ids.has(id) ? reordered[index++] : id)));
        closeOrder();
    };
    const proceed = () => {
        if (visibleSelection.length !== selectedIds.size) {
            onSelectedIdsChange(new Set(visibleSelection.map(ep => ep.id)));
        }
        onEpisodesResolved(episodes);
        onNext();
    };

    if (!active) return null;

    return (
        <div className="flex w-full max-w-md flex-col gap-4">
            <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                    <label htmlFor="lookback-days" className="sr-only">
                        {strings.episodePicker.prompt}
                    </label>
                    <select
                        ref={lookbackSelect}
                        id="lookback-days"
                        value={lookbackDays}
                        onChange={e => onLookbackChange(Number(e.target.value) as LookbackDays)}
                        className="rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 text-base text-white focus:border-green-500 focus:outline-none sm:text-sm"
                    >
                        <option value={1}>{strings.episodePicker.lookbackToday}</option>
                        <option value={3}>{strings.episodePicker.lookbackLast3}</option>
                        <option value={7}>{strings.episodePicker.lookbackLast7}</option>
                    </select>
                    <button
                        onClick={forceRefresh}
                        disabled={isLoading}
                        aria-busy={isRefreshing}
                        aria-label={strings.episodePicker.refreshTitle}
                        title={strings.episodePicker.refreshTitle}
                        className="inline-flex h-11 w-11 items-center justify-center rounded-full text-zinc-400 transition-colors hover:text-white"
                    >
                        <svg
                            aria-hidden="true"
                            className={isRefreshing ? 'text-[#1ed760] motion-safe:animate-spin' : undefined}
                            xmlns="http://www.w3.org/2000/svg"
                            width="20"
                            height="20"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                        >
                            <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                            <path d="M3 3v5h5" />
                            <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
                            <path d="M16 16h5v5" />
                        </svg>
                    </button>
                </div>
                {!isLoading && episodes.length > 0 && (
                    <button
                        onClick={toggleAll}
                        className="min-h-[44px] rounded-md px-3 py-2 text-sm text-[#1ed760] transition-colors hover:text-green-300"
                    >
                        {allSelected ? strings.episodePicker.deselectAll : strings.episodePicker.selectAll}
                    </button>
                )}
            </div>

            <p className="text-sm text-zinc-400">{strings.episodePicker.prompt}</p>

            {loadState === 'loading' && episodes.length === 0 && (
                <div role="status" className="flex flex-col gap-3">
                    <span className="sr-only">{strings.episodePicker.loading}</span>
                    {[1, 2, 3, 4].map(i => (
                        <div key={i} className="h-20 w-full animate-pulse rounded-lg bg-zinc-800 motion-reduce:animate-none" aria-hidden="true" />
                    ))}
                </div>
            )}
            {(!isLoading || episodes.length > 0) && (
                <EpisodeList
                    groupedEpisodes={grouped}
                    checkedIds={new Set(visibleSelection.map(ep => ep.id))}
                    onToggleEpisode={toggleEpisode}
                    lookbackDays={lookbackDays}
                    preserveScroll={isLoading}
                    onWidenLookback={
                        lookbackDays < 7 ? () => onLookbackChange((lookbackDays === 1 ? 3 : 7) as LookbackDays) : undefined
                    }
                />
            )}
            {loadState === 'loading' && episodes.length > 0 && (
                <div role="status" className="flex justify-center">
                    <span aria-hidden="true" className="flex h-5 items-center gap-[3px]">
                        {[0, -600, -300].map(delay => (
                            <span
                                key={delay}
                                className="h-3 w-[3px] rounded-full bg-[#1ed760] even:h-4 motion-safe:animate-[equalizer_800ms_ease-in-out_infinite_alternate]"
                                style={{ animationDelay: `${delay}ms` }}
                            />
                        ))}
                    </span>
                    <span className="sr-only">{strings.episodePicker.loading}</span>
                </div>
            )}

            <div
                className="sticky bottom-0 z-20 -mx-4 bg-gradient-to-t from-black via-black to-transparent px-4 pt-4"
                style={{ paddingBottom: 'calc(1rem + env(safe-area-inset-bottom))' }}
            >
                {visibleSelection.length > 1 && (
                    <button
                        className="mx-auto mb-2 block min-h-[44px] rounded-full bg-zinc-900 px-5 text-sm font-semibold text-[#1ed760] hover:bg-zinc-800"
                        aria-haspopup="dialog"
                        onClick={() => setEditingOrder(true)}
                    >
                        {strings.episodeOrder.edit}
                    </button>
                )}
                <button
                    ref={nextButton}
                    onClick={proceed}
                    disabled={visibleSelection.length === 0}
                    className="mx-auto block w-full max-w-md min-h-[44px] rounded-full bg-[#1ed760] py-3 font-semibold text-black transition-colors hover:bg-green-400 disabled:bg-zinc-700 disabled:text-zinc-400"
                >
                    {visibleSelection.length > 0
                        ? strings.episodePicker.nextWithCount(visibleSelection.length)
                        : strings.episodePicker.nextEmpty}
                </button>
            </div>
            {editingOrder && (
                <EpisodeOrderDialog
                    episodes={visibleSelection}
                    onCancel={closeOrder}
                    onSave={saveOrder}
                />
            )}
        </div>
    );
}
