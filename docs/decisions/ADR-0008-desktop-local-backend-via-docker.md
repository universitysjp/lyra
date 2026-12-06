# ADR-0008: The desktop app runs the real backend through Docker

- **Status:** Accepted
- **Date:** 2026-12-06
- **Deciders:** owner (repository maintainer)

## Context

Lyra is a database-per-service platform: Gateway, Identity, Catalog, Enrichment Worker, and Playlist RAG, plus PostgreSQL with `pgvector`/`pg_trgm`, RabbitMQ, and Redis. The desktop client currently needs an externally started backend, which means a user must clone the repository, create a `.env`, install the .NET SDK, and run several processes.

We considered hosting .NET inside Electron (Native AOT plus an FFI such as `koffi`, or `node-api-dotnet`). That works for a small native library, but not for this backend: the services need a broker, two database schemas with Postgres extensions, migrations, gRPC, and long-running consumers. Embedding them would mean replacing the infrastructure that defines the architecture.

## Decision

- Package every .NET service as a container image from one Dockerfile with a `PROJECT` build argument.
- Publish versioned multi-arch (`linux/amd64`, `linux/arm64`) images to GHCR on a `v*` tag, using the same version as the desktop release.
- Ship a desktop-owned compose stack under `clients/lyra-desktop/backend/` that runs PostgreSQL, RabbitMQ, Redis, Identity, Catalog, Enrichment Worker, Playlist RAG, and the Gateway.
- The Electron main process manages the stack: it detects Docker, generates per-install secrets and an Identity signing key, starts compose, waits for the Gateway health endpoint, and stops the stack on quit unless the user keeps it running.
- Only the Gateway publishes a port, bound to `127.0.0.1`. The renderer keeps using relative `/api` URLs through the existing main-process proxy.
- The local stack runs with `ASPNETCORE_ENVIRONMENT=Development` so the development-only database migrations and HTTP gRPC loopback work. This is a local compose profile, not a production deployment model.
- Desktop Settings exposes start/stop, auto-start, keep-running, and error states. `bun run backend:up` provides the same stack for development from source.
- A desktop release is opt-in for local mode; the app still works against an external gateway when Docker is unavailable.

## Consequences

- Local backend mode has production-parity behaviour: `pgvector`, `pg_trgm`, RabbitMQ, Redis, the outbox, and the service boundaries are unchanged.
- Docker Desktop (or another Linux-container runtime) is required for local mode. The app cannot bundle a container runtime.
- The first start pulls several hundred MB of images and needs roughly 1–2 GB of RAM for the full stack.
- Playlist generation needs a deployment-wide embedding key (`LYRA_RAG_API_KEY`); without one the RAG service starts but embedding calls fail, while library, import, and enrichment continue.
- The desktop release and backend image tags must move together. A desktop version runs images of the same version; development uses locally built `:dev` images.
- This does not make the backend available offline, and it does not remove the loopback Gateway port.
- macOS and Windows installers are unsigned until signing credentials are added; users see the usual OS warnings.

## Alternatives considered

- **Native AOT plus `koffi` in Electron.** Rejected for the backend: no PostgreSQL extensions, no RabbitMQ, and a rewrite of the service topology. Kept as a possible route for small local helpers.
- **`node-api-dotnet` hosting the CLR in Node.** Rejected for the same reason, and it bundles the .NET runtime.
- **One all-in-one backend container.** Simpler process lifecycle, but a custom image with multiple daemons and a topology that diverges from production.
- **SQLite/in-memory rewrite for desktop.** No Docker requirement and faster startup, but loses `pgvector`, `pg_trgm`, RabbitMQ semantics, and the database-per-service boundary.
- **Remote backend only.** Best for online users, but does not satisfy running the backend locally.