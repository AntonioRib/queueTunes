import Axios from 'axios';
import axios from 'axios';
import toast from 'react-hot-toast';
import { getFromLocalStorageWithExpiry, setLocalStorageWithExpiry } from './LocalStorage';
import { base64encode, generateRandomString, sha256 } from './Crypto';
import { HIDE_PLAYED_EPISODES } from '../featureFlags';
import { accountsUrl } from '../config/endpoints';
import { strings } from '../strings';

const client_id = import.meta.env.VITE_SPOTIFY_CLIENT_ID;
/**
 * Redirect URI configured for the Spotify app. Must match one of the
 * Redirect URIs registered on the Spotify Developer Dashboard. Falls
 * back to `window.location.origin` at runtime if unset.
 */
const redirect_uri_env = import.meta.env.VITE_SPOTIFY_REDIRECT_URL;
const auth_uri = import.meta.env.VITE_SPOTIFY_AUTH_URL;
const authUrl = new URL(auth_uri);

/** Resolve the redirect URI to send Spotify. Env value if set, else runtime origin. */
export const resolveRedirectUri = (): string => redirect_uri_env || window.location.origin;

const SCOPES = [
    'user-read-currently-playing',
    'user-read-playback-state',
    'user-modify-playback-state',
    'user-library-read',
    ...(HIDE_PLAYED_EPISODES ? ['user-read-playback-position'] : []),
];

let pendingCodeExchange: { code: string; promise: Promise<string | null> } | null = null;
let authGeneration = 0;
let loggedOut = false;

export const logInWithSpotify = async (customRedirectUri?: string) => {
    loggedOut = false;
    let codeVerifier = localStorage.getItem('code_verifier');

    if (!codeVerifier) {
        codeVerifier = generateRandomString(64);
        localStorage.setItem('code_verifier', codeVerifier);
    }

    const hashed = await sha256(codeVerifier);
    const codeChallenge = base64encode(hashed);

    const effectiveRedirectUri = customRedirectUri || resolveRedirectUri();
    // Persist the exact redirect used so `requestToken` sends the same
    // value back to Spotify (mismatch → invalid_grant).
    localStorage.setItem('oauth_redirect_uri', effectiveRedirectUri);

    authUrl.search = new URLSearchParams({
        client_id,
        redirect_uri: effectiveRedirectUri,
        response_type: 'code',
        scope: SCOPES.join(' '),
        code_challenge_method: 'S256',
        code_challenge: codeChallenge,
    }).toString();

    window.location.href = authUrl.toString();
};

export const getToken = async () => {
    const generation = authGeneration;
    const token = getFromLocalStorageWithExpiry('access_token');
    const code = new URLSearchParams(window.location.search).get('code');
    if (token && code && !localStorage.getItem('code_verifier')) {
        cleanCodeFromUrl();
        return [token, true];
    }

    if (code) {
        if (!pendingCodeExchange || pendingCodeExchange.code !== code) {
            const promise = requestToken(code);
            pendingCodeExchange = { code, promise };
            const clearPending = () => {
                if (pendingCodeExchange?.promise === promise) pendingCodeExchange = null;
            };
            void promise.then(clearPending, clearPending);
        }
        const exchanged = await pendingCodeExchange.promise;
        if (generation !== authGeneration) return [null, false];
        if (exchanged) return [exchanged, true];
        const existingToken = getFromLocalStorageWithExpiry('access_token');
        if (existingToken) return [existingToken, true];
    } else {
        if (token) return [token, true];

        // Avoid refreshing after a rejected callback: a stale refresh token can restart authorization.
        const refreshToken = localStorage.getItem('refresh_token');
        if (refreshToken) {
            const refreshed = await refreshAccessToken(refreshToken);
            if (generation !== authGeneration) return [null, false];
            if (refreshed) return [refreshed, true];
        }
    }

    const publicToken = getFromLocalStorageWithExpiry('public_access_token');
    if (publicToken) return [publicToken, false];

    const access_token = window.location.hash.split('&')[0].split('=')[1];
    if (access_token) {
        setLocalStorageWithExpiry('public_access_token', access_token, 3600);
        window.location.hash = '';
        return [access_token, false];
    }

    return [null, false];
};

const requestToken = async (code: string): Promise<string | null> => {
    const generation = authGeneration;
    const code_verifier = localStorage.getItem('code_verifier');
    const effectiveRedirectUri =
        localStorage.getItem('oauth_redirect_uri') || resolveRedirectUri();

    // A missing code_verifier means the code has already been consumed
    // (or the localStorage was wiped). Don't attempt the exchange —
    // Spotify would return `invalid_grant` and surface as a runtime error.
    if (!code_verifier) {
        cleanCodeFromUrl();
        toast.error(strings.auth.signInFailed);
        return null;
    }

    const body = {
        code,
        client_id,
        redirect_uri: effectiveRedirectUri,
        code_verifier,
        grant_type: 'authorization_code',
    };

    try {
        const { data: response } = await Axios.post<{
            access_token: string;
            token_type: string;
            expires_in: number;
            refresh_token: string;
        }>(accountsUrl('/api/token'), body, {
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
            },
        });

        if (generation !== authGeneration) return null;
        if (response.access_token) {
            // Store with 5min buffer so we refresh before Spotify actually expires it
            setLocalStorageWithExpiry('access_token', response.access_token, (response.expires_in - 300) * 1000);
            axios.defaults.headers.common['Authorization'] = 'Bearer ' + response.access_token;
            localStorage.setItem('refresh_token', response.refresh_token);
            // PKCE code_verifier is single-use; clear it now that the exchange succeeded
            localStorage.removeItem('code_verifier');
            localStorage.removeItem('oauth_redirect_uri');
            cleanCodeFromUrl();
            return response.access_token;
        }
        cleanCodeFromUrl();
        return null;
    } catch (error) {
        if (generation !== authGeneration) return null;
        cleanCodeFromUrl();
        if (isInvalidGrantError(error)) {
            localStorage.removeItem('code_verifier');
            localStorage.removeItem('oauth_redirect_uri');
            toast.error(strings.auth.signInFailed);
            return null;
        }
        console.error('OAuth code exchange failed.');
        toast.error(strings.auth.signInFailed);
        return null;
    }
};

/** Strip the `?code=` (and `state`) params from the current URL without a reload. */
export const cleanCodeFromUrl = (): void => {
    try {
        const url = new URL(window.location.href);
        if (!url.searchParams.has('code') && !url.searchParams.has('state')) return;
        url.searchParams.delete('code');
        url.searchParams.delete('state');
        window.history.replaceState({}, document.title, url.pathname + (url.search || '') + url.hash);
    } catch {
        // window / URL unavailable in some test harnesses; non-fatal.
    }
};

let sessionExpiredHandled = false;
const handleInvalidGrant = () => {
    if (sessionExpiredHandled || loggedOut) return;
    sessionExpiredHandled = true;
    const generation = authGeneration;
    toast.error(strings.auth.sessionExpired);
    cleanTokens();
    // Give the toast a moment to render before redirecting away
    setTimeout(() => {
        if (generation === authGeneration && !loggedOut) void logInWithSpotify();
    }, 800);
};

const isInvalidGrantError = (error: unknown): boolean => {
    if (!Axios.isAxiosError(error)) return false;
    const status = error.response?.status;
    const code = (error.response?.data as { error?: string } | undefined)?.error;
    return status === 400 && code === 'invalid_grant';
};

const refreshAccessToken = async (refreshToken: string): Promise<string | null> => {
    const generation = authGeneration;
    try {
        const body = {
            client_id,
            grant_type: 'refresh_token',
            refresh_token: refreshToken,
        };

        const { data: response } = await Axios.post<{
            access_token: string;
            token_type: string;
            expires_in: number;
            refresh_token?: string;
        }>(accountsUrl('/api/token'), body, {
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
            },
        });

        if (generation !== authGeneration) return null;
        if (response.access_token) {
            // Store with 5min buffer so we refresh before Spotify actually expires it
            setLocalStorageWithExpiry('access_token', response.access_token, (response.expires_in - 300) * 1000);
            axios.defaults.headers.common['Authorization'] = 'Bearer ' + response.access_token;
            if (response.refresh_token) {
                localStorage.setItem('refresh_token', response.refresh_token);
            }
            return response.access_token;
        }
        return null;
    } catch (error) {
        if (generation !== authGeneration) return null;
        // Only drop the refresh_token + force re-login when Spotify says it's actually invalid.
        // Network blips and 5xx errors leave the token in place so the next attempt can retry.
        if (isInvalidGrantError(error)) {
            handleInvalidGrant();
        }
        return null;
    }
};

export const cleanTokens = () => {
    localStorage.removeItem('access_token');
    localStorage.removeItem('refresh_token');
    localStorage.removeItem('public_access_token');
    localStorage.removeItem('code_verifier');
    localStorage.removeItem('oauth_redirect_uri');
    delete axios.defaults.headers.common['Authorization'];
};

/** End the local QueueTunes session without affecting Spotify playback. */
export const logOut = (): void => {
    loggedOut = true;
    authGeneration += 1;
    cleanTokens();
    cleanCodeFromUrl();
};

/** Whether this page has explicitly ended its QueueTunes session. */
export const isLoggedOut = (): boolean => loggedOut;
export const getAuthGeneration = (): number => authGeneration;

/**
 * Returns a valid access token, refreshing if expired.
 * Use this in services instead of reading localStorage directly.
 */
export const getValidAccessToken = async (): Promise<string | null> => {
    if (loggedOut) return null;
    const token = getFromLocalStorageWithExpiry('access_token');
    if (token) return token;

    const refreshToken = localStorage.getItem('refresh_token');
    if (refreshToken) {
        return await refreshAccessToken(refreshToken);
    }
    return null;
};

// Axios interceptor: auto-refresh token on 401 and retry the request
let isRefreshing = false;
let refreshPromise: Promise<string | null> | null = null;

axios.interceptors.response.use(
    (response) => response,
    async (error) => {
        const generation = authGeneration;
        if (loggedOut) return Promise.reject(error);
        const originalRequest = error.config;
        if (
            error.response?.status === 401 &&
            !originalRequest._retry &&
            !originalRequest.url?.includes('accounts.spotify.com')
        ) {
            originalRequest._retry = true;

            if (!isRefreshing) {
                isRefreshing = true;
                const refreshToken = localStorage.getItem('refresh_token');
                refreshPromise = refreshToken ? refreshAccessToken(refreshToken) : Promise.resolve(null);
                refreshPromise.finally(() => { isRefreshing = false; });
            }

            const newToken = await refreshPromise;
            if (generation !== authGeneration || loggedOut) return Promise.reject(error);
            if (newToken) {
                originalRequest.headers['Authorization'] = `Bearer ${newToken}`;
                return axios(originalRequest);
            }

            // Refresh failed. If it was an invalid_grant, refreshAccessToken has already
            // triggered the session-expired toast + re-login. Otherwise (network/5xx),
            // surface the original error so callers can decide what to do.
            const refreshTokenStillPresent = localStorage.getItem('refresh_token');
            if (!refreshTokenStillPresent) {
                handleInvalidGrant();
                return new Promise(() => { }); // halt the chain, page is redirecting
            }
            return Promise.reject(error);
        }
        return Promise.reject(error);
    }
);