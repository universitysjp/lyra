const { ipcMain, app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const youtubedl = require('youtube-dl-exec');

const VIDEO_ID = /^[A-Za-z0-9_-]{6,20}$/;

function youtubeDl() {
  if (process.env.LYRA_YTDLP_PATH) {
    return youtubedl.create(process.env.LYRA_YTDLP_PATH);
  }

  if (app.isPackaged) {
    const binary = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp';
    const unpacked = path.join(
      process.resourcesPath,
      'app.asar.unpacked',
      'node_modules',
      'youtube-dl-exec',
      'bin',
      binary,
    );

    if (fs.existsSync(unpacked)) {
      return youtubedl.create(unpacked);
    }
  }

  return youtubedl;
}

const ytDlp = youtubeDl();

let ytmusicPromise;

async function getYtMusic() {
  ytmusicPromise ??= (async () => {
    const { default: YTMusic } = await import('ytmusic-api');
    const client = new YTMusic();
    await client.initialize({ GL: 'LK', HL: 'en' });
    return client;
  })();

  return ytmusicPromise;
}

async function searchSongs(query) {
  const trimmed = String(query ?? '').trim();
  if (!trimmed) {
    return [];
  }

  const ytmusic = await getYtMusic();
  const songs = await ytmusic.searchSongs(trimmed, { limit: 20 });

  return songs.map(mapSong);
}

function mapSong(song) {
  return {
    videoId: song.videoId,
    title: song.name,
    artist: song.artist?.name ?? 'Unknown artist',
    album: song.album?.name ?? null,
    durationSeconds: song.duration ?? 0,
    thumbnailUrl: song.thumbnails?.at(-1)?.url ?? null,
  };
}

async function searchPlaylists(query) {
  const trimmed = String(query ?? '').trim();
  if (!trimmed) {
    return [];
  }

  const ytmusic = await getYtMusic();
  const playlists = await ytmusic.searchPlaylists(trimmed, { limit: 12 });

  return playlists.map((playlist) => ({
    playlistId: playlist.playlistId,
    title: playlist.name,
    artist: playlist.artist?.name ?? 'Unknown artist',
    trackCount: playlist.videoCount ?? null,
    thumbnailUrl: playlist.thumbnails?.at(-1)?.url ?? null,
  }));
}

async function playlistVideos(playlistId) {
  const id = String(playlistId ?? '').trim();
  if (!id) {
    return [];
  }

  const ytmusic = await getYtMusic();
  const videos = await ytmusic.getPlaylistVideos(id);
  return videos.map(mapSong);
}

async function resolveAudio(videoId) {
  if (!VIDEO_ID.test(String(videoId ?? ''))) {
    return null;
  }

  const url = `https://www.youtube.com/watch?v=${videoId}`;

  try {
    const output = await ytDlp(url, {
      getUrl: true,
      format: 'bestaudio',
      noWarnings: true,
      noPlaylist: true,
    });
    return String(output).trim().split('\n').filter(Boolean).at(-1) ?? null;
  } catch {
    // Missing binary, blocked, or unavailable. The renderer can fall back to the embed.
    return null;
  }
}

async function getLyrics(videoId) {
  if (!VIDEO_ID.test(String(videoId ?? ''))) {
    return { plain: null, timed: null };
  }

  try {
    const ytmusic = await getYtMusic();
    const timed = await ytmusic.getTimedLyrics(videoId);
    if (timed?.length) {
      return { plain: null, timed };
    }

    const plain = await ytmusic.getLyrics(videoId);
    return { plain: plain ?? null, timed: null };
  } catch {
    return { plain: null, timed: null };
  }
}

function registerYoutubeIpc() {
  ipcMain.handle('lyra:youtube:search', async (_event, query) => searchSongs(query));
  ipcMain.handle('lyra:youtube:search-playlists', async (_event, query) =>
    searchPlaylists(query),
  );
  ipcMain.handle('lyra:youtube:playlist-videos', async (_event, playlistId) =>
    playlistVideos(playlistId),
  );
  ipcMain.handle('lyra:youtube:resolve-audio', async (_event, videoId) =>
    resolveAudio(videoId),
  );
  ipcMain.handle('lyra:youtube:lyrics', async (_event, videoId) => getLyrics(videoId));
}

module.exports = { registerYoutubeIpc };
