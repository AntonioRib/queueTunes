import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { EpisodeWithShow } from '../../Models/EpisodeWithShow';
import { strings } from '../../strings';
import { spotifyLink } from '../../Utils/spotifyLink';
import { orderedSelection } from './orderedSelection';
import { SpotifyContentLink } from './SpotifyContentLink';
import spotifyLogo from './spotify-logo-white.svg';
import { useDialogA11y } from './useDialogA11y';
import { useEpisodeDrag } from './useEpisodeDrag';

interface EpisodeOrderDialogProps {
    episodes: EpisodeWithShow[];
    onSave: (ids: Set<string>) => void;
    onCancel: () => void;
}

const copy = strings.episodeOrder;
const arrowClass = 'h-11 w-11 shrink-0 rounded-full text-xl hover:bg-zinc-700 disabled:opacity-25';

export function EpisodeOrderDialog({ episodes, onSave, onCancel }: EpisodeOrderDialogProps) {
    const dialog = useRef<HTMLDivElement>(null);
    useDialogA11y(dialog, onCancel);
    const [draft, setDraft] = useState(() => new Set(episodes.map(ep => ep.id)));
    const [announcement, setAnnouncement] = useState('');
    const rows = orderedSelection(episodes, draft);
    const focusAfterMove = useRef<number | null>(null);

    useEffect(() => {
        const overflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        return () => { document.body.style.overflow = overflow; };
    }, []);

    useEffect(() => {
        if (rows.length < 2) onCancel();
        else if (!dialog.current?.contains(document.activeElement)) {
            dialog.current?.querySelector<HTMLButtonElement>('button:enabled')?.focus();
        }
    }, [rows.length, onCancel]);

    const move = (from: number, to: number) => {
        const ids = rows.map(ep => ep.id);
        ids.splice(from, 1);
        ids.splice(to, 0, rows[from].id);
        focusAfterMove.current = to;
        setDraft(new Set(ids));
        setAnnouncement(copy.moved(rows[from].name, to + 1));
    };
    const { list, dragging, target, handle } = useEpisodeDrag(rows, move);

    useLayoutEffect(() => {
        const position = focusAfterMove.current;
        if (position === null) return;
        focusAfterMove.current = null;
        const row = list.current?.children[position];
        if (!row) return;
        if (!row.contains(document.activeElement) || document.activeElement?.matches(':disabled')) {
            row.querySelector<HTMLButtonElement>('button[data-arrow]:enabled')?.focus({ preventScroll: true });
        }
        row.scrollIntoView?.({ block: 'nearest' });
    }, [draft, list]);

    return (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 sm:items-center sm:p-4" onClick={onCancel}>
            <div
                ref={dialog}
                role="dialog"
                aria-modal="true"
                aria-labelledby="order-title"
                tabIndex={-1}
                onClick={event => event.stopPropagation()}
                className="flex max-h-[90dvh] w-full flex-col rounded-t-2xl bg-zinc-900 px-3 text-white max-sm:motion-safe:animate-[episode-order-slide_180ms_ease-out] sm:max-w-lg sm:rounded-2xl"
            >
                <div className="flex items-center justify-between px-2 py-4">
                    <h2 id="order-title" className="text-lg font-semibold">{copy.title}</h2>
                    <img src={spotifyLogo} alt="Spotify" className="w-20" />
                </div>
                <ol ref={list} className="space-y-2 overflow-y-auto overscroll-contain p-1">
                    {rows.map((ep, index) => (
                        <li
                            key={ep.id}
                            className={`flex items-center rounded-lg bg-zinc-800 py-2 pr-1 ${
                                index === dragging ? 'opacity-50' : index === target
                                    ? (target < dragging ? 'shadow-[0_-3px_#1ed760]' : 'shadow-[0_3px_#1ed760]') : ''
                            }`}
                        >
                            <span
                                {...handle(ep.id)}
                                title={copy.drag(ep.name)}
                                className="flex min-h-11 min-w-14 shrink-0 cursor-grab touch-none select-none items-center justify-center gap-1.5 px-2 text-sm font-bold tabular-nums text-[#1ed760] active:cursor-grabbing"
                            >
                                <span aria-hidden="true" className="text-xl leading-5 text-zinc-400">⠿</span>
                                {index + 1}
                            </span>
                            <div className="min-w-0 flex-1 break-words text-sm">
                                <SpotifyContentLink href={spotifyLink('episode', ep.id)}>{ep.name}</SpotifyContentLink>
                                <SpotifyContentLink href={spotifyLink('show', ep.showId)} className="block text-xs text-zinc-300">
                                    {ep.showName}
                                </SpotifyContentLink>
                            </div>
                            <button
                                className={`${arrowClass} grid place-items-center text-[#1ed760]`}
                                aria-label={copy.moveToTop(ep.name)}
                                title={copy.topTitle}
                                disabled={index === 0}
                                onClick={() => move(index, 0)}
                            >
                                <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M5 4h14M12 20V8m-6 6 6-6 6 6" />
                                </svg>
                            </button>
                            <button
                                data-arrow
                                className={arrowClass}
                                aria-label={copy.up(ep.name)}
                                title={copy.upTitle}
                                disabled={!index}
                                onClick={() => move(index, index - 1)}
                            >↑</button>
                            <button
                                data-arrow
                                className={arrowClass}
                                aria-label={copy.down(ep.name)}
                                title={copy.downTitle}
                                disabled={index === rows.length - 1}
                                onClick={() => move(index, index + 1)}
                            >↓</button>
                        </li>
                    ))}
                </ol>
                <span role="status" className="sr-only">{announcement}</span>
                <div className="flex gap-2 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))]">
                    <button className="min-h-11 flex-1 rounded-full border border-zinc-600" onClick={onCancel}>{copy.cancel}</button>
                    <button className="min-h-11 flex-1 rounded-full bg-[#1ed760] font-semibold text-black" onClick={() => onSave(new Set(rows.map(ep => ep.id)))}>
                        {copy.done}
                    </button>
                </div>
            </div>
        </div>
    );
}
