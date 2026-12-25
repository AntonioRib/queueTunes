import { ReactNode, useEffect } from 'react';

interface SpotifyContentLinkProps {
    href: string | undefined;
    children: ReactNode;
    className?: string;
    ariaLabel?: string;
}

/**
 * Links Spotify content when a valid destination is available.
 * @param href - Validated Spotify destination, if available.
 * @param children - Content to display.
 * @param className - Styling for the content.
 * @param ariaLabel - Optional accessible link name.
 */
export function SpotifyContentLink({ href, children, className, ariaLabel }: SpotifyContentLinkProps) {
    useEffect(() => {
        if (!href) console.error('Spotify content link unavailable: invalid or missing identifier.');
    }, [href]);

    if (!href) return <span className={className}>{children}</span>;
    return (
        <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={ariaLabel}
            className={`${className ?? ''} underline decoration-zinc-400 underline-offset-2 hover:text-[#1ed760] focus-visible:text-[#1ed760]`}
        >
            {children}
        </a>
    );
}
