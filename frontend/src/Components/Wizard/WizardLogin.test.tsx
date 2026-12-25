import { StrictMode } from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';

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

afterEach(() => {
    cleanup();
    localStorage.clear();
    window.history.replaceState({}, '', '/');
    vi.unstubAllEnvs();
});

it('enters the wizard after a single callback exchange under Strict Mode', async () => {
    vi.stubEnv('VITE_SPOTIFY_CLIENT_ID', 'test-client');
    vi.stubEnv('VITE_SPOTIFY_AUTH_URL', 'https://accounts.spotify.com/authorize');
    localStorage.setItem('code_verifier', 'test-verifier');
    window.history.replaceState({}, '', '/?code=test-code');
    const axios = (await import('axios')).default;
    let resolveExchange: (value: unknown) => void = () => {};
    vi.mocked(axios.post).mockImplementationOnce(() => new Promise(resolve => {
        resolveExchange = resolve;
    }));
    const { Wizard } = await import('./Wizard');

    render(<StrictMode><BrowserRouter><Wizard /></BrowserRouter></StrictMode>);
    await waitFor(() => expect(axios.post).toHaveBeenCalledTimes(1));
    resolveExchange({
        data: { access_token: 'test-token', token_type: 'Bearer', expires_in: 3600, refresh_token: 'test-refresh' },
    });

    expect(await screen.findByText('Episode picker ready')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Log in with Spotify' })).not.toBeInTheDocument();
    expect(axios.post).toHaveBeenCalledTimes(1);
});
