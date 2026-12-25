import { MutableRefObject, useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { EpisodeWithShow, LookbackDays } from '../../Models/EpisodeWithShow';
import { GetMyShows } from '../../Services/GetMyShows';
import { GetShowsEpisodesBatch } from '../../Services/GetShowsEpisodesBatch';
import { HIDE_PLAYED_EPISODES } from '../../featureFlags';
import { strings } from '../../strings';
import { isLoggedOut } from '../../Utils/Login';
import { EpisodeList, EpisodeGroup } from './EpisodeList';

/** Props for {@link EpisodePickerStep}. */
export interface EpisodePickerStepProps {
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
    episodeCache,
    lookbackDays,
    onLookbackChange,
    selectedIds,
    onSelectedIdsChange,
    onEpisodesResolved,
    onNext,
}: EpisodePickerStepProps) {
    const [episodes, setEpisodes] = useState<EpisodeWithShow[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const abortRef = useRef<AbortController | null>(null);
    const currentLookback = useRef(lookbackDays);
    const selection = useRef(selectedIds);
    useEffect(() => { selection.current = selectedIds; }, [selectedIds]);

    const fetchEpisodes = useCallback(
        async (forceFullRefresh: boolean) => {
            abortRef.current?.abort();
            const controller = new AbortController();
            abortRef.current = controller;

            const cached = episodeCache.current ?? readEpisodeCache();
            const display = (all: EpisodeWithShow[]) => {
                const filtered = filterAndSort(all, currentLookback.current);
                setEpisodes(filtered);
                onEpisodesResolved(filtered);
                const available = new Set(filtered.map(ep => ep.id));
                const kept = new Set([...selection.current].filter(id => available.has(id)));
                if (kept.size !== selection.current.size) onSelectedIdsChange(kept);
            };
            setIsLoading(true);
            try {
                if (!forceFullRefresh && cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
                    episodeCache.current = cached;
                    display(cached.episodes);
                    return;
                }

                const library = await GetMyShows({ forceRefresh: true });
                if (controller.signal.aborted) return;
                if (library.status !== 'live') {
                    if (cached) display(cached.episodes);
                    toast.error(cached ? strings.episodePicker.incomplete : strings.episodePicker.fetchFailed);
                    return;
                }

                const shows = library.shows.filter(show => show.total_episodes !== 0);
                const showsById = new Map(shows.map(s => [s.id, s]));
                const counts: Record<string, number> = {};
                for (const show of shows) {
                    if (show.total_episodes !== undefined) counts[show.id] = show.total_episodes;
                }
                const episodesByShow = await GetShowsEpisodesBatch([...showsById.keys()], 5, counts);
                if (controller.signal.aborted) return;

                const previous = new Map<string, EpisodeWithShow[]>();
                for (const ep of cached?.episodes ?? []) {
                    const list = previous.get(ep.showId) ?? [];
                    list.push(ep);
                    previous.set(ep.showId, list);
                }
                const all: EpisodeWithShow[] = [];
                let complete = true;
                for (const [showId, show] of showsById) {
                    const result = episodesByShow[showId];
                    const ok = result?.status === 'ok';
                    if (!ok) complete = false;
                    const items = ok ? result.episodes : previous.get(showId) ?? result?.episodes ?? [];
                    for (const ep of items) {
                        all.push({ ...ep, showId, showName: show.name, showImages: show.images });
                    }
                }

                episodeCache.current = { episodes: all, timestamp: complete ? Date.now() : 0 };
                writeEpisodeCache(episodeCache.current);
                display(all);
                if (!complete) toast.error(strings.episodePicker.incomplete);
            } catch (error) {
                if (controller.signal.aborted) return;
                if (cached) display(cached.episodes);
                console.error('Error fetching episodes:', error);
                toast.error(strings.episodePicker.fetchFailed);
            } finally {
                if (!controller.signal.aborted) {
                    abortRef.current = null;
                    setIsLoading(false);
                }
            }
        },
        [episodeCache, onEpisodesResolved, onSelectedIdsChange],
    );

    useEffect(() => () => {
        abortRef.current?.abort();
        abortRef.current = null;
    }, []);

    useEffect(() => {
        currentLookback.current = lookbackDays;
        // An active refresh covers all dates; filter its result instead of cancelling it.
        if (!abortRef.current) fetchEpisodes(false);
    }, [lookbackDays, fetchEpisodes]);

    const toggleEpisode = (id: string) => {
        const next = new Set(selectedIds);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        onSelectedIdsChange(next);
    };

    const toggleAll = () => {
        if (selectedIds.size === episodes.length) onSelectedIdsChange(new Set());
        else onSelectedIdsChange(new Set(episodes.map(ep => ep.id)));
    };

    const forceRefresh = () => {
        fetchEpisodes(true);
    };

    const grouped = groupByDay(episodes);
    const allSelected = selectedIds.size === episodes.length && episodes.length > 0;
    const canProceed = !isLoading && episodes.some(ep => selectedIds.has(ep.id));

    return (
        <div className="flex w-full max-w-md flex-col gap-4 pb-32">
            <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                    <label htmlFor="lookback-days" className="sr-only">
                        {strings.episodePicker.prompt}
                    </label>
                    <select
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
                        aria-label={strings.episodePicker.refreshTitle}
                        title={strings.episodePicker.refreshTitle}
                        className="inline-flex h-11 w-11 items-center justify-center rounded-full text-zinc-400 transition-colors hover:text-white"
                    >
                        <svg
                            aria-hidden="true"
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
                {episodes.length > 0 && (
                    <button
                        onClick={toggleAll}
                        className="min-h-[44px] rounded-md px-3 py-2 text-sm text-[#1ed760] transition-colors hover:text-green-300"
                    >
                        {allSelected ? strings.episodePicker.deselectAll : strings.episodePicker.selectAll}
                    </button>
                )}
            </div>

            <p className="text-sm text-zinc-400">{strings.episodePicker.prompt}</p>

            {isLoading ? (
                <div
                    role="status"
                    aria-live="polite"
                    aria-busy="true"
                    className="flex flex-col gap-3"
                >
                    <span className="sr-only">{strings.episodePicker.prompt}</span>
                    {[1, 2, 3, 4].map(i => (
                        <div key={i} className="h-20 w-full animate-pulse rounded-lg bg-zinc-800 motion-reduce:animate-none" aria-hidden="true" />
                    ))}
                </div>
            ) : (
                <EpisodeList
                    groupedEpisodes={grouped}
                    checkedIds={selectedIds}
                    onToggleEpisode={toggleEpisode}
                    lookbackDays={lookbackDays}
                    onWidenLookback={
                        lookbackDays < 7 ? () => onLookbackChange((lookbackDays === 1 ? 3 : 7) as LookbackDays) : undefined
                    }
                />
            )}

            <div
                className="fixed inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black via-black to-transparent px-4 pt-4"
                style={{ paddingBottom: 'calc(1rem + env(safe-area-inset-bottom))' }}
            >
                <button
                    onClick={onNext}
                    disabled={!canProceed}
                    className="mx-auto block w-full max-w-md min-h-[44px] rounded-full bg-[#1ed760] py-3 font-semibold text-black transition-colors hover:bg-green-400 disabled:bg-zinc-700 disabled:text-zinc-400"
                >
                    {canProceed
                        ? strings.episodePicker.nextWithCount(selectedIds.size)
                        : strings.episodePicker.nextEmpty}
                </button>
            </div>
        </div>
    );
}
