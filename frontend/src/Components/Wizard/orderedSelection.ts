import { EpisodeWithShow } from '../../Models/EpisodeWithShow';

/** Resolve picks in listening order, skipping episodes no longer in the feed. */
export function orderedSelection(episodes: EpisodeWithShow[], ids: ReadonlySet<string>): EpisodeWithShow[] {
    const byId = new Map(episodes.map(ep => [ep.id, ep]));
    return Array.from(ids, id => byId.get(id)).filter(ep => ep !== undefined);
}
