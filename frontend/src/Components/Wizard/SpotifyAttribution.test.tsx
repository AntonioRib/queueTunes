import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EpisodeWithShow } from '../../Models/EpisodeWithShow';
import { PlaylistInfo } from '../../Models/PlaylistInfo';
import { SpotifyTrack } from '../../Models/SpotifyTrack';
import { GetPlaylistInfo } from '../../Services/GetPlaylistInfo';
import { EpisodeList } from './EpisodeList';
import { NowPlayingSummary } from './NowPlayingSummary';
import { SongSource, SongSourceStep } from './SongSourceStep';

vi.mock('../../Services/GetPlaylistInfo', () => ({ GetPlaylistInfo: vi.fn() }));
afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

const episode: EpisodeWithShow = {
    id: 'episode1',
    uri: 'spotify:episode:episode1',
    name: 'An episode',
    showId: 'show1',
    showName: 'A show',
    showImages: [{ url: 'https://example.com/show.jpg', height: 100, width: 100 }],
    images: [],
    duration_ms: 60000,
    release_date: '2026-01-01',
};

const song: SpotifyTrack = {
    id: 'track1',
    uri: 'spotify:track:track1',
    name: 'A song',
    artists: [{ name: 'An artist', uri: 'spotify:artist:artist1' }, { name: 'Another artist' }],
};

describe('Spotify content attribution', () => {
    it('links episodes, show artwork and show names without changing episode selection', () => {
        const onToggleEpisode = vi.fn();
        render(<EpisodeList groupedEpisodes={[{ day: 'Today', episodes: [episode] }]} checkedIds={new Set()} onToggleEpisode={onToggleEpisode} lookbackDays={1} />);

        expect(screen.getByAltText('Spotify')).toBeInTheDocument();
        const episodeLink = screen.getByRole('link', { name: 'An episode' });
        expect(episodeLink).toHaveAttribute('href', 'https://open.spotify.com/episode/episode1');
        expect(screen.getByRole('link', { name: 'A show' })).toHaveAttribute('href', 'https://open.spotify.com/show/show1');
        expect(screen.getByAltText('').closest('a')).toHaveAttribute('href', 'https://open.spotify.com/show/show1');
        episodeLink.addEventListener('click', event => event.preventDefault());
        fireEvent.click(episodeLink);
        expect(onToggleEpisode).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('checkbox', { name: 'Select An episode' }));
        expect(onToggleEpisode).toHaveBeenCalledWith('episode1');
        fireEvent.click(screen.getByText('1 min', { exact: false }));
        expect(onToggleEpisode).toHaveBeenCalledTimes(2);
    });

    it('keeps attribution with each content area', () => {
        render(<EpisodeList groupedEpisodes={[{ day: 'Today', episodes: [episode] }]} checkedIds={new Set()} onToggleEpisode={vi.fn()} lookbackDays={1} />);
        const region = screen.getByRole('region', { name: 'Spotify episodes' });
        const logo = within(region).getByAltText('Spotify');
        const context = within(region).getByText('Your library');
        expect(context.compareDocumentPosition(logo) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('does not render broken episode or show links and reports unavailable destinations', () => {
        const log = vi.spyOn(console, 'error').mockImplementation(() => {});
        render(<EpisodeList groupedEpisodes={[{ day: 'Today', episodes: [{ ...episode, id: 'invalid/id', showId: '' }] }]} checkedIds={new Set()} onToggleEpisode={vi.fn()} lookbackDays={1} />);
        expect(screen.queryByRole('link', { name: 'An episode' })).not.toBeInTheDocument();
        expect(screen.queryByRole('link', { name: 'A show' })).not.toBeInTheDocument();
        expect(screen.getByText('An episode')).toBeInTheDocument();
        expect(screen.getByText('A show')).toBeInTheDocument();
        expect(document.querySelector('a:not([href])')).not.toBeInTheDocument();
        expect(log).toHaveBeenCalled();
    });

    it('supports keyboard selection and a keyboard-accessible artwork link', async () => {
        const user = userEvent.setup();
        const onToggleEpisode = vi.fn();
        render(<EpisodeList groupedEpisodes={[{ day: 'Today', episodes: [episode] }]} checkedIds={new Set()} onToggleEpisode={onToggleEpisode} lookbackDays={1} />);
        const checkbox = screen.getByRole('checkbox', { name: 'Select An episode' });
        checkbox.focus();
        await user.keyboard('[Space]');
        expect(onToggleEpisode).toHaveBeenCalledWith('episode1');
        expect(screen.getByRole('link', { name: 'Open A show on Spotify' })).toHaveAttribute('href', 'https://open.spotify.com/show/show1');
    });

    it('links episode artwork to the episode when show artwork is unavailable', () => {
        const onToggleEpisode = vi.fn();
        const episodeWithArtwork = {
            ...episode,
            showImages: [],
            images: [{ url: 'https://example.com/episode.jpg', height: 100, width: 100 }],
        };
        render(<EpisodeList groupedEpisodes={[{ day: 'Today', episodes: [episodeWithArtwork] }]} checkedIds={new Set()} onToggleEpisode={onToggleEpisode} lookbackDays={1} />);
        const artworkLink = screen.getByRole('link', { name: 'Open An episode on Spotify' });
        expect(artworkLink).toHaveAttribute('href', 'https://open.spotify.com/episode/episode1');
        artworkLink.addEventListener('click', event => event.preventDefault());
        fireEvent.click(artworkLink);
        expect(onToggleEpisode).not.toHaveBeenCalled();
    });

    it('links queued episodes, songs and available artists to their Spotify pages', () => {
        render(<NowPlayingSummary episodes={[episode]} songs={[song]} songsPerEpisode={1} onStartOver={vi.fn()} />);

        expect(screen.getByAltText('Spotify')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'An episode' })).toHaveAttribute('href', 'https://open.spotify.com/episode/episode1');
        expect(screen.getByRole('link', { name: 'A show' })).toHaveAttribute('href', 'https://open.spotify.com/show/show1');
        expect(screen.getByRole('link', { name: 'A song' })).toHaveAttribute('href', 'https://open.spotify.com/track/track1');
        expect(screen.getByRole('link', { name: 'An artist' })).toHaveAttribute('href', 'https://open.spotify.com/artist/artist1');
        expect(screen.getByText('Another artist', { exact: false })).toBeInTheDocument();
        expect(screen.queryByRole('link', { name: 'Another artist' })).not.toBeInTheDocument();
        const region = screen.getByRole('region', { name: 'Spotify queue' });
        expect(within(region).getByAltText('Spotify')).toBeInTheDocument();
        expect(within(region).getByText('Now playing')).toBeInTheDocument();
    });

    it('does not fall back to an invalid track when artist and track links are unavailable', () => {
        const log = vi.spyOn(console, 'error').mockImplementation(() => {});
        render(<NowPlayingSummary episodes={[episode]} songs={[{ ...song, id: 'bad/id', artists: [{ name: 'Unknown artist' }] }]} songsPerEpisode={1} onStartOver={vi.fn()} />);
        expect(screen.queryByRole('link', { name: 'A song' })).not.toBeInTheDocument();
        expect(screen.queryByRole('link', { name: 'Unknown artist' })).not.toBeInTheDocument();
        expect(screen.getByText('Unknown artist')).toBeInTheDocument();
        expect(log).toHaveBeenCalled();
    });

    it('links loaded playlist metadata to the playlist and displays the logo', async () => {
        const info = { name: 'My playlist', tracks: { total: 3 } };
        vi.mocked(GetPlaylistInfo).mockResolvedValue(info);
        render(<SongSourceStep source={{ kind: 'playlist', url: 'https://open.spotify.com/playlist/list1', info }} onSourceChange={vi.fn()} songsPerEpisode={1} onSongsPerEpisodeChange={vi.fn()} randomize={false} onRandomizeChange={vi.fn()} episodesCount={1} onBack={vi.fn()} onPlayNow={vi.fn()} />);

        await waitFor(() => expect(screen.getByRole('link', { name: 'My playlist' })).toHaveAttribute('href', 'https://open.spotify.com/playlist/list1'));
        expect(screen.getByAltText('Spotify')).toBeInTheDocument();
        const region = screen.getByRole('region', { name: 'Spotify playlist preview' });
        expect(within(region).getByAltText('Spotify')).toBeInTheDocument();
        expect(within(region).getByText('Song source')).toBeInTheDocument();
    });

    it('updates the playlist preview when an older request finishes after a newer URL', async () => {
        let resolveFirst: (info: PlaylistInfo) => void = () => {};
        const firstResponse = new Promise<PlaylistInfo>(resolve => { resolveFirst = resolve; });
        vi.mocked(GetPlaylistInfo).mockReset().mockImplementation(id =>
            id === 'list1'
                ? firstResponse
                : Promise.resolve({ name: 'New playlist', tracks: { total: 4 } }),
        );
        function Harness() {
            const [source, setSource] = useState<SongSource>({ kind: 'playlist', url: '' });
            return <SongSourceStep source={source} onSourceChange={setSource} songsPerEpisode={1} onSongsPerEpisodeChange={vi.fn()} randomize={false} onRandomizeChange={vi.fn()} episodesCount={1} onBack={vi.fn()} onPlayNow={vi.fn()} />;
        }
        render(<Harness />);
        const input = screen.getByPlaceholderText('https://open.spotify.com/playlist/…');
        fireEvent.change(input, { target: { value: 'https://open.spotify.com/playlist/list1' } });
        await waitFor(() => expect(GetPlaylistInfo).toHaveBeenCalledWith('list1'));
        fireEvent.change(input, { target: { value: 'https://open.spotify.com/playlist/list2' } });

        const link = await screen.findByRole('link', { name: 'New playlist' });
        expect(link).toHaveAttribute('href', 'https://open.spotify.com/playlist/list2');
        await act(async () => { resolveFirst({ name: 'Old playlist', tracks: { total: 2 } }); await firstResponse; });
        expect(screen.queryByRole('link', { name: 'Old playlist' })).not.toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'New playlist' })).toHaveAttribute('href', 'https://open.spotify.com/playlist/list2');
    });
});
