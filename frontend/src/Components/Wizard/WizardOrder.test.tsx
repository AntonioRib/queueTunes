import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { PlayUris } from '../../Services/PlayUris';
import { EPISODE_CACHE_KEY } from './EpisodePickerStep';
import { SEEN_REPLACE_WARNING_KEY } from './PlayNowConfirm';
import { Wizard } from './Wizard';

vi.mock('../../Utils/Login', () => ({ getToken: async () => ['test', true], isLoggedOut: () => false }));
vi.mock('../../Services/GetAvailableDevices', () => ({ GetAvailableDevices: async () => [{ is_active: true }] }));
vi.mock('../../Services/PlayUris', () => ({ PlayUris: vi.fn().mockResolvedValue(true) }));
vi.mock('../../Services/GetMySongsRandom', () => ({
    GetMySongsRandom: async () => ({
        tracks: ['one', 'two'].map(id => ({ id, name: id, uri: `spotify:track:${id}`, artists: [] })),
        total: 2,
    }),
}));

afterEach(() => {
    cleanup();
    localStorage.clear();
});

it('keeps tap order through Back, playback and the summary until Start over', async () => {
    const episodes = ['A', 'B', 'C'].map((id, i) => ({
        id, name: id, showId: 'show', showName: 'Show', images: [], showImages: [],
        uri: `spotify:episode:${id}`, duration_ms: 60000, release_date: new Date(Date.now() - i * 3600000).toISOString(),
    }));
    localStorage.setItem(EPISODE_CACHE_KEY, JSON.stringify({ timestamp: Date.now(), episodes }));
    localStorage.setItem(SEEN_REPLACE_WARNING_KEY, '1');
    render(<MemoryRouter><Wizard /></MemoryRouter>);
    fireEvent.click(await screen.findByLabelText('Select A'));
    fireEvent.click(screen.getByLabelText('Select C'));
    fireEvent.click(screen.getByText('Edit order'));
    fireEvent.click(screen.getByLabelText('Move C to top'));
    fireEvent.click(screen.getByText('Done'));
    fireEvent.click(screen.getByText(/^Next/));
    fireEvent.click(screen.getByText(/Back to episodes/));
    expect(screen.getByLabelText('Select C')).toHaveAccessibleDescription('Plays 1 of 2');
    fireEvent.click(screen.getByText(/^Next/));
    fireEvent.click(screen.getByRole('button', { name: /fine.tune/i }));
    fireEvent.change(screen.getByRole('slider'), { target: { value: '1' } });
    fireEvent.click(screen.getByLabelText('Randomize song order'));
    fireEvent.click(screen.getByRole('button', { name: /Play now/ }));
    const reset = await screen.findByText('Start over');
    expect(PlayUris).toHaveBeenCalledWith([
        'spotify:episode:C', 'spotify:track:one', 'spotify:episode:A', 'spotify:track:two',
    ], expect.anything());
    const rows = screen.getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('Episode: C');
    expect(rows[2]).toHaveTextContent('Episode: A');
    fireEvent.click(reset);
    expect(screen.getByLabelText('Select C')).not.toBeChecked();
});
