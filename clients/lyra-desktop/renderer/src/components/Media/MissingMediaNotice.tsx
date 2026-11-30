// hooks
import useTrack from '../../hooks/useTrack';

// components
import Banner from '../Feedback/Banner';

// utils
import { pickAudioFiles } from '../../utils/filePicker';
import { attachLocalAudio } from '../../utils/localAudioStore';

/**
 * Lyra only stores metadata, so a local track needs the matching file on this device before
 * the player can decode it. YouTube Music tracks resolve their stream in the playback engine
 * and never reach this notice.
 */
const MissingMediaNotice: React.FC = () => {
  const { missingMedia, clearMissingMedia, playTrack, queue } = useTrack();

  if (!missingMedia) {
    return null;
  }

  /** Registers the chosen file and starts playback with the updated queue. */
  const attach = async (): Promise<void> => {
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

  return (
    <Banner
      kind='info'
      message={`“${missingMedia.name}” needs its file before it can play. Choose it from this device — the audio stays here.`}
      actionLabel='Choose file'
      onRetry={() => void attach()}
      onDismiss={clearMissingMedia}
    />
  );
};

export default MissingMediaNotice;
