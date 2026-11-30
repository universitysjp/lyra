const { ipcMain, app } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const youtubedl = require('youtube-dl-exec');

const VIDEO_ID = /^[A-Za-z0-9_-]{6,20}$/;
const AUDIO_CACHE_TTL_MS = 10 * 60 * 1000;
const RESOLVE_TIMEOUT_MS = 20_000;

function ytDlpBinaryPath() {
  if (process.env.LYRA_YTDLP_PATH) {
    return process.env.LYRA_YTDLP_PATH;
  }

  const binary = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp';

  if (app.isPackaged) {
    return path.join(
      process.resourcesPath,
      'app.asar.unpacked',
      'node_modules',
      'youtube-dl-exec',
      'bin',
      binary,
    );
  }

  return path.join(__dirname, '..', '..', 'node_modules', 'youtube-dl-exec', 'bin', binary);
}

const ytDlp = youtubedl.create(ytDlpBinaryPath());
const audioCache = new Map();
const audioRequests = new Map();
let prefetchChain = Promise.resolve();

// ── Warm yt-dlp worker ─────────────────────────────────────────────────────
// Spawning the Python yt-dlp CLI per track costs several seconds of interpreter
// and extractor startup. A long-lived worker imports yt_dlp once and then answers
// URL requests in roughly 1–2s. The CLI stays as a fallback when the worker cannot run.

let worker = null;
let workerBroken = false;
let workerReady = false;
let workerFailures = 0;
let workerBuffer = '';
let workerRequestId = 0;
const workerRequests = new Map();

function workerScriptPath() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'app.asar.unpacked', 'src', 'main', 'yt_dlp_worker.py')
    : path.join(__dirname, 'yt_dlp_worker.py');
}

function ensureWorker() {
  if (worker || workerBroken) {
    return worker;
  }

  const python =
    process.env.LYRA_PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3');

  try {
    worker = spawn(python, [workerScriptPath(), ytDlpBinaryPath()], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
  } catch {
    workerBroken = true;
    return null;
  }

  const child = worker;

  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    workerBuffer += chunk;

    let newline;
    while ((newline = workerBuffer.indexOf('\n')) >= 0) {
      const line = workerBuffer.slice(0, newline).trim();
      workerBuffer = workerBuffer.slice(newline + 1);

      if (!line) {
        continue;
      }

      let message;
      try {
        message = JSON.parse(line);
      } catch {
        continue;
      }

      if (message.ready) {
        workerReady = true;
        workerFailures = 0;
        continue;
      }

      const request = workerRequests.get(message.id);
      if (!request) {
        continue;
      }

      workerRequests.delete(message.id);
      clearTimeout(request.timer);
      request.resolve(
        typeof message.url === 'string' && message.url.startsWith('https://')
          ? message.url
          : null,
      );
    }
  });

  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    const text = String(chunk).trim();
    if (text) {
      console.warn(`[yt-dlp worker] ${text.slice(0, 300)}`);
    }
  });

  const failPending = () => {
    for (const request of workerRequests.values()) {
      clearTimeout(request.timer);
      request.resolve(null);
    }

    workerRequests.clear();
  };

  child.on('error', () => {
    workerBroken = true;
    worker = null;
    failPending();
  });

  child.on('exit', () => {
    if (!workerReady) {
      workerFailures += 1;
      if (workerFailures >= 2) {
        workerBroken = true;
      }
    }

    worker = null;
    workerReady = false;
    workerBuffer = '';
    failPending();
  });

  child.stdin.on('error', () => {});
  return child;
}

/** Resolves through the warm worker, or null when it is unavailable. */
function resolveViaWorker(videoId) {
  const child = ensureWorker();

  if (!child) {
    return Promise.resolve(null);
  }

  const id = ++workerRequestId;

  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      workerRequests.delete(id);
      resolve(null);
      // A stuck extraction blocks every later request, so replace the worker.
      try {
        child.kill('SIGKILL');
      } catch {
        // Already gone.
      }
    }, RESOLVE_TIMEOUT_MS);

    workerRequests.set(id, { resolve, timer });

    try {
      child.stdin.write(`${JSON.stringify({ id, videoId })}\n`);
    } catch {
      clearTimeout(timer);
      workerRequests.delete(id);
      resolve(null);
    }
  });
}

/** Fallback CLI extraction used when Python or the worker is unavailable. */
async function resolveViaCli(videoId) {
  try {
    const output = await ytDlp.exec(
      `https://www.youtube.com/watch?v=${videoId}`,
      {
        getUrl: true,
        format: 'bestaudio/best',
        noWarnings: true,
        noPlaylist: true,
        socketTimeout: 10,
        retries: 1,
        extractorArgs: 'youtube:player_client=android,web',
      },
      { timeout: RESOLVE_TIMEOUT_MS, killSignal: 'SIGKILL' },
    );

    return String(output).trim().split('\n').filter(Boolean).at(-1) ?? null;
  } catch {
    return null;
  }
}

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

/**
 * Resolves a direct audio URL for one video. The Android player client is noticeably faster
 * than the web client and still yields a URL Chromium can stream. Results are cached and
 * concurrent callers share one extraction.
 */
async function resolveAudio(videoId) {
  if (!VIDEO_ID.test(String(videoId ?? ''))) {
    return null;
  }

  const cached = audioCache.get(videoId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.url;
  }

  if (audioRequests.has(videoId)) {
    return audioRequests.get(videoId);
  }

  const request = (async () => {
    try {
      let resolved = await resolveViaWorker(videoId);

      if (!resolved && workerBroken) {
        resolved = await resolveViaCli(videoId);
      }

      if (resolved) {
        audioCache.set(videoId, {
          url: resolved,
          expiresAt: Date.now() + AUDIO_CACHE_TTL_MS,
        });
      }

      return resolved;
    } finally {
      audioRequests.delete(videoId);
    }
  })();

  audioRequests.set(videoId, request);
  return request;
}

/** Warms the audio cache one track at a time so a click starts playback immediately. */
function prefetchAudio(videoId) {
  if (!VIDEO_ID.test(String(videoId ?? ''))) {
    return Promise.resolve(false);
  }

  const cached = audioCache.get(videoId);
  if (cached && cached.expiresAt > Date.now()) {
    return Promise.resolve(true);
  }

  prefetchChain = prefetchChain
    .then(() => resolveAudio(videoId))
    .then((url) => Boolean(url))
    .catch(() => false);

  return prefetchChain;
}

async function getLyrics(videoId) {
  if (!VIDEO_ID.test(String(videoId ?? ''))) {
    return { plain: null, timed: null };
  }

  try {
    const ytmusic = await getYtMusic();
    const timed = (await ytmusic.getTimedLyrics(videoId)) ?? [];
    const lines = timed.filter((line) => typeof line.text === 'string' && line.text.trim());

    // YouTube Music sometimes omits the cue range and returns `startTime: NaN`. Treat a
    // partially or fully untimed payload as plain text; never store unparseable LRC.
    if (lines.length > 0) {
      const text = lines.map((line) => line.text);

      return lines.every((line) => Number.isFinite(line.startTime))
        ? { plain: text, timed: lines }
        : { plain: text, timed: null };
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
  ipcMain.handle('lyra:youtube:prefetch-audio', async (_event, videoId) =>
    prefetchAudio(videoId),
  );
  ipcMain.handle('lyra:youtube:lyrics', async (_event, videoId) => getLyrics(videoId));

  // Boot the Python worker while the user signs in so the first resolve is warm.
  setImmediate(() => ensureWorker());

  app.on('before-quit', () => {
    try {
      worker?.kill();
    } catch {
      // Already gone.
    }
  });
}

module.exports = { registerYoutubeIpc };
