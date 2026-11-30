# ADR-0007: Enrichment completion notifications use an in-process SSE hub

- **Status:** Proposed
- **Date:** 2026-11-30
- **Deciders:** owner (nuwan) / engineering agent

## Context

The desktop client imports a batch, Catalog publishes one `SongImportedEvent` per track, and the
Enrichment Worker finishes each track asynchronously. The client previously had no way to know when
the batch was done; it could only refresh the library or wait for the user to look. Polling the
catalog was rejected as noisy and laggy.

Catalog already owns the `SongEnrichedEvent` consumer and knows every user linked to an enriched
track (`TrackEnrichmentService`). The notification only needs to reach clients connected to the
same Catalog instance for the current single-instance local deployment.

## Decision

Catalog exposes `GET /api/catalog/enrichment/stream` as an authenticated SSE endpoint. A singleton
`EnrichmentEventHub` keeps per-user channels; `TrackEnrichmentService` publishes
`track.enriched` events (with `trackId` and the user's `localTrackId`) after the enrichment commit
and cache invalidation. The desktop client consumes the stream with an authenticated `fetch`
reader (EventSource cannot send the bearer token), reconnects after 3s, and reconciles pending
tracks once through `POST /api/catalog/tracks/enrichment-status` after an import or reconnect.

## Consequences

- Completion notifications arrive without polling and survive a desktop reload of the renderer.
- The hub is in-process and best-effort. It does not survive a Catalog restart, and a multi-instance
  Catalog deployment needs a shared backplane (Redis pub/sub or Postgres `LISTEN/NOTIFY`) behind
  `IEnrichmentEventHub`. Until then, notifications may be missed; the status reconciliation closes
  the gap on reconnect.
- SSE connections are long-lived and must not be buffered by the gateway or the desktop proxy.
  The endpoint disables response buffering, sends a 15-second heartbeat, and the client reconnects
  automatically. The existing per-route gateway rate limiter counts the connection once.
- The status endpoint remains useful for tests and reconciliation; it is called once per import/
  reconnect, not on a timer.
- Confirmation needed from the owner before treating this as Accepted: the single-instance,
  best-effort limitation is acceptable for the current deployment.

## Alternatives considered

- **Client polling** — simple and works across instances, but adds periodic catalog traffic, is
  laggy, and was explicitly rejected by the owner.
- **SignalR** — stronger reconnection and scale-out story, but adds a client library and a hub
  protocol for one small event type; SSE fits the browser/Electron fetch stack with no extra
  dependency.
- **EventSource with a token query parameter** — cannot set `Authorization`; putting a bearer token
  in a URL leaks it into logs, proxies, and browser history.
- **Persist per-batch completion in Catalog and expose a batch status endpoint** — would require a
  batch id on `SongImportedEvent` and cross-consumer counting; it solves reporting, not live
  delivery, and does not remove the need for a stream or polling.
- **Redis/Postgres backplane now** — the correct next step if Catalog scales out, but unnecessary
  operational surface for the current single-instance deployment.
