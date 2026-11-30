import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import TrackContext from '../contexts/TrackContext';
import type { ITrackContext } from '../contexts/TrackContext';
import { youtubeBridge, youtubeVideoId } from '../integrations/youtube';
import { hydrateLocalAudio } from '../utils/localAudioStore';
import { beginStream, finishStream } from '../utils/streamingState';

import type { ITrack } from '../types/types';

interface IProps {
  children: ReactNode;
}

/**
 * Playback engine, adapted from the upstream react-music-player template.
 * Lyra only stores metadata, so a track can play once the user attaches the matching
 * file on this device; the audio itself is never uploaded.
 */
const TrackProvider: React.FC<IProps> = ({ children }) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const [volume, setVolume] = useState<number>(0.5);
  const [muted, setMuted] = useState<boolean>(false);
  const [lastVolume, setLastVolume] = useState<number>(0.5);
  const [trackDuration, setTrackDuration] = useState<number>(0);
  const [currentProgress, setCurrentProgress] = useState<number>(0);
  const [currentState, setCurrentState] = useState<string | null>(null);
  const [missingMedia, setMissingMedia] = useState<ITrack | null>(null);
  const [queue, setQueue] = useState<ITrack[]>([]);
  const [currentTrack, setCurrentTrack] = useState<ITrack | null>(null);
  // Bumped for every play request so a slower stream resolve cannot replace a newer choice.
  const requestRef = useRef(0);

  const index = currentTrack ? queue.findIndex((item) => item.id === currentTrack.id) : -1;
  const prevTrack = index > 0 ? queue[index - 1] : null;
  const nextTrack = index >= 0 && index < queue.length - 1 ? queue[index + 1] : null;

  // Restore files the user attached in an earlier session so library rows stay playable.
  useEffect(() => {
    void hydrateLocalAudio();
  }, []);

  /** Warms the following streamed track so Next and auto-advance start immediately. */
  const prefetchNext = useCallback((items: ITrack[], track: ITrack): void => {
    const at = items.findIndex((item) => item.id === track.id);
    const next = at >= 0 ? items[at + 1] : undefined;
    const videoId = next ? youtubeVideoId(next.localTrackId) : null;

    if (videoId) {
      void youtubeBridge()?.prefetchAudio(videoId);
    }
  }, []);

  /** Commits a playable track to the player and keeps the resolved URL in the queue. */
  const applyPlayback = useCallback(
    (track: ITrack, items: ITrack[], request: number): void => {
      if (request !== requestRef.current) {
        return;
      }

      setMissingMedia(null);
      setQueue(items);
      setCurrentTrack(track);
      setTrackDuration(track.durationSeconds);
      setCurrentProgress(0);
      prefetchNext(items, track);
    },
    [prefetchNext],
  );

  /**
   * Starts a track. Local files play directly; `youtube:` tracks resolve a stream on the device
   * first. A local track with no attached file still opens the missing-media prompt.
   */
  const startTrack = useCallback(
    async (track: ITrack, items: ITrack[]): Promise<void> => {
      const request = ++requestRef.current;

      if (track.mediaurl) {
        applyPlayback(track, items, request);
        return;
      }

      const videoId = youtubeVideoId(track.localTrackId);
      const bridge = youtubeBridge();

      if (!videoId || !bridge) {
        if (request === requestRef.current) {
          setMissingMedia(track);
        }

        return;
      }

      beginStream(videoId, track.name);

      try {
        const url = await bridge.resolveAudio(videoId);

        if (request !== requestRef.current) {
          return;
        }

        if (!url) {
          finishStream('This track could not be streamed. Try another result.', videoId);
          return;
        }

        finishStream(undefined, videoId);

        const resolved = { ...track, mediaurl: url };
        const resolvedItems = items.map((item) => (item.id === track.id ? resolved : item));

        applyPlayback(resolved, resolvedItems, request);
      } catch {
        if (request === requestRef.current) {
          finishStream('This track could not be streamed. Try another result.', videoId);
        }
      }
    },
    [applyPlayback],
  );

  const playTrack = useCallback(
    (track: ITrack, items: ITrack[]): void => {
      void startTrack(track, items);
    },
    [startTrack],
  );

  /** jsdom and older browsers may return undefined from play(); never let it throw. */
  const attemptPlay = (audio: HTMLAudioElement): void => {
    const started = audio.play();

    if (started && typeof started.catch === 'function') {
      started.catch(() => setCurrentState('paused'));
    }
  };

  const toggleTrack = useCallback(
    (track: ITrack, items: ITrack[]): void => {
      const audio = audioRef.current;

      if (currentTrack?.id === track.id && audio) {
        if (currentState === 'playing') {
          audio.pause();

          return;
        }

        attemptPlay(audio);

        return;
      }

      playTrack(track, items);
    },
    [currentTrack?.id, currentState, playTrack],
  );

  const playNext = useCallback((): void => {
    if (nextTrack) {
      playTrack(nextTrack, queue);
    }
  }, [nextTrack, playTrack, queue]);

  const playPrevious = useCallback((): void => {
    if (prevTrack) {
      playTrack(prevTrack, queue);
    }
  }, [playTrack, prevTrack, queue]);

  // Load and start whenever a different track (or a newly attached file) is selected.
  useEffect(() => {
    const audio = audioRef.current;

    if (!audio || !currentTrack?.mediaurl) {
      return;
    }

    audio.src = currentTrack.mediaurl;
    audio.volume = volume;
    audio.load();

    attemptPlay(audio);
    // Re-runs when the track or its local object URL changes.
  }, [currentTrack?.id, currentTrack?.mediaurl]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleVolumeChange = useCallback((volumeValue: number): void => {
    const audio = audioRef.current;

    setVolume(volumeValue);

    if (audio) {
      audio.volume = volumeValue;
    }

    setMuted(volumeValue === 0);

    if (volumeValue > 0) {
      setLastVolume(volumeValue);
    }
  }, []);

  const handleMuteChange = useCallback((): void => {
    const audio = audioRef.current;

    if (!audio) {
      return;
    }

    if (muted) {
      setMuted(false);
      setVolume(lastVolume);
      audio.volume = lastVolume;

      return;
    }

    setLastVolume(audio.volume || 0.5);
    setMuted(true);
    setVolume(0);
    audio.volume = 0;
  }, [lastVolume, muted]);

  const handleProgressChange = useCallback((event: React.ChangeEvent<HTMLInputElement>): void => {
    const audio = audioRef.current;

    if (!audio) {
      return;
    }

    const value = event.currentTarget.valueAsNumber;

    setCurrentProgress(value);
    audio.currentTime = value;
  }, []);

  const providerValue = useMemo<ITrackContext>(
    () => ({
      muted,
      volume,
      audioRef,
      prevTrack,
      nextTrack,
      currentState,
      currentTrack,
      queue,
      trackDuration,
      currentProgress,
      missingMedia,
      playTrack,
      toggleTrack,
      playNext,
      playPrevious,
      handleMuteChange,
      handleVolumeChange,
      handleProgressChange,
      clearMissingMedia: () => setMissingMedia(null),
    }),
    [
      muted,
      volume,
      prevTrack,
      nextTrack,
      currentState,
      currentTrack,
      queue,
      trackDuration,
      currentProgress,
      missingMedia,
      playTrack,
      toggleTrack,
      playNext,
      playPrevious,
      handleMuteChange,
      handleVolumeChange,
      handleProgressChange,
    ],
  );

  return (
    <TrackContext value={providerValue}>
      <audio
        ref={audioRef}
        preload='metadata'
        onEnded={playNext}
        onPause={() => setCurrentState('paused')}
        onPlaying={() => setCurrentState('playing')}
        onCanPlay={(event) => {
          event.currentTarget.volume = volume;
        }}
        onLoadedMetadata={(event) => {
          const duration = event.currentTarget.duration;

          if (Number.isFinite(duration) && duration > 0) {
            setTrackDuration(duration);
          }
        }}
        onDurationChange={(event) => setTrackDuration(event.currentTarget.duration)}
        onTimeUpdate={(event) => setCurrentProgress(event.currentTarget.currentTime)}
      >
        <track kind='captions' />
        Your browser does not support the audio tag.
      </audio>
      {children}
    </TrackContext>
  );
};

export default TrackProvider;
