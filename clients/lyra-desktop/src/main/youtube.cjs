const { ipcMain } = require('electron');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const execFileAsync = promisify(execFile);
const VIDEO_ID = /^[A-Za-z0-9_-]{6,20}$/;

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

  return songs.map((song) => ({
    videoId: song.videoId,
    title: song.name,
    artist: song.artist?.name ?? 'Unknown artist',
    album: song.album?.name ?? null,
    durationSeconds: song.duration ?? 0,
    thumbnailUrl: song.thumbnails?.at(-1)?.url ?? null,
  }));
}

async function resolveAudio(videoId) {
  if (!VIDEO_ID.test(String(videoId ?? ''))) {
    return null;
  }

  const executable = process.env.LYRA_YTDLP_PATH || 'yt-dlp';
  const url = `https://www.youtube.com/watch?v=${videoId}`;

  try {
    const { stdout } = await execFileAsync(
      executable,
      ['--no-warnings', '-f', 'bestaudio', '--get-url', url],
      { timeout: 20_000, maxBuffer: 2 * 1024 * 1024 },
    );
    return stdout.trim().split('\n').filter(Boolean).at(-1) ?? null;
  } catch {
    // yt-dlp missing, blocked, or the track is unavailable. The renderer falls back to the embed.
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
  ipcMain.handle('lyra:youtube:resolve-audio', async (_event, videoId) =>
    resolveAudio(videoId),
  );
  ipcMain.handle('lyra:youtube:lyrics', async (_event, videoId) => getLyrics(videoId));
}

module.exports = { registerYoutubeIpc };
