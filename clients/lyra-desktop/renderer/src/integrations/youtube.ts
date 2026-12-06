import type { LyraDesktopBackend } from './backend';

export interface YoutubeSong {
  videoId: string;
  title: string;
  artist: string;
  album: string | null;
  durationSeconds: number;
  thumbnailUrl: string | null;
}

export interface YoutubeLyrics {
  plain: string[] | null;
  timed: Array<{ text: string; startTime: number; endTime: number }> | null;
}

export interface YoutubePlaylist {
  playlistId: string;
  title: string;
  artist: string;
  trackCount: number | null;
  thumbnailUrl: string | null;
}

export interface LyraDesktopYoutube {
  search(query: string): Promise<YoutubeSong[]>;
  searchPlaylists(query: string): Promise<YoutubePlaylist[]>;
  playlistVideos(playlistId: string): Promise<YoutubeSong[]>;
  resolveAudio(videoId: string): Promise<string | null>;
  prefetchAudio(videoId: string): Promise<boolean>;
  lyrics(videoId: string): Promise<YoutubeLyrics>;
  embedUrl(videoId: string): string;
}

declare global {
  interface Window {
    lyraDesktop?: {
      youtube?: LyraDesktopYoutube;
      backend?: LyraDesktopBackend;
    };
  }
}

/** The Electron bridge; absent when the renderer is opened in a browser. */
export const youtubeBridge = (): LyraDesktopYoutube | null => window.lyraDesktop?.youtube ?? null;

/** Extracts the YouTube video id from a `youtube:<videoId>` local track id. */
export const youtubeVideoId = (localTrackId: string): string | null =>
  localTrackId.startsWith('youtube:') ? localTrackId.slice('youtube:'.length) : null;

/**
 * Timed YTM lyrics converted to the LRC form Lyra stores. YouTube Music sometimes returns
 * `startTime: NaN` when a line has no cue range, so invalid timestamps are dropped instead of
 * producing `[NaN:00NaN]` lyrics that the player cannot parse.
 */
export const toLrc = (timed: Array<{ text: string; startTime: number }> | null): string | null => {
  const usable = (timed ?? []).filter(
    (line) => Number.isFinite(line.startTime) && line.text.trim().length > 0,
  );

  if (usable.length === 0) {
    return null;
  }

  return usable
    .map((line) => {
      const totalSeconds = Math.max(0, line.startTime) / 1000;
      const minutes = Math.floor(totalSeconds / 60);
      const seconds = (totalSeconds % 60).toFixed(2).padStart(5, '0');
      return `[${String(minutes).padStart(2, '0')}:${seconds}]${line.text}`;
    })
    .join('\n');
};
