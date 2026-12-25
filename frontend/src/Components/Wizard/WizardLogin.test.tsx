import { StrictMode } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import packageJson from '../../../package.json';

vi.mock('axios', () => {
    const mockAxios = {
        post: vi.fn(),
        put: vi.fn(),
        defaults: { headers: { common: {} } },
        interceptors: { response: { use: vi.fn() } },
        isAxiosError: vi.fn(),
    };
    return { default: mockAxios };
});

vi.mock('./EpisodePickerStep', () => ({
    EPISODE_CACHE_KEY: 'wizard_episode_cache_v2',
    EpisodePickerStep: () => <div>Episode picker ready</div>,
}));

beforeEach(() => {
    vi.stubEnv('VITE_SPOTIFY_CLIENT_ID', 'test-client');
    vi.stubEnv('VITE_SPOTIFY_AUTH_URL', 'https://accounts.spotify.com/authorize');
});

afterEach(() => {
    cleanup();
    localStorage.clear();
    window.history.replaceState({}, '', '/');
    vi.unstubAllEnvs();
});

it('shows the title and explains what logging in lets visitors do', async () => {
    const { default: App } = await import('../../App');

    render(<BrowserRouter><App /></BrowserRouter>);

    const button = await screen.findByRole('button', { name: 'Log in with Spotify' });
    const prompt = screen.getByText('Connect Spotify to choose podcasts and songs, then play your mix.');

    expect(screen.getByRole('heading', { level: 1, name: 'QueueTunes' })).toBeInTheDocument();
    expect(screen.getByText('Your podcasts. Your songs. Your mix.')).toBeInTheDocument();
    expect(prompt.nextElementSibling).toBe(button);
    expect(screen.queryByRole('button', { name: 'Log out' })).not.toBeInTheDocument();
});

it('enters the wizard after a single callback exchange under Strict Mode', async () => {
    localStorage.setItem('code_verifier', 'test-verifier');
    window.history.replaceState({}, '', '/?code=test-code');
    const axios = (await import('axios')).default;
    let resolveExchange: (value: unknown) => void = () => {};
    vi.mocked(axios.post).mockImplementationOnce(() => new Promise(resolve => {
        resolveExchange = resolve;
    }));
    const { default: App } = await import('../../App');

    render(<StrictMode><BrowserRouter><App /></BrowserRouter></StrictMode>);
    await waitFor(() => expect(axios.post).toHaveBeenCalledTimes(1));
    resolveExchange({
        data: { access_token: 'test-token', token_type: 'Bearer', expires_in: 3600, refresh_token: 'test-refresh' },
    });

    expect(await screen.findByText('Episode picker ready')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'QueueTunes' })).toBeInTheDocument();
    expect(screen.getByText('Your podcasts. Your songs. Your mix.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Log in with Spotify' })).not.toBeInTheDocument();
    expect(axios.post).toHaveBeenCalledTimes(1);
});

it.each([42, 43])('increments the patch version for deployment run %i', async (runNumber) => {
    vi.stubEnv('VITE_RELEASE_NUMBER', String(runNumber));
    localStorage.setItem('access_token', JSON.stringify({ value: 'token', expiry: Date.now() + 60000 }));
    const { default: App } = await import('../../App');
    const [major, minor, patch] = packageJson.version.split('.');

    render(<BrowserRouter><App /></BrowserRouter>);
    expect(await screen.findByText(`v${major}.${minor}.${Number(patch) + runNumber}`)).toBeInTheDocument();
});

it('shows the package version without a build number locally', async () => {
    vi.stubEnv('VITE_RELEASE_NUMBER', '');
    localStorage.setItem('access_token', JSON.stringify({ value: 'token', expiry: Date.now() + 60000 }));
    const { default: App } = await import('../../App');

    render(<BrowserRouter><App /></BrowserRouter>);
    expect(await screen.findByText(`v${packageJson.version}`)).toBeInTheDocument();
});

it('logs out from the header, clears account data and preserves preferences', async () => {
    vi.stubEnv('VITE_SPOTIFY_CLIENT_ID', 'test-client');
    vi.stubEnv('VITE_SPOTIFY_AUTH_URL', 'https://accounts.spotify.com/authorize');
    localStorage.setItem('access_token', JSON.stringify({ value: 'token', expiry: Date.now() + 60000 }));
    localStorage.setItem('refresh_token', 'refresh');
    localStorage.setItem('quick_queue_my_shows_cache_v1', 'shows');
    localStorage.setItem('wizard_episode_cache_v2', 'episodes');
    localStorage.setItem('wizard_lookback_days', '7');
    localStorage.setItem('wizard_seen_replace_warning', '1');
    localStorage.setItem('wizard_last_play_signature', '{"at":123}');
    const { default: App } = await import('../../App');

    render(<BrowserRouter><App /></BrowserRouter>);
    await screen.findByText('Episode picker ready');
    const logout = screen.getByRole('button', { name: 'Log out' });
    expect(logout.closest('header')).not.toBeNull();
    fireEvent.click(logout);

    expect(await screen.findByRole('button', { name: 'Log in with Spotify' })).toBeInTheDocument();
    expect(localStorage.getItem('access_token')).toBeNull();
    expect(localStorage.getItem('refresh_token')).toBeNull();
    expect(localStorage.getItem('quick_queue_my_shows_cache_v1')).toBeNull();
    expect(localStorage.getItem('wizard_episode_cache_v2')).toBeNull();
    expect(localStorage.getItem('wizard_lookback_days')).toBe('7');
    expect(localStorage.getItem('wizard_seen_replace_warning')).toBe('1');
    expect(localStorage.getItem('wizard_last_play_signature')).toBe('{"at":123}');
    const axios = (await import('axios')).default;
    expect(axios.put).not.toHaveBeenCalled();
});
