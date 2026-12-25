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
    onToggle: (id: string) => void;
}

/**
 * Single row in the Step 1 episode picker: show art + episode title +
 * show name + duration + checkbox.
 */
export function EpisodeCard({ episode, isChecked, onToggle }: EpisodeCardProps) {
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
                <input
                    type="checkbox"
                    checked={isChecked}
                    onChange={() => onToggle(episode.id)}
                    aria-label={strings.episodePicker.selectEpisode(episode.name)}
                    className="h-5 w-5 shrink-0 accent-[#1ed760]"
                />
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
