import { EpisodeWithShow } from '../../Models/EpisodeWithShow';
import { strings } from '../../strings';
import { spotifyLink } from '../../Utils/spotifyLink';
import { SpotifyContentLink } from './SpotifyContentLink';

/**
 * Convert Spotify's milliseconds duration into a compact "Xh Ym" string.
 * @param ms - Duration in milliseconds.
 * @returns e.g. `"42 min"`, `"1 hr 5 min"`.
 */
const formatDuration = (ms: number): string => {
    const minutes = Math.round(ms / 60000);
    if (minutes < 60) return `${minutes} min`;
    const hours = Math.floor(minutes / 60);
    const remainingMins = minutes % 60;
    return `${hours} hr ${remainingMins} min`;
};

/** Props for {@link EpisodeCard}. */
export interface EpisodeCardProps {
    episode: EpisodeWithShow;
    isChecked: boolean;
    position?: number;
    total?: number;
    onToggle: (id: string) => void;
}

/**
 * Single row in the Step 1 episode picker: show art + episode title +
 * show name + duration + checkbox.
 */
export function EpisodeCard({ episode, isChecked, position, total, onToggle }: EpisodeCardProps) {
    const smallestShowImg = episode.showImages?.[episode.showImages.length - 1]?.url;
    const smallestEpImg = episode.images?.[episode.images.length - 1]?.url;
    const episodeUrl = spotifyLink('episode', episode.id);
    const showUrl = spotifyLink('show', episode.showId);
    const imageUrl = smallestShowImg || smallestEpImg;
    return (
        <li className="list-none" data-episode-id={episode.id}>
            <div
                onClick={event => {
                    if (event.target instanceof Element && !event.target.closest('a, input')) {
                        onToggle(episode.id);
                    }
                }}
                className={`flex min-h-[56px] cursor-pointer items-center gap-3 rounded-lg border p-3 transition-colors ${
                    isChecked ? 'border-[#1ed760] bg-green-950/30' : 'border-transparent bg-zinc-800'
                }`}
            >
                <span className="grid shrink-0 place-items-center">
                    <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => onToggle(episode.id)}
                        aria-label={strings.episodePicker.selectEpisode(episode.name)}
                        aria-describedby={position ? `position-${episode.id}` : undefined}
                        className={`col-start-1 row-start-1 h-6 w-full min-w-6 cursor-pointer accent-[#1ed760] ${
                            position ? 'appearance-none rounded bg-[#1ed760]' : ''
                        }`}
                    />
                    {position && total && (
                        <>
                            <span aria-hidden="true" className="pointer-events-none col-start-1 row-start-1 px-1 text-xs font-bold tabular-nums text-black">
                                {position}
                            </span>
                            <span id={`position-${episode.id}`} className="sr-only">{strings.episodeOrder.position(position, total)}</span>
                        </>
                    )}
                </span>
                {imageUrl && (
                    <SpotifyContentLink
                        href={smallestShowImg ? showUrl : episodeUrl}
                        ariaLabel={strings.episodePicker.openOnSpotify(smallestShowImg ? episode.showName : episode.name)}
                        className="shrink-0"
                    >
                        <img src={imageUrl} alt="" className="h-12 w-12 rounded object-contain lg:rounded-lg" />
                    </SpotifyContentLink>
                )}
                <div className="flex min-w-0 flex-col items-start">
                    <SpotifyContentLink
                        href={episodeUrl}
                        className={`break-words text-sm font-medium ${isChecked ? 'text-white' : 'text-zinc-300'}`}
                    >
                        {episode.name}
                    </SpotifyContentLink>
                    <span className="text-xs text-zinc-300">
                        <SpotifyContentLink href={showUrl} className="break-words">
                            {episode.showName}
                        </SpotifyContentLink>
                        {' · '}{formatDuration(episode.duration_ms)}
                    </span>
                </div>
            </div>
        </li>
    );
}
