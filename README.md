# Lyra

**Lyra** is an event-driven .NET microservices backend for an AI-powered local music mobile application. Audio files never leave the user's device — the Flutter mobile client extracts ID3 metadata from locally stored tracks and syncs it in batches to Lyra, which enriches each track asynchronously (lyrics, mood/theme tagging). `Lyra.PlaylistRag.Api` turns that enriched catalog into vector embeddings and generates custom playlists from the user's own tracks through Retrieval-Augmented Generation (RAG).

## Table of Contents

- [Core Concept](#core-concept)
- [Architecture](#architecture)
- [Services](#services)
- [Technology Stack](#technology-stack)
- [Solution Layout](#solution-layout)
- [Getting Started](#getting-started)
- [Contributing](#contributing)
- [Documentation](#documentation)
- [License](#license)

## Core Concept

1. The Flutter mobile app reads local audio files and extracts ID3 metadata (title, artist, duration, etc.) — **no audio data is ever uploaded**.
2. Metadata is synced in batches to `Lyra.Catalog.Api`, deduplicated via a deterministic `TrackFingerprint` (SHA-256 of normalized `Title + Artist + DurationSeconds`), and stored for fast retrieval.
3. A `SongImportedEvent` is published to RabbitMQ, triggering asynchronous enrichment by `Lyra.Enrichment.Worker`:
   - Fetch plain and synced lyrics from [LRCLIB](https://lrclib.net/). Metadata is normalized for the query only (file extensions and noise such as `(mp3.pm)`, `(feat. …)` and `(Cover)` are stripped), then an exact lookup is attempted. If LRCLIB returns `404`, the v2 search endpoint supplies candidate metadata which is scored title-first (55% title, 30% duration, 15% artist) before the best qualifying candidate is fetched. A plain record without a duration is accepted when its title is an exact match; synced lyrics keep the strict duration rule.
   - If LRCLIB still has no lyrics, an optional **YouTube Music metadata resolver** searches its `songs` category for the canonical title/artist, validates the candidate against the local title/artist/duration, and retries LRCLIB with it. YouTube Music is never asked for lyrics; it only repairs messy metadata.
   - Store whatever lyrics were found **before** resolving the AI provider, so a missing/broken AI connection never loses successful lyrics.
   - Categorize mood, themes, and energy level via an LLM using `Microsoft.Extensions.AI` and the caller's encrypted, per-user AI provider connection.
4. A `SongEnrichedEvent` is published and consumed independently by `Lyra.Catalog.Api` (marks tracks enriched and invalidates linked users' cached libraries) and by `Lyra.PlaylistRag.Api` (upserts vector embeddings into PostgreSQL `pgvector`). `Lyra.PlaylistRag.Api` also consumes `SongImportedEvent` to keep a per-user `(UserId, TrackId) → LocalTrackId` ownership map.
5. Users prompt the RAG endpoint (`POST /api/playlists/generate`) to generate custom playlists drawn exclusively from their own local catalog. The service resolves the caller's encrypted AI connection, rewrites the prompt into filters plus a semantic query, searches `vector_db` scoped to the caller, and returns the caller's `LocalTrackId`s. The React client exposes the flow under **Create playlist**.

## Architecture

Lyra follows a **database-per-service** microservices architecture with asynchronous, event-driven communication via RabbitMQ (MassTransit), synchronous public request routing via a YARP API gateway, and authenticated private service-to-service gRPC over HTTP/2.

```
                         ┌──────────────────┐
 Flutter Mobile Client ─▶│   Lyra.Gateway    │  (YARP reverse proxy, JWT, rate limiting)
                         └─────────┬─────────┘
                 ┌─────────────────┼─────────────────────┐
                 ▼                 ▼                      ▼
       Lyra.Identity.Api   Lyra.Catalog.Api      Lyra.PlaylistRag.Api
        (identity_db)        (catalog_db)         (vector_db)
                                   │   ▲                    ▲
                        SongImportedEvent │          SongEnrichedEvent
                                   ▼   │                    │
                           Lyra.Enrichment.Worker ──────────┘
                         (LRCLIB + LLM mood/tag extraction)

               RabbitMQ (MassTransit)   ◀──── event backbone ────▶
               Redis                    ◀──── catalog cache-aside
```

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for a detailed breakdown of each service, its responsibilities, and data contracts.

## Services

| Service | Type | Responsibility | Database |
|---|---|---|---|
| `Lyra.Contracts` | Class Library | Shared event/DTO definitions and private gRPC protobuf contracts (`SongImportedEvent`, `SongEnrichedEvent`) | — |
| `Lyra.Gateway` | ASP.NET Core + YARP | Single entry point; JWT validation, rate limiting, routing | — |
| `Lyra.Identity.Api` | ASP.NET Core Web API | Registration, login, JWT issuance, encrypted per-user AI provider connections, private gRPC lookup | `identity_db` |
| `Lyra.Catalog.Api` | ASP.NET Core Web API | Batch track ingestion, dedup, fuzzy search, Redis cache-aside, enrichment state | `catalog_db` |
| `Lyra.Enrichment.Worker` | Background Worker Service | Lyrics fetch (LRCLIB exact + fuzzy fallback) + LLM mood/theme/energy extraction | — |
| `Lyra.PlaylistRag.Api` | ASP.NET Core Web API | Event ingestion into `vector_db`, deployment-wide embeddings, user-scoped `pgvector` search, and `POST /api/playlists/generate` | `vector_db` |

## Technology Stack

- **Runtime:** .NET 10.0 (C# 14), ASP.NET Core Minimal APIs
- **Database:** PostgreSQL 17 (`pgvector/pgvector:pg17`) via `Npgsql.EntityFrameworkCore.PostgreSQL` and `Pgvector.EntityFrameworkCore`
- **Messaging:** RabbitMQ 4 via `MassTransit.RabbitMQ` v8.5.x (Apache 2.0 — do **not** upgrade to the commercial v9 line)
- **Caching:** Redis 7 via `Microsoft.Extensions.Caching.StackExchangeRedis`
- **AI:** `Microsoft.Extensions.AI`, backed by cloud providers (e.g. Gemini/OpenAI) — no local Ollama inference, due to host RAM constraints
- **Gateway:** `Yarp.ReverseProxy`

## Solution Layout

```
Lyra.slnx
Lyra.Contracts/
Lyra.Gateway/
Lyra.Identity.Api/
Lyra.Catalog.Api/
Lyra.AI/                 # Shared Microsoft.Extensions.AI provider adapter
Lyra.Enrichment.Worker/
Lyra.PlaylistRag.Api/     # RAG event ingestion, embeddings, and playlist generation
clients/lyra-player/      # React/Vite reference client used to exercise the backend
clients/lyra-desktop/     # Electron player for local files + YouTube Music on the device
tests/
  Lyra.Identity.Api.Tests/
  Lyra.Catalog.Api.Tests/
  Lyra.AI.Tests/
  Lyra.Enrichment.Worker.Tests/
  Lyra.PlaylistRag.Api.Tests/
docs/
  ARCHITECTURE.md
docker-compose.yml
.env.example        # secrets template; copy to .env (gitignored)
AGENTS.md
README.md
CONTRIBUTING.md
CHANGELOG.md
```

> **Note:** Lyra is in early scaffolding. Projects are added incrementally to `Lyra.slnx`; see [`CHANGELOG.md`](CHANGELOG.md) for current progress.

## Getting Started

### Prerequisites

- [.NET 10 SDK](https://dotnet.microsoft.com/download) — the exact SDK is pinned in [`global.json`](global.json) (`10.0.404`)
- [Docker](https://www.docker.com/) & Docker Compose (for PostgreSQL, RabbitMQ, Redis)
- An API key for your chosen `Microsoft.Extensions.AI` provider (e.g. Gemini or OpenAI)

### Clone, Restore & Configure Secrets

```bash
git clone <repository-url>
cd Lyra
dotnet restore Lyra.slnx
cp .env.example .env   # then edit .env with your local credentials
```

All usernames, passwords, and connection strings live in the repository-root `.env` file, which is **gitignored** (never commit it). `.env.example` is the committed template documenting every variable. Docker Compose reads `.env` automatically, and in local development `Lyra.Identity.Api`, `Lyra.Catalog.Api`, and `Lyra.Enrichment.Worker` load it via [DotNetEnv](https://www.nuget.org/packages/DotNetEnv), mapping `Section__Key` variables (e.g. `ConnectionStrings__IdentityDb`, `RabbitMq__Password`) onto standard .NET configuration. Outside Development the services read injected environment variables only and never look for a `.env` file. No credentials are stored in `appsettings*.json`.

### Run Infrastructure Dependencies

```bash
docker compose up -d postgres rabbitmq redis
```

### Build & Test

```bash
dotnet build Lyra.slnx
dotnet test Lyra.slnx
```

### Run a Service

```bash
dotnet run --project Lyra.Catalog.Api
```

### Catalog API

All catalog endpoints require a bearer token issued by `Lyra.Identity.Api`. Through the gateway, call `http://localhost:5000/api/catalog/...`.

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/api/catalog/tracks/batch` | Import up to 500 local track metadata items. Returns `202` with `submitted`/`imported`/`duplicates` counts. |
| `GET` | `/api/catalog/tracks` | Paged library (`page`, `pageSize`; defaults `1`/`50`, max page size `200`), newest first, served from Redis cache-aside. |
| `GET` | `/api/catalog/tracks/search?q=` | Fuzzy title/artist search via `pg_trgm`, ordered by similarity. Blank `q` returns `400`. |
| `GET` | `/api/catalog/tracks/{trackId}/lyrics` | Plain and synced (LRC) lyrics for one owned track. Always scoped through the caller's `user_tracks` link; returns `404` for tracks the caller does not own. |

Batch imports are deduplicated by a server-computed `TrackFingerprint`. A global `tracks` table stores unique tracks, while `user_tracks` links users to what they imported, so repeated syncs never duplicate a library. One `SongImportedEvent` is published per newly linked track through the MassTransit EF Core outbox.

Once `Lyra.Enrichment.Worker` finds lyrics, it publishes `SongLyricsFetchedEvent` immediately. `Lyra.Catalog.Api` stores the plain/synced text plus LRCLIB's resolved title, artist, album, duration, and instrumental flag **without** marking the track enriched. When the AI step later succeeds, `SongEnrichedEvent` fills the mood/themes/energy/summary and flips `isEnriched` to `true`. The resolved metadata is stored separately from the original local ID3 values because downloaded/local metadata is often wrong; downstream playlist generation can use the canonical LRCLIB fields. A duplicate enrichment is ignored for data purposes but still invalidates cache so recovery is idempotent. Library responses expose `hasLyrics` / `hasSyncedLyrics` so the client knows what can be displayed without shipping lyrics in every page.

### AI Provider Configuration

Enrichment needs an LLM, and each user supplies their own provider credentials (BYOK). Keys are encrypted at rest in `identity_db`; they are never stored in `.env`, Redis, or returned by the API.

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/auth/ai-connection` | Returns non-secret metadata (`provider`, `model`, `openCodePlan`, timestamps). `404` when unconfigured. |
| `PUT` | `/api/auth/ai-connection` | Creates or replaces the connection with `provider`, `model`, `apiKey`, and optional `openCodePlan`. |
| `DELETE` | `/api/auth/ai-connection` | Removes the connection. |

Supported providers are `OpenAI`, `Gemini`, `OpenCode`, and `Anthropic`. The React client exposes these under **Settings → AI provider** (`/settings`). The Worker reads the caller's connection from Identity over the private gRPC endpoint using `InternalServices__ApiKey`, so both services must share the same key value.

For `OpenCode`, choose a model that is eligible for external clients on the selected plan. OpenCode free-tier chat models are not available to external clients such as Lyra, so a free model name fails enrichment even though the connection saves successfully.

### RAG Embeddings

Playlist generation uses a **deployment-wide embedding model**, separate from each user's chat connection:

```env
Rag__Provider=OpenCode
Rag__OpenCodePlan=Go
Rag__Model=text-embedding-3-small
Rag__Dimensions=1536
Rag__ApiKey=<your OpenCode Go key>
```

`text-embedding-3-small` produces 1536-dimensional vectors, matching the `vector(1536)` column and HNSW index in `vector_db`. The embedding key is used only by `Lyra.PlaylistRag.Api`; user BYOK connections remain for prompt rewriting and playlist selection. The service fails fast if the provider, model, dimensions, or key are invalid.

### Run the Enrichment Pipeline

Run Identity, Catalog, PlaylistRag, and the Worker together (RabbitMQ, PostgreSQL, and Redis must be up):

```bash
dotnet run --project Lyra.Identity.Api     # REST :5001, internal gRPC :5004
dotnet run --project Lyra.Catalog.Api      # REST :5002
dotnet run --project Lyra.PlaylistRag.Api  # REST :5003
dotnet run --project Lyra.Enrichment.Worker
```

Then:

1. Register/login through Identity and save an AI provider connection (`PUT /api/auth/ai-connection`) or use **Settings → AI provider** in the React client.
2. Import a track batch through Catalog.
3. Watch the Worker log for the lyrics lookup, `SongLyricsFetchedEvent` publish, LLM extraction, and `SongEnrichedEvent` publish.
4. Read the library again; the track is returned with `isEnriched: true` and cached pages were invalidated.

Changing `InternalServices__ApiKey` in `.env` requires restarting Identity (it reads the key at startup). The Worker reconnects automatically.

LRCLIB matching is configurable in `Lyra.Enrichment.Worker/appsettings.json` under `Lrclib`:

| Setting | Default | Purpose |
|---|---|---|
| `MaxFuzzyCandidates` | `25` | Safety cap on ranked candidates kept after scoring the complete v2 result set. |
| `MaxCandidateDetailFetches` | `3` | How many highest-scoring eligible candidates are fetched until one returns usable lyrics. |
| `FuzzyMatchThreshold` | `85` | Minimum combined score on the 0–100 scale. Candidates below it are never fetched. |
| `DurationToleranceSeconds` | `20` | Duration window used by the 30% duration component; lower it for stricter synced-lyric alignment. |
| `AllowPlainWithoutDuration` | `true` | Accept a plain-text record with a missing duration when the title is an exact match. Synced lyrics keep the duration rule. |
| `PlainFallbackTitleThreshold` | `0.9` | Title similarity required by that plain-text fallback. |
| `SuccessCacheMinutes` | `1440` | In-memory cache lifetime for successful lookups. |
| `NotFoundCacheMinutes` | `360` | In-memory cache lifetime for definitive not-found results. |

Transient failures (`408`, `429`, `5xx`, network timeouts) are never cached; they surface as `LrclibRequestException` so MassTransit retries them.

### YouTube Music metadata resolver

`Lyra.Enrichment.Worker` can use YouTube Music’s public search only to recover a canonical song title/artist when the local metadata is messy. It never fetches lyrics from YouTube Music; LRCLIB remains the lyrics source. It is best-effort and only runs after a local LRCLIB miss.

| Setting | Default | Purpose |
|---|---|---|
| `Enabled` | `true` | Turn the resolver off without changing code. |
| `MaxCandidates` | `3` | Validated YTM results tried against LRCLIB, in order. |
| `TitleSimilarityThreshold` | `0.9` | Title overlap needed to accept a candidate outright. |
| `ArtistSimilarityThreshold` | `0.5` | Artist overlap needed when the title match is weaker. |
| `DurationToleranceSeconds` | `5` | Duration window used with the artist signal. |
| `SuccessCacheMinutes` | `1440` | Resolution cache lifetime. |
| `NegativeCacheMinutes` | `360` | Cache lifetime for a “no confident match” result. |

The resolver is an unofficial InnerTube integration and can be blocked or changed by YouTube. Failures return no candidate and never fail enrichment. See [ADR-0005](docs/decisions/ADR-0005-youtube-music-metadata-resolver.md).

### Run the React Client

The client uses Vite+ (`vp`) as its single toolchain: the dev server, production build, Vitest tests, Oxlint, and Oxfmt all come from the `vite-plus` dependency. There is no separate `vite`, `vitest`, or `prettier` install.

```bash
cd clients/lyra-player
bun install
bun run dev        # http://localhost:3000, proxies /api to http://localhost:5000
bun run check      # format check + lint + type check
bun run test       # Vitest
bun run build      # production build
```

Set `VITE_BACKEND_URL` in a local `.env.local` file to point the dev proxy at a different gateway.

### Run the Desktop App

The Electron client (`clients/lyra-desktop`) plays local files and YouTube Music on the device. The backend is not involved in searching or streaming.

```bash
cd clients/lyra-desktop
bun install
bun run start
```

Install `yt-dlp` for audio-only YouTube Music playback (or set `LYRA_YTDLP_PATH`). The desktop app ships it through `youtube-dl-exec`, so a system install is normally not required. Without it, the app uses the YouTube embedded player. See [`clients/lyra-desktop/README.md`](clients/lyra-desktop/README.md) and [ADR-0006](docs/decisions/ADR-0006-youtube-music-playback-in-desktop-client.md).

#### Run the backend locally

The desktop app can start the real Lyra stack on this computer instead of using an external gateway. Open **Settings → Local backend → Start backend** (also available on the login screen before signing in); the Electron main process checks Docker, starts the compose stack, and waits for `/health/ready` before reporting **Running**. This needs Docker Desktop (or another Linux-container runtime). A source checkout builds `:dev` images on first start; the packaged app pulls versioned images from GHCR.

The stack is the same one described in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md): PostgreSQL with `pgvector`/`pg_trgm`, RabbitMQ, Redis, Identity, Catalog, Enrichment Worker, Playlist RAG, and the Gateway. Only the Gateway is published, on `127.0.0.1:47822` by default. Data lives in Docker named volumes. Per-install secrets and the Identity signing key live in `~/.lyra/backend` (override with `LYRA_BACKEND_DATA_DIR`) and are shared by the app and `backend:up`.

```bash
cd clients/lyra-desktop
bun install
bun install --cwd renderer
bun run backend:up     # build local images and start the stack
bun run backend:logs   # follow container logs
bun run backend:down   # stop the stack, keep volumes
```

The first release must make its GHCR packages public once (package settings → **Change visibility**), otherwise the desktop app cannot pull them anonymously.

`backend:up` builds the same `:dev` images, uses the same compose project and credentials, and reuses the same volumes as the desktop app. The packaged app runs images whose tag equals its own version. Set `LYRA_RAG_API_KEY` to a real embedding key if you want AI playlist generation; otherwise the RAG service starts but embedding calls fail, while import, library, lyrics, and enrichment still work. See [ADR-0008](docs/decisions/ADR-0008-desktop-local-backend-via-docker.md).

`ytmusic-api` is GPL-3.0; distributing the desktop app with it makes the combined desktop app subject to GPL-3.0. See [`clients/lyra-desktop/THIRD-PARTY-NOTICES.md`](clients/lyra-desktop/THIRD-PARTY-NOTICES.md).

### Local Files and Lyrics in the React Client

The React reference client stores attached audio `File` objects in IndexedDB, keyed by the same `localTrackId` the importer generates. This survives page reloads, so library rows stay playable instead of reverting to **Attach file**. Use **Connect local files** on the library page to relink files imported before persistence existed; files are matched by name, size, and last-modified timestamp.

When a track is playing, the player exposes a lyrics button. Synced LRC lines highlight and auto-scroll with playback and can be clicked to seek; plain lyrics are rendered as static text. The panel fetches only the current track's lyrics from the dedicated endpoint.

### Generate a Playlist in the React Client

Open **Create playlist** (`/playlists`) after at least one track has been enriched. Enter a mood, activity, or kind of sound, choose a track count, and select **Build playlist**. The client calls `POST /api/playlists/generate` through the Gateway and renders the returned title, description, reasons, and tracks. Playback uses the caller's own local files, just like library playback.

Generation is intentionally strict: a missing AI provider returns `409`, an unindexed library returns `409`, and invalid model output returns `502` rather than a fallback playlist. Prompt rewrites and track selection use the signed-in user's BYOK chat connection; query embeddings use the deployment-wide `Rag__ApiKey`.

## Contributing

Contributions are welcome. Please read [`CONTRIBUTING.md`](CONTRIBUTING.md) before opening a pull request.

Every push to `main` and every pull request runs [`.github/workflows/ci.yml`](.github/workflows/ci.yml): the backend is restored, built with warnings as errors, and tested (the PostgreSQL integration tests use Testcontainers); the React client and the desktop renderer are checked, tested, and built; the unpacked desktop package is produced; and every backend Docker image is built from the shared Dockerfile.

CI caches NuGet and Bun dependencies and retains test results and the unpacked desktop build as
workflow artifacts for 14 days. The desktop release workflow supports `v<semver>` tags and manual
dispatch for an existing tag; releases include `SHA256SUMS.txt` and prerelease tags stay marked
as prereleases. Builds are unsigned until real signing credentials are configured, so macOS
Gatekeeper and Windows SmartScreen may warn.

Pushing a `v<semver>` tag runs [`.github/workflows/release.yml`](.github/workflows/release.yml). It stamps the tag version into the desktop packages, builds unsigned macOS (arm64 and x64), Windows (x64), and Linux (x64) installers, publishes multi-arch backend images to GHCR with the same version, and attaches the installers to the GitHub release. macOS signing and notarization are not configured yet, so Gatekeeper will warn until signing credentials are added.

## Documentation

- [`AGENTS.md`](AGENTS.md) — conventions and guardrails for AI coding agents working in this repository.
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — detailed service/event architecture.
- [`docs/decisions/`](docs/decisions/README.md) — architecture decision records (why the boundaries are where they are).
- [`docs/plans/`](docs/plans/README.md) — historical implementation plans kept for provenance.
- [`CONTRIBUTING.md`](CONTRIBUTING.md) — contribution workflow and coding standards.
- [`CHANGELOG.md`](CHANGELOG.md) — notable changes across versions.

## License

See [`LICENSE.md`](LICENSE.md).
