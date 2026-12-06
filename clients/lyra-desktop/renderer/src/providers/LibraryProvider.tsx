import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { describeError, isAbortError } from '../api/errors';
import { ApiError } from '../api/http';
import { groupByAlbum, toTracks, withLocalAudio } from '../api/mappers';
import LibraryContext from '../contexts/LibraryContext';
import type { EnrichmentProgress, ILibraryContext } from '../contexts/LibraryContext';
import { attachLocalAudio } from '../utils/localAudioStore';
import useApi from '../hooks/useApi';
import useAuth from '../hooks/useAuth';
import useLocalAudioVersion from '../hooks/useLocalAudioVersion';

import type { TrackDto, TrackMetadataItem } from '../types/lyra';
import type { IAlbumGroup, ITrack } from '../types/types';

/** Backend defaults (Lyra.Catalog.Api CatalogOptions): default page size 50, max 200. */
export const LIBRARY_PAGE_SIZE = 50;
export const ALBUM_PAGE_SIZE = 200;
const ENRICHMENT_TIMEOUT_MS = 30 * 60 * 1_000;

interface IProps {
  children: ReactNode;
}

/**
 * Loads the caller's catalog page, posts local metadata batches, and keeps the album
 * grouping in sync. Reads always go through the gateway so Redis cache behaviour applies.
 */
const LibraryProvider: React.FC<IProps> = ({ children }) => {
  const { catalog } = useApi();
  const { status } = useAuth();

  const [dtos, setDtos] = useState<TrackDto[]>([]);
  const [albumDtos, setAlbumDtos] = useState<TrackDto[]>([]);
  const [page, setPage] = useState<number>(1);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(false);
  const [importing, setImporting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [lastImport, setLastImport] = useState<ILibraryContext['lastImport']>(null);
  const [enrichment, setEnrichment] = useState<EnrichmentProgress | null>(null);
  const [revision, setRevision] = useState<number>(0);
  const [albumsLoaded, setAlbumsLoaded] = useState<boolean>(false);
  const pendingEnrichment = useRef<string[]>([]);
  const hasLoadedOnce = useRef<boolean>(false);
  const pageRef = useRef<number>(page);
  pageRef.current = page;

  // Attaching a local file changes which rows are playable without touching the backend.
  const audioVersion = useLocalAudioVersion();

  useEffect(() => {
    if (status !== 'authenticated') {
      setDtos([]);
      setAlbumDtos([]);
      setTotalCount(0);
      setAlbumsLoaded(false);
      setLastImport(null);
      setEnrichment(null);
      pendingEnrichment.current = [];
      hasLoadedOnce.current = false;
      setPage(1);
    }
  }, [status]);

  useEffect(() => {
    if (status !== 'authenticated') {
      return;
    }

    const controller = new AbortController();

    setLoading(true);
    setError(null);

    catalog
      .listTracks(page, LIBRARY_PAGE_SIZE, controller.signal)
      .then((result) => {
        setDtos(result.items);
        setTotalCount(result.totalCount);
        setPage(result.page);
        hasLoadedOnce.current = true;
      })
      .catch((caught: unknown) => setError(describeError(caught)))
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [catalog, status, page, revision]);

  const applyPending = useCallback((remaining: string[]): void => {
    pendingEnrichment.current = remaining;
    setEnrichment((current) => {
      if (!current) {
        return current;
      }

      const enriched = Math.max(0, current.total - remaining.length);

      return remaining.length === 0
        ? { ...current, enriched, active: false, finishedAt: Date.now() }
        : { ...current, enriched };
    });
  }, []);

  // One reconciliation after an import or reconnect covers events that happened before the
  // SSE stream was listening. The stream handles everything after that.
  const reconcilePending = useCallback(
    async (signal?: AbortSignal): Promise<void> => {
      const ids = pendingEnrichment.current;

      if (ids.length === 0) {
        return;
      }

      try {
        const statuses = await catalog.getEnrichmentStatus(ids, signal);

        if (signal?.aborted) {
          return;
        }

        const known = new Set(statuses.map((status) => status.localTrackId));
        const done = new Set(
          statuses.filter((status) => status.isEnriched).map((status) => status.localTrackId),
        );
        // A missing id means the track was removed or never linked; stop waiting for it.
        applyPending(ids.filter((id) => known.has(id) && !done.has(id)));
      } catch (caught: unknown) {
        if (isAbortError(caught)) {
          return;
        }
        // A transient status failure is fine; SSE remains the primary channel.
      }
    },
    [applyPending, catalog],
  );

  const handleEnriched = useCallback(
    (localTrackId: string): void => {
      const pending = pendingEnrichment.current;

      if (!pending.includes(localTrackId)) {
        return;
      }

      applyPending(pending.filter((id) => id !== localTrackId));
    },
    [applyPending],
  );

  // Live enrichment notifications over SSE. The stream is opened once per session and
  // reconnects automatically; a reconnect reconciles the pending batch first.
  useEffect(() => {
    if (status !== 'authenticated') {
      return;
    }

    const controller = new AbortController();
    let cancelled = false;
    let retryTimer: number | undefined;

    const handleEvent = (raw: string): void => {
      const lines = raw.split('\n');
      const event = lines
        .find((line) => line.startsWith('event:'))
        ?.slice(6)
        .trim();

      if (event !== 'track.enriched') {
        return;
      }

      const data = lines
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trim())
        .join('\n');

      if (!data) {
        return;
      }

      try {
        const payload = JSON.parse(data) as { localTrackId?: string };

        if (payload.localTrackId) {
          handleEnriched(payload.localTrackId);
        }
      } catch {
        // Ignore malformed events and keep the stream alive.
      }
    };

    const connect = async (): Promise<void> => {
      try {
        const response = await catalog.getEnrichmentStream(controller.signal);

        if (!response.body) {
          throw new Error('The enrichment stream has no body.');
        }

        // Catch anything that completed between imports or while reconnecting.
        void reconcilePending(controller.signal);

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!cancelled) {
          const { value, done } = await reader.read();

          if (done) {
            break;
          }

          buffer += decoder.decode(value, { stream: true });

          let boundary: number;

          while ((boundary = buffer.indexOf('\n\n')) >= 0) {
            handleEvent(buffer.slice(0, boundary));
            buffer = buffer.slice(boundary + 2);
          }
        }
      } catch (caught: unknown) {
        if (isAbortError(caught) || cancelled) {
          return;
        }

        // A rejected session should not spin a reconnect loop; a later login restarts it.
        if (caught instanceof ApiError && caught.status === 401) {
          return;
        }
      }

      if (!cancelled) {
        retryTimer = window.setTimeout(() => void connect(), 3_000);
      }
    };

    void connect();

    return () => {
      cancelled = true;

      if (retryTimer !== undefined) {
        window.clearTimeout(retryTimer);
      }

      controller.abort();
    };
  }, [catalog, handleEnriched, reconcilePending, status]);

  // Safety net for an enrichment provider that never finishes.
  useEffect(() => {
    if (!enrichment?.active) {
      return;
    }

    const timer = window.setTimeout(() => {
      pendingEnrichment.current = [];
      setEnrichment((current) =>
        current ? { ...current, active: false, finishedAt: Date.now(), timedOut: true } : current,
      );
    }, ENRICHMENT_TIMEOUT_MS);

    return () => window.clearTimeout(timer);
  }, [enrichment?.active]);

  const tracks = useMemo<ITrack[]>(() => withLocalAudio(toTracks(dtos)), [dtos, audioVersion]);

  const albums = useMemo<IAlbumGroup[]>(
    () => groupByAlbum(withLocalAudio(toTracks(albumDtos.length > 0 ? albumDtos : dtos))),
    [albumDtos, dtos, audioVersion],
  );

  const loadAlbums = useCallback(async (): Promise<IAlbumGroup[]> => {
    if (albumsLoaded) {
      return albums;
    }

    const result = await catalog.listTracks(1, ALBUM_PAGE_SIZE);

    setAlbumDtos(result.items);
    setAlbumsLoaded(true);

    return groupByAlbum(withLocalAudio(toTracks(result.items)));
  }, [albums, albumsLoaded, catalog]);

  // Entering the Library tab should show current data. It refreshes in place rather than
  // flipping the page to a skeleton, and skips the very first load because the provider
  // effect below is already fetching it.
  const refreshLibrary = useCallback(async (): Promise<void> => {
    if (status !== 'authenticated' || !hasLoadedOnce.current) {
      return;
    }

    try {
      const result = await catalog.listTracks(pageRef.current, LIBRARY_PAGE_SIZE);

      setDtos(result.items);
      setTotalCount(result.totalCount);
      setPage(result.page);
    } catch (caught: unknown) {
      setError(describeError(caught));
    }
  }, [catalog, status]);

  // The Albums view always re-reads its projection on entry; the cached grid stays visible
  // until the fresh response arrives.
  const refreshAlbums = useCallback(async (): Promise<IAlbumGroup[]> => {
    if (status !== 'authenticated') {
      return [];
    }

    const result = await catalog.listTracks(1, ALBUM_PAGE_SIZE);

    setAlbumDtos(result.items);
    setAlbumsLoaded(true);

    return groupByAlbum(withLocalAudio(toTracks(result.items)));
  }, [catalog, status]);

  const importTracks = useCallback(
    async (items: TrackMetadataItem[]) => {
      if (items.length === 0) {
        setError('Nothing to import: pick at least one audio file.');

        return null;
      }

      setImporting(true);
      setError(null);

      try {
        const result = await catalog.importTracks(items);

        setLastImport(result);
        setAlbumsLoaded(false);
        setRevision((value) => value + 1);

        if (result.imported > 0) {
          const ids = items.map((item) => item.localTrackId);

          pendingEnrichment.current = ids;
          setEnrichment({ total: ids.length, enriched: 0, active: true, finishedAt: null });
          // The batch may already be enriched before the SSE frame is processed.
          void reconcilePending();
        } else {
          pendingEnrichment.current = [];
          setEnrichment(null);
        }

        return result;
      } catch (caught: unknown) {
        setError(describeError(caught));

        return null;
      } finally {
        setImporting(false);
      }
    },
    [catalog, reconcilePending],
  );

  const attachAudio = useCallback((localTrackId: string, file: File): void => {
    attachLocalAudio(localTrackId, file);
    setAlbumsLoaded(false);
  }, []);

  const lastPage = Math.max(1, Math.ceil(totalCount / LIBRARY_PAGE_SIZE));

  const value = useMemo<ILibraryContext>(
    () => ({
      tracks,
      albums,
      page,
      pageSize: LIBRARY_PAGE_SIZE,
      totalCount,
      totalPages: lastPage,
      loading,
      importing,
      error,
      lastImport,
      enrichment,
      goToPage: (next: number) => setPage(Math.max(1, Math.min(next, lastPage))),
      reload: () => {
        setAlbumsLoaded(false);
        setRevision((current) => current + 1);
      },
      refreshLibrary,
      loadAlbums,
      refreshAlbums,
      importTracks,
      attachAudio,
    }),
    [
      tracks,
      albums,
      page,
      totalCount,
      lastPage,
      loading,
      importing,
      error,
      lastImport,
      enrichment,
      refreshLibrary,
      loadAlbums,
      refreshAlbums,
      importTracks,
      attachAudio,
    ],
  );

  return <LibraryContext value={value}>{children}</LibraryContext>;
};

export default LibraryProvider;
