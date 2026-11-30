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

interface LyraDesktopYoutube {
  search(query: string): Promise<YoutubeSong[]>;
  searchPlaylists(query: string): Promise<YoutubePlaylist[]>;
  playlistVideos(playlistId: string): Promise<YoutubeSong[]>;
  resolveAudio(videoId: string): Promise<string | null>;
  lyrics(videoId: string): Promise<YoutubeLyrics>;
  embedUrl(videoId: string): string;
}

declare global {
  interface Window {
    lyraDesktop?: {
      youtube: LyraDesktopYoutube;
    };
  }
}

/** The Electron bridge; absent when the renderer is opened in a browser. */
export const youtubeBridge = (): LyraDesktopYoutube | null => window.lyraDesktop?.youtube ?? null;

/** Timed YTM lyrics converted to the LRC form Lyra stores. */
export const toLrc = (timed: Array<{ text: string; startTime: number }> | null): string | null => {
  if (!timed || timed.length === 0) {
    return null;
  }

  return timed
    .map((line) => {
      const totalSeconds = Math.max(0, Math.round(line.startTime / 10) / 100);
      const minutes = Math.floor(totalSeconds / 60);
      const seconds = (totalSeconds % 60).toFixed(2).padStart(5, '0');
      return `[${String(minutes).padStart(2, '0')}:${seconds}]${line.text}`;
    })
    .join('\n');
};
