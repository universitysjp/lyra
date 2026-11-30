// hooks
import useTrack from '../../hooks/useTrack';

// components
import Banner from '../Feedback/Banner';

// utils
import { pickAudioFiles } from '../../utils/filePicker';
import { attachLocalAudio } from '../../utils/localAudioStore';
import { youtubeBridge } from '../../integrations/youtube';
import { beginStream, finishStream, isStreaming } from '../../utils/streamingState';

/**
 * Lyra only stores metadata, so a track needs the matching file on this device before the
 * player can decode it. This notice lets the user attach it in place.
 */
const MissingMediaNotice: React.FC = () => {
  const { missingMedia, clearMissingMedia, playTrack, queue } = useTrack();

  if (!missingMedia) {
    return null;
  }

  /** Registers the chosen file and starts playback with the updated queue. */
  const attach = async (): Promise<void> => {
    if (missingMedia.localTrackId.startsWith('youtube:')) {
      const videoId = missingMedia.localTrackId.slice('youtube:'.length);

      if (isStreaming(videoId)) {
        return;
      }

      beginStream(videoId, missingMedia.name);

      try {
        const url = await youtubeBridge()?.resolveAudio(videoId);

        if (!url) {
          finishStream('This track could not be streamed. Try another result.');

          return;
        }

        const items = (queue && queue.length > 0 ? queue : [missingMedia]).map((track) =>
          track.localTrackId === missingMedia.localTrackId ? { ...track, mediaurl: url } : track,
        );
        const started = items.find((track) => track.id === missingMedia.id) ?? {
          ...missingMedia,
          mediaurl: url,
        };

        clearMissingMedia();
        playTrack(started, items);
        finishStream();
      } catch {
        finishStream('This track could not be streamed. Try another result.');
      }

      return;
    }

    const [file] = await pickAudioFiles(false);

    if (!file) {
      return;
    }

    const objectUrl = attachLocalAudio(missingMedia.localTrackId, file);
    const items = (queue && queue.length > 0 ? queue : [missingMedia]).map((track) =>
      track.localTrackId === missingMedia.localTrackId ? { ...track, mediaurl: objectUrl } : track,
    );

    const started = items.find((track) => track.id === missingMedia.id) ?? missingMedia;

    clearMissingMedia();
    playTrack(started, items);
  };

  const isYoutube = missingMedia.localTrackId.startsWith('youtube:');

  return (
    <Banner
      kind='info'
      message={
        isYoutube
          ? `“${missingMedia.name}” is streamed from YouTube Music on this device.`
          : `“${missingMedia.name}” needs its file before it can play. Choose it from this device — the audio stays here.`
      }
      actionLabel={isYoutube ? 'Play' : 'Choose file'}
      onRetry={() => void attach()}
      onDismiss={clearMissingMedia}
    />
  );
};

export default MissingMediaNotice;
