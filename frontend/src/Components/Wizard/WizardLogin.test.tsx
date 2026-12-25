import { StrictMode } from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('axios', () => {
    const mockAxios = {
        post: vi.fn(),
        defaults: { headers: { common: {} } },
        interceptors: { response: { use: vi.fn() } },
        isAxiosError: vi.fn(),
    };
    return { default: mockAxios };
});

vi.mock('./EpisodePickerStep', () => ({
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
