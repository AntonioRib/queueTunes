import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { EpisodeOrderDialog } from './EpisodeOrderDialog';

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.useRealTimers();
});

const episodes = ['A', 'B', 'C'].map(id => ({
    id, name: id, showId: 'show', showName: 'Show', images: [], showImages: [],
    uri: `spotify:episode:${id}`, duration_ms: 60000, release_date: '2026-01-01',
}));

it('distinguishes jumping to the top from moving one position in arrow tooltips', () => {
    render(<EpisodeOrderDialog episodes={episodes} onSave={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByLabelText('Move B to top')).toHaveAttribute('title', 'Move to the top');
    expect(screen.getByLabelText('Move B up')).toHaveAttribute('title', 'Move up');
    expect(screen.getByLabelText('Move B down')).toHaveAttribute('title', 'Move down');
});

it('keeps moves in the draft and omits unavailable episodes at save', () => {
    const props = { episodes, onSave: vi.fn(), onCancel: vi.fn() };
    const { rerender } = render(<EpisodeOrderDialog {...props} />);
    expect(screen.getByLabelText('Move A up')).toBeDisabled();
    expect(screen.getByLabelText('Move C down')).toBeDisabled();
    fireEvent.click(screen.getByLabelText('Move C up'));
    fireEvent.click(screen.getByLabelText('Move A down'));
    expect(props.onSave).not.toHaveBeenCalled();
    rerender(<EpisodeOrderDialog {...props} episodes={[episodes[0], episodes[2]]} />);
    fireEvent.click(screen.getByText('Done'));
    expect([...props.onSave.mock.calls[0][0]]).toEqual(['C', 'A']);
});

it('dismisses without saving via Cancel or the backdrop', () => {
    const props = { episodes, onSave: vi.fn(), onCancel: vi.fn() };
    render(<EpisodeOrderDialog {...props} />);
    fireEvent.click(screen.getByLabelText('Move B up'));
    fireEvent.click(screen.getByText('Cancel'));
    fireEvent.click(screen.getByRole('dialog').parentElement!);
    expect(props.onCancel).toHaveBeenCalledTimes(2);
    expect(props.onSave).not.toHaveBeenCalled();
});

it('disables move-to-top at the first position and keeps focus on the moved episode', () => {
    render(<EpisodeOrderDialog episodes={episodes} onSave={vi.fn()} onCancel={vi.fn()} />);
    const first = screen.getByRole('button', { name: 'Move C to top' });
    first.focus();
    fireEvent.click(first);
    expect(first).toBeDisabled();
    expect(screen.getByLabelText('Move C down')).toHaveFocus();
});

it('keeps Escape working when refresh removes the focused row', () => {
    const props = { episodes, onSave: vi.fn(), onCancel: vi.fn() };
    const { rerender } = render(<EpisodeOrderDialog {...props} />);
    screen.getByLabelText('Move A down').focus();
    rerender(<EpisodeOrderDialog {...props} episodes={episodes.slice(1)} />);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(props.onCancel).toHaveBeenCalledOnce();
});

it('allows a new drag when a refresh removes the captured handle', () => {
    const props = { episodes, onSave: vi.fn(), onCancel: vi.fn() };
    const { rerender } = render(<EpisodeOrderDialog {...props} />);
    const first = screen.getByTitle('Drag A to reorder');
    first.setPointerCapture = vi.fn();
    fireEvent.pointerDown(first, { pointerId: 1, button: 0 });
    rerender(<EpisodeOrderDialog {...props} episodes={episodes.slice(1)} />);
    const next = screen.getByTitle('Drag B to reorder');
    screen.getAllByRole('listitem').forEach((row, index) => {
        vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, index * 80, 300, 80));
    });
    next.setPointerCapture = vi.fn();
    fireEvent.pointerDown(next, { pointerId: 2, button: 0, clientY: 10 });
    fireEvent.pointerMove(next, { pointerId: 2, clientY: 100 });
    fireEvent.pointerUp(next, { pointerId: 2, clientY: 100 });
    fireEvent.click(screen.getByText('Done'));
    expect([...props.onSave.mock.calls[0][0]]).toEqual(['C', 'B']);
});

it('does not scroll or reorder on a stationary touch near the bottom edge', () => {
    vi.useFakeTimers();
    const onSave = vi.fn();
    render(<EpisodeOrderDialog episodes={episodes} onSave={onSave} onCancel={vi.fn()} />);
    const handle = screen.getByTitle('Drag B to reorder');
    handle.setPointerCapture = vi.fn();
    const list = screen.getByRole('list');
    vi.spyOn(list, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 180));
    screen.getAllByRole('listitem').forEach((row, i) => {
        vi.spyOn(row, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, i * 100 - list.scrollTop, 300, 100));
    });
    const pointer = { pointerType: 'touch', pointerId: 1, button: 0, clientY: 170 };
    fireEvent.pointerDown(handle, pointer);
    act(() => vi.advanceTimersByTime(200));
    fireEvent.pointerUp(handle, pointer);
    fireEvent.click(screen.getByText('Done'));
    expect(list.scrollTop).toBe(0);
    expect([...onSave.mock.calls[0][0]]).toEqual(['A', 'B', 'C']);
});

it.each(['drop', 'cancel'])('handles pointer %s from last to first', action => {
    const onSave = vi.fn();
    render(<EpisodeOrderDialog episodes={episodes} onSave={onSave} onCancel={vi.fn()} />);
    const handle = screen.getByTitle('Drag C to reorder');
    handle.setPointerCapture = vi.fn();
    const list = screen.getByRole('list');
    vi.spyOn(list, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 300));
    screen.getAllByRole('listitem').forEach((row, index) => {
        vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, index * 100, 300, 100));
    });
    fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientY: 250 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 50 });
    if (action === 'drop') fireEvent.pointerUp(handle, { pointerId: 1, clientY: 50 });
    else fireEvent.pointerCancel(handle, { pointerId: 1 });
    fireEvent.click(screen.getByText('Done'));
    expect([...onSave.mock.calls[0][0]]).toEqual(action === 'drop' ? ['C', 'A', 'B'] : ['A', 'B', 'C']);
});
