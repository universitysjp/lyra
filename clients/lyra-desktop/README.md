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

The preload bridge already exposes `window.lyraDesktop.youtube` for search, lyrics and on-device
audio resolution. The Import tab integration is the next milestone:

- search/paste a YouTube Music song or playlist,
- fetch metadata and YTM lyrics,
- send them to the Lyra backend with `source=youtube-music` and `externalId=videoId`,
- enrich and index them for RAG.

Audio playback is resolved on the device with `yt-dlp`; set `LYRA_YTDLP_PATH` if the binary is not
on `PATH`. The official YouTube embed player is the fallback. The backend never streams YouTube
audio.

## Licensing

`ytmusic-api` is GPL-3.0. Distributing the desktop app with it makes the combined desktop app
subject to GPL-3.0; keep the source in this repository available. See
[THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md).
