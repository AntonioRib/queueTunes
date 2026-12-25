import { episodeMetricsUrl } from '../config/endpoints';

type Mode = 'initial' | 'cached' | 'manual';
type EventName = 'EpisodeVisible' | 'EpisodeSelection' | 'EpisodeBatch' | 'EpisodeLoad';

/** One picker load. Keep Spotify data, browser identity and automatic collection out of telemetry. */
export function startEpisodeMetrics(mode: Mode, started: number) {
    const key = import.meta.env.VITE_APPINSIGHTS_KEY?.trim();
    const url = episodeMetricsUrl();
    if (!url || !key || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(key)) return null;

    let visible = false;
    let selected = false;
    let finished = false;
    let loadComplete = mode === 'cached';
    let failedBatches = 0;
    let followedShows: number | undefined;

    const send = async (name: EventName, since: number, complete?: boolean) => {
        const outcome = complete === undefined ? undefined : complete ? 'complete' : 'incomplete';
        const durationMs = Math.round(performance.now() - since);
        try {
            const response = await fetch(url, {
                method: 'POST',
                credentials: 'omit',
                referrerPolicy: 'no-referrer',
                redirect: 'error',
                body: JSON.stringify({
                    name: `Microsoft.ApplicationInsights.${key.replace(/-/g, '')}.Event`,
                    time: new Date().toISOString(),
                    iKey: key,
                    data: {
                        baseType: 'EventData',
                        baseData: {
                            ver: 2, name, properties: { mode, outcome },
                            measurements: name === 'EpisodeLoad'
                                ? { durationMs, followedShows, failedBatches }
                                : { durationMs },
                        },
                    },
                }),
            });
            if (!response.ok || response.status === 206) console.warn('Episode metric rejected');
        } catch {
            console.warn('Episode metric delivery failed');
        }
    };

    return {
        visible() {
            if (!visible && !finished) void send('EpisodeVisible', started);
            visible = true;
        },
        selection() {
            if (!selected) void send('EpisodeSelection', started);
            selected = true;
        },
        batch(since: number, complete: boolean) {
            if (!complete) failedBatches++;
            void send('EpisodeBatch', since, complete);
        },
        result(complete: boolean, count?: number) {
            loadComplete = complete;
            followedShows = count;
        },
        finish() {
            if (!finished) void send('EpisodeLoad', started, loadComplete);
            finished = true;
        },
    };
}
