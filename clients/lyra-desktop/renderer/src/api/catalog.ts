import type { LyraClient } from './http';
import type {
  EnrichmentStatusDto,
  ImportTracksResponse,
  PagedResponse,
  TrackDto,
  TrackLyricsDto,
  TrackMetadataItem,
} from '../types/lyra';

export interface CatalogApi {
  listTracks(
    page: number,
    pageSize: number,
    signal?: AbortSignal,
  ): Promise<PagedResponse<TrackDto>>;
  searchTracks(query: string, signal?: AbortSignal): Promise<TrackDto[]>;
  importTracks(tracks: TrackMetadataItem[], signal?: AbortSignal): Promise<ImportTracksResponse>;
  getTrackLyrics(trackId: string, signal?: AbortSignal): Promise<TrackLyricsDto>;
  getTrackLyricsByLocalId(localTrackId: string, signal?: AbortSignal): Promise<TrackLyricsDto>;
  getEnrichmentStatus(
    localTrackIds: string[],
    signal?: AbortSignal,
  ): Promise<EnrichmentStatusDto[]>;
  /** Opens the Catalog SSE stream of live enrichment events. */
  getEnrichmentStream(signal?: AbortSignal): Promise<Response>;
}

/** Lyra.Catalog.Api endpoints exposed through the gateway. */
export const createCatalogApi = (client: LyraClient): CatalogApi => ({
  listTracks(page, pageSize, signal) {
    const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });

    return client.request<PagedResponse<TrackDto>>(`/api/catalog/tracks?${params}`, { signal });
  },

  searchTracks(query, signal) {
    const params = new URLSearchParams({ q: query });

    return client.request<TrackDto[]>(`/api/catalog/tracks/search?${params}`, { signal });
  },

  importTracks(tracks, signal) {
    return client.request<ImportTracksResponse>('/api/catalog/tracks/batch', {
      method: 'POST',
      body: { tracks },
      signal,
    });
  },

  getTrackLyrics(trackId, signal) {
    return client.request<TrackLyricsDto>(
      `/api/catalog/tracks/${encodeURIComponent(trackId)}/lyrics`,
      { signal },
    );
  },

  getTrackLyricsByLocalId(localTrackId, signal) {
    const params = new URLSearchParams({ localTrackId });

    return client.request<TrackLyricsDto>(`/api/catalog/tracks/lyrics?${params}`, { signal });
  },

  getEnrichmentStatus(localTrackIds, signal) {
    return client.request<EnrichmentStatusDto[]>('/api/catalog/tracks/enrichment-status', {
      method: 'POST',
      body: { localTrackIds },
      signal,
    });
  },

  getEnrichmentStream(signal) {
    return client.stream('/api/catalog/enrichment/stream', { signal });
  },
});
