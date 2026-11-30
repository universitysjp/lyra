# ADR-0005: Use YouTube Music only as an optional metadata resolver

- **Status:** Accepted
- **Date:** 2026-11-29
- **Deciders:** owner (repository maintainer)

## Context

Sinhala tracks and other regional/local libraries often have filenames or tags such as
`bambara-nade-bachi-susan-shanika-madumali.mp3` or `Justin_Bieber_-_Baby_Solo_(mp3.pm).mp3`.
LRCLIB has good lyric coverage but its search is metadata-based, so a title that contains the
artist, uses underscores/hyphens as separators, or carries a cover/site suffix can miss a record
that exists.

YouTube Music's `songs` search is noticeably better at recovering the original song from that kind
of text. It also exposes lyrics, but a 109-track Sinhala probe found YTM lyric coverage around
46%, with false positives (a different song with the same duration). The playlist feature needs
reliable text for mood/theme extraction, not a second, weaker lyrics catalogue.

Measured on the same sample, using YouTube Music only to recover a title and then querying LRCLIB
raised LRCLIB coverage from 67% to about 76% (top-1 candidates), and yielded the correct synced or
plain record for several real examples (`Baby`, `Bambara Nade`, `Viraga Ragaya`, `Jeewithe Mage
Oya Kiyala`). A track absent from LRCLIB (for example `Nura Ananthe`) still has no lyrics; metadata
resolution cannot exceed the lyrics catalogue.

## Decision

Use YouTube Music as an **optional, best-effort metadata resolver**, never as a lyrics provider.

- The enrichment worker first runs its normal LRCLIB lookup with the local metadata.
- Only when that returns no lyrics does it call the resolver.
- The resolver searches YouTube Music's InnerTube `search` endpoint with the `songs` filter and
  returns up to `YouTubeMusic:MaxCandidates` validated candidates, ordered as YouTube Music ranks
  them.
- A candidate is accepted when its title substantially contains/is contained by the local title,
  or when it has meaningful title overlap plus matching artist and duration. Duration or artist
  alone is never enough.
- The worker retries LRCLIB with each resolved candidate in order and stops at the first lyric hit.
- YouTube Music lyrics are never fetched. LRCLIB remains the only lyrics source in this flow.
- LRCLIB also accepts a plain-text record whose duration is missing when the title is an exact
  match (`Lrclib:AllowPlainWithoutDuration`), because many regional community records have no
  duration and could otherwise never pass the score threshold. Synced lyrics keep the strict
  duration rule.
- The resolver is disabled with `YouTubeMusic:Enabled=false`; failures, non-success responses and
  timeouts return no candidates rather than failing enrichment.
- Successful and negative resolutions are cached in memory keyed by normalized title, artist and
  duration.

## Consequences

- Lyrics coverage improves without adding another lyric catalogue or changing the event contracts.
- A resolver outage only removes the fallback; it never fails an import or enrichment.
- The worker now depends on an unofficial, reverse-engineered YouTube endpoint. It can change,
  rate-limit, or be blocked per IP. It is feature-flagged, timeout-bounded, and best-effort.
- Resolved metadata is query-only: the user's local title/artist/album are never overwritten.
- Tracks absent from LRCLIB remain without lyrics. Closing that gap needs a different lyrics
  provider or a decision to use YouTube Music lyrics, which this ADR deliberately does not do.
- Candidate validation is heuristic. The title-overlap guard plus artist/duration check is the
  mitigation; the resolver must stay conservative rather than guess.

## Alternatives considered

- **Use YouTube Music lyrics as a fallback.** Rejected: lower coverage and observed false positives,
  plus different licensing/region behaviour.
- **Rely on filename/metadata normalization alone.** Rejected: formats vary too much (underscores,
  hyphens, site suffixes, covers), and normalization cannot recover an unrelated original title.
- **MusicBrainz/AcoustID canonical recording IDs.** Not rejected on merit; deferred because it
  needs audio fingerprinting and does not directly provide lyrics.
- **No metadata resolver.** Rejected: leaves avoidable LRCLIB misses for messy local metadata.
