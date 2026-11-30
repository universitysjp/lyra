# Lyra Desktop

Standalone Electron application containing its own React renderer with the Lyra client features:
login, local import/batch, library, albums, search, AI playlist generation and settings.

It does **not** load or depend on `clients/lyra-player`.

## Layout

```
clients/lyra-desktop/
  package.json              Electron + electron-builder + renderer scripts
  src/main/index.cjs        Window + app lifecycle
  src/main/server.cjs       Serves renderer/dist and proxies /api to the gateway
  src/main/youtube.cjs      YouTube Music search/lyrics + on-device audio resolution
  src/preload.cjs           contextBridge API
  renderer/                 Standalone React app (Vite+)
    src/
    index.html
    vite.config.ts
```

## Development

Run the React renderer and Electron together:

```bash
cd clients/lyra-desktop
bun install
bun --cwd renderer install
bun run dev
```

Or run them in separate terminals:

```bash
cd clients/lyra-desktop/renderer && bun run dev
cd clients/lyra-desktop && LYRA_DEV_URL=http://localhost:3000 bun run start
```

The renderer's Vite proxy forwards `/api` to `http://localhost:5000` (the gateway).

## Production build

```bash
cd clients/lyra-desktop
bun run build
```

This builds the React renderer and packages the Electron app with `electron-builder` into
`release/`. In production the main process serves `renderer/dist` and proxies `/api` to
`LYRA_GATEWAY_URL` (default `http://localhost:5000`), so login, import, enrichment and RAG work
exactly as they do in the web client.

## YouTube Music

The Import tab has two modes: **Local files** and **YouTube Music**. In YouTube mode:

- search as you type, with explicit loading and error states,
- switch between songs and playlists,
- mark results and import one, several, or a whole playlist,
- play a result on this device (`yt-dlp`, with the YouTube embed fallback),
- import metadata and YTM lyrics through the normal catalog batch endpoint.

The catalog marks YTM tracks with `localTrackId = youtube:<videoId>` and the event carries
`source=youtube-music`, `externalId`, and optional plain/synced lyrics. The enrichment worker uses
the supplied lyrics instead of LRCLIB and runs the same AI/embedding pipeline as local imports.
Library and RAG playback detect the `youtube:` prefix and stream the track on the device.

Stream URLs are cached for ten minutes and resolved once per track, so replaying a track starts
immediately. The first resolve shows a global “Starting stream” state plus a per-row
“Starting stream…” indicator and ignores duplicate clicks. Rows are prefetched on hover and the
first streamed library row is warmed after load, so a normal click starts playback without waiting
for extraction.

Resolution runs through a long-lived Python worker (`src/main/yt_dlp_worker.py`) that imports
`yt_dlp` once and answers URL requests over stdin/stdout. That removes the several-second Python
and extractor startup paid by a fresh CLI invocation. The worker uses the Android player client and
falls back to the `youtube-dl-exec` CLI when Python or the worker is unavailable. Requests time out
after 20 seconds instead of hanging.

Lyrics load by `localTrackId`, so they work for library rows and RAG playlist rows. When the
catalog has no lyrics yet (or the request fails), streamed tracks fall back to the on-device YTM
client, which also covers previews that have not been imported. YouTube Music sometimes omits cue
times; those lyrics are stored as plain text instead of LRC, and legacy `[NaN:00NaN]` rows are
shown as plain lines rather than disappearing.

The backend never streams YouTube audio. `youtube-dl-exec` supplies the `yt-dlp` binary; set
`LYRA_YTDLP_PATH` to override it and `LYRA_PYTHON` to choose the Python executable used by the
warm worker (defaults to `python3`, or `python` on Windows).

## Licensing

`ytmusic-api` is GPL-3.0. Distributing the desktop app with it makes the combined desktop app
subject to GPL-3.0; keep the source in this repository available. See
[THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md).
