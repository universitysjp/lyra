import { useEffect, useState } from 'react';

import { describeError, isAbortError } from '../api/errors';
import { toLrc, youtubeBridge, youtubeVideoId } from '../integrations/youtube';
import useApi from './useApi';

import type { TrackLyricsDto } from '../types/lyra';

export interface TrackLyricsState {
  loading: boolean;
  error: string | null;
  lyrics: TrackLyricsDto | null;
}

const hasLyrics = (lyrics: TrackLyricsDto | null): boolean =>
  Boolean(lyrics?.plainLyrics || lyrics?.syncedLyrics);

/**
 * Loads the current track's lyrics from the catalog, scoped to the signed-in user. Streamed
 * YouTube Music tracks fall back to the on-device YTM client when the catalog has no lyrics
 * yet (for example a preview that has not been imported, or a failed catalog request).
 */
const useTrackLyrics = (
  track: { id: string; localTrackId: string } | undefined,
): TrackLyricsState => {
  const { catalog } = useApi();
  const [state, setState] = useState<TrackLyricsState>({
    loading: false,
    error: null,
    lyrics: null,
  });

  const localTrackId = track?.localTrackId;
  const trackId = track?.id;

  useEffect(() => {
    setState({ loading: false, error: null, lyrics: null });

    if (!localTrackId && !trackId) {
      return;
    }

    const controller = new AbortController();
    const videoId = localTrackId ? youtubeVideoId(localTrackId) : null;

    setState({ loading: true, error: null, lyrics: null });

    const fromYoutube = async (): Promise<TrackLyricsDto | null> => {
      const bridge = youtubeBridge();

      if (!bridge || !videoId) {
        return null;
      }

      try {
        const found = await bridge.lyrics(videoId);
        const plainLyrics = found.plain && found.plain.length > 0 ? found.plain.join('\n') : null;
        const syncedLyrics = toLrc(found.timed);

        if (!plainLyrics && !syncedLyrics) {
          return null;
        }

        return {
          trackId: trackId ?? localTrackId ?? videoId,
          isEnriched: true,
          plainLyrics,
          syncedLyrics,
        };
      } catch {
        return null;
      }
    };

    const run = async (): Promise<void> => {
      let stored: TrackLyricsDto | null = null;
      let failure: unknown = null;

      try {
        stored = localTrackId
          ? await catalog.getTrackLyricsByLocalId(localTrackId, controller.signal)
          : await catalog.getTrackLyrics(trackId as string, controller.signal);
      } catch (caught) {
        if (isAbortError(caught)) {
          return;
        }

        failure = caught;
      }

      if (controller.signal.aborted) {
        return;
      }

      if (!hasLyrics(stored) && videoId) {
        const fallback = await fromYoutube();

        if (controller.signal.aborted) {
          return;
        }

        if (fallback) {
          setState({ loading: false, error: null, lyrics: fallback });
          return;
        }

        // A streamed preview may not exist in the catalog yet. Treat that as "no lyrics
        // stored" instead of surfacing a confusing 404 in the drawer.
        if (failure) {
          setState({ loading: false, error: null, lyrics: null });
          return;
        }
      }

      if (stored) {
        setState({ loading: false, error: null, lyrics: stored });
        return;
      }

      setState({
        loading: false,
        error: failure ? describeError(failure) : null,
        lyrics: null,
      });
    };

    void run();

    return () => controller.abort();
  }, [catalog, localTrackId, trackId]);

  return state;
};

export default useTrackLyrics;
