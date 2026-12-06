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
  src/main/backend.cjs      Docker stack lifecycle + status IPC
  src/main/backend-env.cjs  Per-install secrets, signing key, compose env
  src/main/single-instance.cjs  Single-instance lock and window focus
  src/preload.cjs           contextBridge API
  assets/icons/             Lyra SVG, PNG, ICO, and ICNS app icons
  backend/                  Desktop-owned compose stack + image Dockerfile
  scripts/backend.cjs       CLI for the same stack during development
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

Lyra allows only one desktop process. Launching it again restores and focuses the existing window;
closing the last window continues to follow the platform behavior (the app stays active on macOS).
Settings → Local backend shows the desktop version and the backend image tag used by that install.
These desktop-only details and controls are omitted when the renderer is opened in a regular browser.

## Local backend

Settings → **Local backend** (also shown on the login screen) starts the real Lyra stack in Docker on this computer. The main
process detects Docker, writes per-install secrets and an RSA signing key into `~/.lyra/backend`
(shared with the development CLI; override with `LYRA_BACKEND_DATA_DIR`), runs `docker compose`,
and waits for the Gateway `/health/ready` endpoint. The renderer keeps using relative `/api` URLs;
the main process proxies them to the local Gateway.

Only the Gateway is published, on `127.0.0.1:47822` by default. PostgreSQL, RabbitMQ, Redis, and
the services stay on the compose network. The stack uses Docker named volumes, so a restart keeps
the library and accounts. **Stop backend** shuts the containers down without deleting volumes; the
**Keep running after Lyra quits** option leaves them up.

Docker Desktop (or another Linux-container runtime) is required. The full stack needs roughly
1–2 GB of RAM. A source checkout builds images tagged `:dev` on first start; the packaged app
pulls images tagged with its own version, which can be several hundred MB on the first run.

```bash
cd clients/lyra-desktop

bun run backend:up     # build images from this checkout and start
bun run backend:status # docker compose ps
bun run backend:logs   # follow logs
bun run backend:down   # stop, keep volumes
```

When running `bun run dev` against this stack, set `VITE_BACKEND_URL=http://127.0.0.1:47822` in
`renderer/.env`; the Vite proxy defaults to `http://localhost:5000` for an external gateway.

Set `LYRA_RAG_API_KEY` to a real deployment-wide embedding key to use AI playlist generation.
Without it, the RAG service starts but embedding calls fail; import, library, lyrics, and
enrichment still work. You can also set `LYRA_REGISTRY`, `LYRA_IMAGE_TAG`, and
`LYRA_GATEWAY_PORT` to point the stack elsewhere.

## Releases

A `v<semver>` tag runs `.github/workflows/release.yml`. It builds macOS (arm64/x64), Windows
(x64), and Linux (x64) packages with the tag version, pushes multi-arch backend images to GHCR,
and attaches the installers and `SHA256SUMS.txt` to the GitHub release. Prerelease versions remain
marked as prereleases. The workflow can also be dispatched manually with an existing `v<semver>`
tag; rerunning it uploads/replaces matching assets on that tag's release rather than creating a
duplicate release.

Make the `lyra-*` GHCR packages public once in the package settings; otherwise local backend start
cannot pull them anonymously. Builds are unsigned until real signing credentials are configured;
macOS Gatekeeper and Windows SmartScreen will warn. Signing is not simulated or bypassed.

## YouTube Music

The Import tab has two modes: **Local files** and **YouTube Music**. In YouTube mode:

- search as you type, with explicit loading and error states,
- switch between songs and playlists,
- mark individual results with the per-row checkbox, or use select-all,
- use the “Import selected (N)” button in the toolbar above the results; selected songs are sent as
  one metadata batch,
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

## Playlists and the player bar

A generated playlist’s **Play** button streams the first `youtube:` track, and Next, Previous and
auto-advance resolve the following stream on demand. The resolved URL is stored in the in-memory
queue and the next track is prefetched, so a playlist keeps playing without the “streamed from
YouTube Music” prompt.

The bottom bar keeps its seek and volume controls visible at narrow window widths. The chevron
collapses it to a mini now-playing pill; clicking the pill reopens it. The hidden state is stored
in `localStorage`. The Electron window is sized to the primary display work area, so the fixed
player is never pushed below the screen on short displays.

Generated playlists can be saved on this device from the result header. The saved list shows each
playlist’s track count and duration, and supports reopening and deleting. Saved playlists live in
`localStorage` under `lyra.playlists.saved`; they are not uploaded.

The local import preview uses fixed table columns; long filenames truncate with an ellipsis and
show the full title on hover instead of overlapping the artist column.

## Enrichment notifications

After a batch import the renderer subscribes to `GET /api/catalog/enrichment/stream` and shows an
“Enriching your library” toast with live progress, then an “Enrichment complete” toast. The stream
is SSE; a one-shot `POST /api/catalog/tracks/enrichment-status` reconciliation runs after an import
or reconnect so tracks that finished before the connection opened are still counted.

## Navigation and account feedback

Entering **Library** or **Albums** re-fetches that view in place; the cached grid or page stays visible until the fresh response arrives. The album projection is refreshed on every Albums/Album entry, and the library page refresh is skipped only for the very first load where the provider fetch is already in flight.

Registration validates the password policy before calling Identity: at least 8 characters, one uppercase letter, one lowercase letter, and one number. Identity's validation payload is mapped to inline email/password errors, including "account already exists", duplicate email, and the individual password requirements. General failures (rate limit, lockout, gateway unreachable) stay in the banner.

## Licensing

`ytmusic-api` is GPL-3.0. Distributing the desktop app with it makes the combined desktop app
subject to GPL-3.0; keep the source in this repository available. See
[THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md).
