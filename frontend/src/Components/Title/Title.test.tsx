import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { Title } from './Title';

it('introduces QueueTunes with just the overline and a single page heading in reading order', () => {
    render(<Title />);

    const overline = screen.getByText('Your podcasts. Your songs. Your mix.');
    const heading = screen.getByRole('heading', { level: 1, name: 'QueueTunes' });

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(overline.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByText('Choose podcasts. Add music. Press play.')).not.toBeInTheDocument();
});
