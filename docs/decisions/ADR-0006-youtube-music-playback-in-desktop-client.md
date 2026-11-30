# ADR-0006: YouTube Music playback lives in the desktop client

- **Status:** Accepted
- **Date:** 2026-11-30
- **Deciders:** owner (repository maintainer)

## Context

Lyra needs one desktop application that plays both the user's local files and YouTube Music. The
web client was only a reference; browser CORS, autoplay rules and the absence of a Node runtime
make it a poor place for YouTube Music search and audio resolution.

Lyra's backend must stay metadata-first: audio files never leave the device, and RAG playlists run
over tracks the user owns or links. YouTube stream URLs are signed, expiring and often IP-bound, so
resolving them centrally would make playback fragile, concentrate bot-check/rate-limit exposure on
the server, and increase ToS risk.

## Decision

- Add `clients/lyra-desktop`, a standalone Electron application with its own React renderer
  under `renderer/`. It does not load or depend on `clients/lyra-player`.
- The renderer keeps the existing Lyra client features: login, local import/batch, library,
  albums, search, AI playlist generation and settings.
- Electron's main process serves the built renderer from disk, proxies `/api` to the Lyra
  gateway, and exposes a preload bridge for YouTube Music search/lyrics and on-device audio
  resolution.
- YouTube Music search and lyrics use `ytmusic-api` in the Electron main process.
- Audio is resolved on-device with the bundled `youtube-dl-exec`/`yt-dlp`; if that is unavailable,
  playback falls back to the YouTube embedded player.
- The backend never resolves, proxies or caches YouTube audio streams.
- Lyra's backend remains responsible for linking/importing metadata, YTM lyrics storage,
  enrichment, embeddings and playlist RAG.

## Consequences

- The desktop app has the same login/import/library/RAG features as the web client without a
  runtime dependency on it.
- Local and YouTube Music tracks can share one desktop queue, controls and lyrics view.
- Browser CORS and autoplay constraints no longer affect YouTube Music support.
- The desktop app uses the bundled `youtube-dl-exec`/`yt-dlp` for audio-only playback (or
  `LYRA_YTDLP_PATH`); otherwise the embedded player is used.
- `ytmusic-api` is GPL-3.0. Distributing the desktop app with it makes the combined desktop
  application subject to GPL-3.0; the source remains in this repository.
- YouTube changes can still break search/playback; the app must keep the embed fallback and be
  updatable independently.
- Linking YouTube Music tracks into Lyra's catalog and RAG still needs a backend `Source`/
  `ExternalId` model, an import endpoint, and source-aware RAG responses.

## Alternatives considered

- **Resolve streams in the backend.** Rejected: expiring/IP-bound URLs, centralized bot checks,
  operational and legal risk.
- **Keep the React web client only.** Rejected for this feature: CORS, no Node runtime, and no
  reliable audio-only playback.
- **Use `play-dl` for playback.** Not chosen: it failed during verification (`Invalid URL` from
  `stream_from_info` and a YouTube header error), while `yt-dlp` worked.
- **Tauri instead of Electron.** Viable long-term and closer to Limusic, but Electron lets the
  current JavaScript tooling and `ytmusic-api` run directly with less rewrite.
