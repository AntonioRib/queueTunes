import { ReactNode } from 'react';
import spotifyLogo from './spotify-logo-white.svg';

interface SpotifyAttributionProps {
    label: string;
    context: string;
    children: ReactNode;
}

/**
 * Groups Spotify content beneath its full logo.
 * @param label - Accessible name and visible description of the content.
 * @param context - Short description of the content's context.
 * @param children - Spotify content belonging to this panel.
 */
export function SpotifyAttribution({ label, context, children }: SpotifyAttributionProps) {
    return (
        <section aria-label={`Spotify ${label}`} className="rounded-xl border border-zinc-700 bg-zinc-900 p-3">
            <div className="sticky top-0 z-10 flex items-end justify-between gap-2 border-b border-zinc-700 bg-zinc-900 pb-2">
                <div className="min-w-0 px-3 py-1">
                    <span className="block text-[10px] uppercase tracking-wider text-zinc-400">{context}</span>
                    <span className="block text-sm font-semibold capitalize text-white">{label}</span>
                    <span aria-hidden="true" className="mt-1 block h-0.5 w-8 rounded bg-[#1ed760]" />
                </div>
                <div className="translate-y-1 shrink-0 p-3">
                    <img src={spotifyLogo} alt="Spotify" className="block h-auto w-20" />
                </div>
            </div>
            <div className="pt-3">{children}</div>
        </section>
    );
}
