import { useCallback } from 'react';

import { pickAudioFiles } from '../utils/filePicker';
import { attachLocalAudio } from '../utils/localAudioStore';
import useLibrary from './useLibrary';
import useTrack from './useTrack';
import { youtubeBridge, youtubeVideoId } from '../integrations/youtube';
import { beginStream, finishStream, isStreaming } from '../utils/streamingState';

import type { ITrack } from '../types/types';

/**
 * Lets the user point the player at a local file for one metadata-only track, then starts
 * playback with the refreshed queue. The file itself is only read by the browser.
 */
const useAttachAudio = () => {
  const { tracks } = useLibrary();
  const { playTrack } = useTrack();

  return useCallback(
    async (track: ITrack, queue?: ITrack[]): Promise<void> => {
      const videoId = youtubeVideoId(track.localTrackId);

      if (videoId) {
        if (isStreaming(videoId)) {
          return;
        }

        beginStream(videoId, track.name);

        try {
          const url = await youtubeBridge()?.resolveAudio(videoId);

          if (!url) {
            finishStream('This track could not be streamed. Try another result.', videoId);

            return;
          }

          const items = (queue && queue.length > 0 ? queue : tracks).map((item) =>
            item.localTrackId === track.localTrackId ? { ...item, mediaurl: url } : item,
          );
          const started = items.find((item) => item.id === track.id) ?? {
            ...track,
            mediaurl: url,
          };

          playTrack(started, items);
          finishStream(undefined, videoId);

          // Warm the next streamed track so pressing Next feels instant.
          const next = items[items.findIndex((item) => item.id === track.id) + 1];
          const nextVideoId = next ? youtubeVideoId(next.localTrackId) : null;

          if (nextVideoId) {
            void youtubeBridge()?.prefetchAudio(nextVideoId);
          }
        } catch {
          finishStream('This track could not be streamed. Try another result.', videoId);
        }

        return;
      }

      const [file] = await pickAudioFiles(false);

      if (!file) {
        return;
      }

      const objectUrl = attachLocalAudio(track.localTrackId, file);
      const items = (queue && queue.length > 0 ? queue : tracks).map((item) =>
        item.localTrackId === track.localTrackId ? { ...item, mediaurl: objectUrl } : item,
      );

      const started = items.find((item) => item.id === track.id) ?? {
        ...track,
        mediaurl: objectUrl,
      };

      playTrack(started, items);
    },
    [playTrack, tracks],
  );
};

export default useAttachAudio;
