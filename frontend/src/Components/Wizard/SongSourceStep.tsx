import { useEffect, useRef, useState } from 'react';
import { PlaylistInfo } from '../../Models/PlaylistInfo';
import { GetPlaylistInfo } from '../../Services/GetPlaylistInfo';
import { GetPlaylistIdFromUrl } from '../../Utils/GetPlaylistIdFromUrl';
import { ValidatePlaylistUrl } from '../../Utils/ValidatePlaylistUrl';
import { strings } from '../../strings';
import { spotifyLink } from '../../Utils/spotifyLink';
import { SpotifyAttribution } from './SpotifyAttribution';
import { SpotifyContentLink } from './SpotifyContentLink';

/** Kinds of song source the wizard supports. */
export type SongSource =
    | { kind: 'my-songs' }
    | { kind: 'playlist'; url: string; info?: PlaylistInfo };

/** Props for {@link SongSourceStep}. */
export interface SongSourceStepProps {
    source: SongSource;
    onSourceChange: (source: SongSource) => void;
    songsPerEpisode: number;
    onSongsPerEpisodeChange: (n: number) => void;
    randomize: boolean;
    onRandomizeChange: (v: boolean) => void;
    episodesCount: number;
    onBack: () => void;
    onPlayNow: () => void;
    isBusy?: boolean;
}

/**
 * Wizard Step 2 — pick songs.
 *
 * Radio between "My songs" (random slice of Saved Tracks) and
 * "Playlist URL". Validates the pasted URL on change and fetches
 * playlist metadata via `GetPlaylistInfo`. A collapsed "Fine-tune"
 * disclosure exposes the songs-per-episode slider and randomize
 * checkbox.
 */
export function SongSourceStep({
    source,
    onSourceChange,
    songsPerEpisode,
    onSongsPerEpisodeChange,
    randomize,
    onRandomizeChange,
    episodesCount,
    onBack,
    onPlayNow,
    isBusy,
}: SongSourceStepProps) {
    const [urlInput, setUrlInput] = useState(source.kind === 'playlist' ? source.url : '');
    const [isLoading, setIsLoading] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [fineTuneOpen, setFineTuneOpen] = useState(false);
    const debounceRef = useRef<number | null>(null);

    useEffect(() => {
        if (source.kind !== 'playlist') return;
        if (debounceRef.current) window.clearTimeout(debounceRef.current);
        const url = urlInput.trim();
        if (url === '') {
            onSourceChange({ kind: 'playlist', url: '' });
            setLoadError(null);
            setIsLoading(false);
            return;
        }
        if (!ValidatePlaylistUrl(url)) {
            onSourceChange({ kind: 'playlist', url });
            setLoadError(strings.songSource.invalidUrl);
            setIsLoading(false);
            return;
        }

        let cancelled = false;
        setIsLoading(true);
        setLoadError(null);
        debounceRef.current = window.setTimeout(async () => {
            const id = GetPlaylistIdFromUrl(url);
            const info = await GetPlaylistInfo(id);
            if (cancelled) return;
            setIsLoading(false);
            if (!info) {
                setLoadError(strings.songSource.playlistLoadFailed);
                onSourceChange({ kind: 'playlist', url });
                return;
            }
            onSourceChange({ kind: 'playlist', url, info });
        }, 400);

        return () => {
            cancelled = true;
            if (debounceRef.current) window.clearTimeout(debounceRef.current);
        };
        // We intentionally exclude onSourceChange to avoid re-fetching on every parent render.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [urlInput, source.kind]);

    const neededSongs = episodesCount * songsPerEpisode;
    const playlistTrackTotal = source.kind === 'playlist' ? source.info?.tracks?.total ?? 0 : undefined;

    const playDisabled =
        isBusy ||
        (source.kind === 'playlist' && (isLoading || !source.info || !source.url));

    return (
        <div className="flex w-full max-w-md flex-col gap-4 pb-32">
            <p className="text-sm text-zinc-400">{strings.songSource.prompt}</p>

            <fieldset className="flex flex-col gap-2 rounded-lg bg-zinc-900 p-3">
                <legend className="sr-only">{strings.songSource.sourceLegend}</legend>
                <label className={`flex min-h-[44px] items-center gap-3 rounded-lg border p-2 ${
                    source.kind === 'my-songs' ? 'border-[#1ed760] bg-green-950/30' : 'border-transparent'
                }`}>
                    <input
                        type="radio"
                        name="song-source"
                        checked={source.kind === 'my-songs'}
                        onChange={() => onSourceChange({ kind: 'my-songs' })}
                        className="h-5 w-5 accent-[#1ed760]"
                    />
                    <span className="text-base text-white sm:text-sm">{strings.songSource.mySongsLabel}</span>
                    <span className="text-xs text-zinc-400">{strings.songSource.mySongsHint}</span>
                </label>
                <label className={`flex min-h-[44px] items-center gap-3 rounded-lg border p-2 ${
                    source.kind === 'playlist' ? 'border-[#1ed760] bg-green-950/30' : 'border-transparent'
                }`}>
                    <input
                        type="radio"
                        name="song-source"
                        checked={source.kind === 'playlist'}
                        onChange={() => onSourceChange({ kind: 'playlist', url: urlInput })}
                        className="h-5 w-5 accent-[#1ed760]"
                    />
                    <span className="text-base text-white sm:text-sm">{strings.songSource.playlistLabel}</span>
                </label>

                {source.kind === 'playlist' && (
                    <div className="mt-2 flex flex-col gap-2">
                        <label htmlFor="playlist-url" className="sr-only">
                            {strings.songSource.playlistLabel}
                        </label>
                        <input
                            id="playlist-url"
                            type="url"
                            inputMode="url"
                            autoComplete="off"
                            autoCorrect="off"
                            autoCapitalize="off"
                            spellCheck={false}
                            value={urlInput}
                            onChange={e => setUrlInput(e.target.value)}
                            placeholder={strings.songSource.playlistPlaceholder}
                            aria-invalid={!!loadError}
                            aria-describedby={loadError ? 'playlist-url-error' : undefined}
                            className="rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 text-base text-white placeholder-zinc-500 focus:border-green-500 focus:outline-none"
                        />
                        {isLoading && (
                            <p role="status" aria-live="polite" className="text-xs text-zinc-400">
                                {strings.songSource.loadingPlaylist}
                            </p>
                        )}
                        {loadError && (
                            <p id="playlist-url-error" role="alert" className="text-xs text-red-400">
                                {loadError}
                            </p>
                        )}
                        {source.info && !isLoading && !loadError && (
                            <SpotifyAttribution label={strings.spotifyAttribution.playlist} context={strings.spotifyAttribution.playlistContext}>
                                <div className="rounded-lg bg-zinc-800 p-3">
                                    <SpotifyContentLink
                                        href={spotifyLink('playlist', GetPlaylistIdFromUrl(source.url))}
                                        className="break-words text-sm font-medium text-white"
                                    >
                                        {source.info.name}
                                    </SpotifyContentLink>
                                    <p className="text-xs text-zinc-300">
                                        {strings.songSource.playlistTrackCount(source.info.tracks?.total ?? 0)}
                                    </p>
                                </div>
                            </SpotifyAttribution>
                        )}
                    </div>
                )}
            </fieldset>

            <div className="rounded-lg bg-zinc-900">
                <button
                    onClick={() => setFineTuneOpen(v => !v)}
                    className="flex min-h-[44px] w-full items-center justify-between p-3 text-sm text-zinc-300 hover:text-white"
                    aria-expanded={fineTuneOpen}
                    aria-controls="fine-tune-panel"
                >
                    <span>{strings.songSource.fineTune}</span>
                    <span aria-hidden className={`transition-transform motion-reduce:transition-none ${fineTuneOpen ? 'rotate-90' : ''}`}>
                        ›
                    </span>
                </button>
                {fineTuneOpen && (
                    <div id="fine-tune-panel" className="flex flex-col gap-4 p-3 pt-0">
                        <div>
                            <label htmlFor="songs-per-ep" className="text-sm text-white">
                                {strings.songSource.songsPerEpisodeLabel(songsPerEpisode)}
                            </label>
                            <input
                                id="songs-per-ep"
                                type="range"
                                min={1}
                                max={5}
                                step={1}
                                value={songsPerEpisode}
                                onChange={e => onSongsPerEpisodeChange(Number(e.target.value))}
                                aria-valuetext={`${songsPerEpisode} song${songsPerEpisode === 1 ? '' : 's'} per episode`}
                                className="mt-2 h-2 w-full cursor-pointer appearance-none rounded-lg bg-zinc-700 accent-[#1ed760]"
                                style={{
                                    background: `linear-gradient(to right, #1ed760 ${(songsPerEpisode - 1) * 25}%, #3f3f46 ${(songsPerEpisode - 1) * 25}%)`,
                                }}
                            />
                        </div>
                        <label className="flex min-h-[44px] items-center gap-2 text-sm text-white">
                            <input
                                type="checkbox"
                                checked={randomize}
                                onChange={e => onRandomizeChange(e.target.checked)}
                                className="h-5 w-5 accent-[#1ed760]"
                            />
                            {strings.songSource.randomizeLabel}
                        </label>
                    </div>
                )}
            </div>

            {source.kind === 'playlist' && playlistTrackTotal !== undefined && playlistTrackTotal < neededSongs && playlistTrackTotal > 0 && (
                <p className="rounded-lg bg-yellow-950/50 p-3 text-xs text-yellow-200">
                    {strings.songSource.playlistShortWarning(playlistTrackTotal, neededSongs)}
                </p>
            )}

            <div
                className="fixed inset-x-0 bottom-0 z-20 flex flex-col gap-2 bg-gradient-to-t from-black via-black to-transparent px-4 pt-4"
                style={{ paddingBottom: 'calc(1rem + env(safe-area-inset-bottom))' }}
            >
                <button
                    onClick={onPlayNow}
                    disabled={playDisabled}
                    className="mx-auto block w-full max-w-md min-h-[44px] rounded-full bg-[#1ed760] py-3 font-semibold text-black transition-colors hover:bg-green-400 disabled:bg-zinc-700 disabled:text-zinc-400"
                >
                    {strings.songSource.playNow}
                </button>
                <button
                    onClick={onBack}
                    className="mx-auto block w-full max-w-md min-h-[44px] py-2 text-sm text-[#1ed760] hover:text-green-300"
                >
                    {strings.songSource.backToEpisodes}
                </button>
            </div>
        </div>
    );
}
