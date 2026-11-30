import { useCallback, useEffect, useRef } from 'react';

import { youtubeBridge, youtubeVideoId } from '../integrations/youtube';

import type { ITrack } from '../types/types';

const HOVER_PREFETCH_DELAY_MS = 250;

/**
 * Warms the Electron audio cache for a streamed track so the next click starts immediately.
 * Debounced so moving the pointer across a long list does not spawn a resolver per row.
 */
const useStreamPrefetch = (): ((track: ITrack | null | undefined) => void) => {
  const bridge = youtubeBridge();
  const timer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) {
        window.clearTimeout(timer.current);
      }
    },
    [],
  );

  return useCallback(
    (track: ITrack | null | undefined): void => {
      const videoId = track ? youtubeVideoId(track.localTrackId) : null;

      if (!bridge || !videoId) {
        return;
      }

      if (timer.current !== null) {
        window.clearTimeout(timer.current);
      }

      timer.current = window.setTimeout(() => {
        timer.current = null;
        void bridge.prefetchAudio(videoId);
      }, HOVER_PREFETCH_DELAY_MS);
    },
    [bridge],
  );
};

export default useStreamPrefetch;
