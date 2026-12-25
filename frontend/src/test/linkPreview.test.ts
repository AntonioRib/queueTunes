import { expect, it } from 'vitest';
import entryHtml from '../../index.html?raw';

it('exposes the link preview copy in the initial HTML without changing the browser tab title', () => {
    const { head, title } = new DOMParser().parseFromString(entryHtml, 'text/html');
    const previewTitle = 'QueueTunes - Your podcasts. Your songs. Your mix.';
    const description = 'Mix podcast episodes with songs, and play on Spotify.';

    expect({
        openGraphTitle: head.querySelector('meta[property="og:title"]')?.getAttribute('content'),
        openGraphDescription: head.querySelector('meta[property="og:description"]')?.getAttribute('content'),
        twitterTitle: head.querySelector('meta[name="twitter:title"]')?.getAttribute('content'),
        twitterDescription: head.querySelector('meta[name="twitter:description"]')?.getAttribute('content'),
        description: head.querySelector('meta[name="description"]')?.getAttribute('content'),
        title,
    }).toEqual({
        openGraphTitle: previewTitle,
        openGraphDescription: description,
        twitterTitle: previewTitle,
        twitterDescription: description,
        description,
        title: 'QueueTunes',
    });
});
