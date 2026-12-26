import { PointerEvent, useEffect, useRef, useState } from 'react';
import { EpisodeWithShow } from '../../Models/EpisodeWithShow';

/** Keep rows stationary until drop so cancellation never changes the draft. */
export function useEpisodeDrag(rows: EpisodeWithShow[], move: (from: number, to: number) => void) {
    const list = useRef<HTMLOListElement>(null);
    const [drag, setDrag] = useState<{ id: string; pointer: number; start: number } | null>(null);
    const [target, setTarget] = useState(-1);
    const y = useRef(0);
    const source = drag ? rows.findIndex(row => row.id === drag.id) : -1;
    const dragging = target >= 0 ? source : -1;

    useEffect(() => {
        if (drag && source < 0) setDrag(null);
    }, [drag, source]);

    const indexAt = (clientY: number) => {
        const items = list.current?.children;
        if (!items) return -1;
        for (let i = 0; i < items.length; i++) {
            if (clientY < items[i].getBoundingClientRect().bottom) return i;
        }
        return items.length - 1;
    };

    useEffect(() => {
        const node = list.current;
        if (!node || dragging < 0) return;
        const timer = window.setInterval(() => {
            const { top, bottom } = node.getBoundingClientRect();
            const delta = y.current < top + 36 ? -10 : y.current > bottom - 36 ? 10 : 0;
            if (delta) {
                node.scrollTop += delta;
                setTarget(indexAt(y.current));
            }
        }, 20);
        return () => window.clearInterval(timer);
    }, [dragging]);

    const cancel = (event: PointerEvent) => {
        if (event.pointerId === drag?.pointer) setDrag(null);
    };

    const handle = (id: string) => ({
        onPointerDown(event: PointerEvent) {
            if (event.button !== 0 || drag) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            y.current = event.clientY;
            setTarget(-1);
            setDrag({ id, pointer: event.pointerId, start: event.clientY });
        },
        onPointerMove(event: PointerEvent) {
            if (!drag || event.pointerId !== drag.pointer) return;
            if (target < 0 && Math.abs(event.clientY - drag.start) < 6) return;
            y.current = event.clientY;
            setTarget(indexAt(event.clientY));
        },
        onPointerUp(event: PointerEvent) {
            if (!drag || event.pointerId !== drag.pointer) return;
            const to = indexAt(event.clientY);
            if (dragging >= 0 && to >= 0 && dragging !== to) move(dragging, to);
            setDrag(null);
        },
        onPointerCancel: cancel,
        onLostPointerCapture: cancel,
    });

    return { list, dragging, target: dragging >= 0 ? target : -1, handle };
}
