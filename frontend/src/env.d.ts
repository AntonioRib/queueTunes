/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SPOTIFY_CLIENT_ID: string;
  readonly VITE_SPOTIFY_REDIRECT_URL: string;
  readonly VITE_SPOTIFY_AUTH_URL: string;
  readonly VITE_BACKEND_URL: string;
  readonly VITE_RELEASE_NUMBER?: string;
  readonly VITE_APPINSIGHTS_KEY?: string;
  readonly VITE_APPINSIGHTS_ENDPOINT?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
