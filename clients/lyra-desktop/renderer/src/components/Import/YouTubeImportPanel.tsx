import { useCallback, useEffect, useMemo, useState } from 'react';

import Banner from '../Feedback/Banner';

import useLibrary from '../../hooks/useLibrary';
import useTrack from '../../hooks/useTrack';

import { toLrc, youtubeBridge } from '../../integrations/youtube';
import type { YoutubePlaylist, YoutubeSong } from '../../integrations/youtube';
import { artworkFor } from '../../utils/artwork';
import { formatDuration } from '../../utils/toolbox';

import type { ITrack } from '../../types/types';

const SEARCH_DEBOUNCE_MS = 450;

const toTrack = (song: YoutubeSong, mediaurl: string): ITrack => ({
  id: `youtube:${song.videoId}`,
  localTrackId: `youtube:${song.videoId}`,
  no: 1,
  name: song.title,
  artist: song.artist,
  album: song.album ?? 'YouTube Music',
  duration: formatDuration(song.durationSeconds),
  durationSeconds: song.durationSeconds,
  isEnriched: false,
  hasLyrics: false,
  hasSyncedLyrics: false,
  importedAt: new Date(0).toISOString(),
  mediaurl,
  artwork: song.thumbnailUrl ?? artworkFor(song.title),
});

/** Imports YouTube Music metadata and lyrics through the normal catalog batch endpoint. */
const YouTubeImportPanel: React.FC = () => {
  const { importTracks, importing } = useLibrary();
  const { playTrack } = useTrack();
  const bridge = youtubeBridge();

  const [mode, setMode] = useState<'songs' | 'playlists'>('songs');
  const [query, setQuery] = useState('');
  const [songs, setSongs] = useState<YoutubeSong[]>([]);
  const [playlists, setPlaylists] = useState<YoutubePlaylist[]>([]);
  const [selectedSongs, setSelectedSongs] = useState<Set<string>>(new Set());
  const [selectedPlaylists, setSelectedPlaylists] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [imported, setImported] = useState<Set<string>>(new Set());
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runSearch = useCallback(
    async (text: string, target: 'songs' | 'playlists'): Promise<void> => {
      if (!bridge || !text.trim()) {
        setSongs([]);
        setPlaylists([]);
        return;
      }

      setLoading(true);
      setError(null);

      try {
        if (target === 'songs') {
          setSongs(await bridge.search(text));
          setPlaylists([]);
        } else {
          setPlaylists(await bridge.searchPlaylists(text));
          setSongs([]);
        }
        setSelectedSongs(new Set());
        setSelectedPlaylists(new Set());
      } catch (caught: unknown) {
        setError(caught instanceof Error ? caught.message : 'YouTube Music search failed.');
      } finally {
        setLoading(false);
      }
    },
    [bridge],
  );

  // Search as the user types instead of only on submit.
  useEffect(() => {
    const text = query.trim();
    if (text.length < 2) {
      setSongs([]);
      setPlaylists([]);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (!cancelled) {
        void runSearch(text, mode);
      }
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, mode, runSearch]);

  const search = (event: React.FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void runSearch(query, mode);
  };

  const play = async (song: YoutubeSong): Promise<void> => {
    if (!bridge) {
      return;
    }

    setBusyId(song.videoId);

    try {
      const url = await bridge.resolveAudio(song.videoId);

      if (url) {
        const track = toTrack(song, url);
        playTrack(track, [track]);
      } else {
        setError('This song could not be streamed. Try another result.');
      }
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : 'This song could not be played.');
    } finally {
      setBusyId(null);
    }
  };

  const buildItem = async (song: YoutubeSong) => {
    const lyrics = await bridge?.lyrics(song.videoId);

    return {
      localTrackId: `youtube:${song.videoId}`,
      title: song.title,
      artist: song.artist,
      album: song.album,
      durationSeconds: song.durationSeconds,
      source: 'youtube-music' as const,
      externalId: song.videoId,
      plainLyrics: lyrics?.plain?.join('\n') ?? null,
      syncedLyrics: toLrc(lyrics?.timed ?? null),
    };
  };

  const importSongs = async (items: YoutubeSong[]): Promise<void> => {
    if (!bridge || items.length === 0) {
      return;
    }

    setError(null);

    try {
      const metadata = [];
      for (const [index, song] of items.entries()) {
        setProgress(`Reading lyrics ${index + 1}/${items.length}`);
        metadata.push(await buildItem(song));
      }

      setProgress(`Importing ${items.length} track(s)`);
      const result = await importTracks(metadata);

      if (result) {
        setImported((current) => {
          const next = new Set(current);
          items.forEach((song) => next.add(song.videoId));
          return next;
        });
        setSelectedSongs(new Set());
      }
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : 'Import failed.');
    } finally {
      setProgress(null);
    }
  };

  const importPlaylist = async (playlist: YoutubePlaylist): Promise<void> => {
    if (!bridge) {
      return;
    }

    setBusyId(playlist.playlistId);
    setError(null);

    try {
      setProgress(`Loading ${playlist.title}…`);
      const videos = await bridge.playlistVideos(playlist.playlistId);
      await importSongs(videos.slice(0, 100));
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : 'Playlist import failed.');
    } finally {
      setBusyId(null);
    }
  };

  const selectedSongList = useMemo(
    () => songs.filter((song) => selectedSongs.has(song.videoId)),
    [songs, selectedSongs],
  );

  const selectedPlaylistList = useMemo(
    () => playlists.filter((playlist) => selectedPlaylists.has(playlist.playlistId)),
    [playlists, selectedPlaylists],
  );

  const importSelected = async (): Promise<void> => {
    if (selectedSongList.length > 0) {
      await importSongs(selectedSongList);
      return;
    }

    setError(null);

    try {
      // Importing several playlists means resolving each one and batching all their tracks.
      const all: YoutubeSong[] = [];
      for (const playlist of selectedPlaylistList) {
        setProgress(`Loading ${playlist.title}…`);
        const videos = await bridge?.playlistVideos(playlist.playlistId);

        if (videos) {
          all.push(...videos);
        }
      }

      const unique = [...new Map(all.map((song) => [song.videoId, song])).values()].slice(0, 100);
      await importSongs(unique);
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : 'Playlist import failed.');
      setProgress(null);
    }
  };

  const toggleSong = (videoId: string): void => {
    setSelectedSongs((current) => {
      const next = new Set(current);

      if (next.has(videoId)) {
        next.delete(videoId);
      } else {
        next.add(videoId);
      }

      return next;
    });
  };

  const togglePlaylist = (playlistId: string): void => {
    setSelectedPlaylists((current) => {
      const next = new Set(current);

      if (next.has(playlistId)) {
        next.delete(playlistId);
      } else {
        next.add(playlistId);
      }

      return next;
    });
  };

  const selectAllSongs = (): void => {
    setSelectedSongs(
      selectedSongs.size === songs.length ? new Set() : new Set(songs.map((song) => song.videoId)),
    );
  };

  const selectAllPlaylists = (): void => {
    setSelectedPlaylists(
      selectedPlaylists.size === playlists.length
        ? new Set()
        : new Set(playlists.map((playlist) => playlist.playlistId)),
    );
  };

  const selectionCount = selectedSongs.size + selectedPlaylists.size;
  const busy = importing || progress !== null;

  return (
    <section className='import flex flex-column flex-gap'>
      <div className='import-tabs' role='tablist' aria-label='YouTube Music result type'>
        <button
          type='button'
          className={mode === 'songs' ? 'import-tab active' : 'import-tab'}
          role='tab'
          aria-selected={mode === 'songs'}
          onClick={() => setMode('songs')}
        >
          Songs
        </button>
        <button
          type='button'
          className={mode === 'playlists' ? 'import-tab active' : 'import-tab'}
          role='tab'
          aria-selected={mode === 'playlists'}
          onClick={() => setMode('playlists')}
        >
          Playlists
        </button>
      </div>

      <form className='youtube-import-search' onSubmit={search}>
        <input
          type='search'
          value={query}
          placeholder={
            mode === 'songs' ? 'Search a YouTube Music song' : 'Search a YouTube Music playlist'
          }
          aria-label='Search YouTube Music'
          onChange={(event) => setQuery(event.target.value)}
        />
        <button className='btn btn-primary' type='submit' disabled={loading}>
          {loading ? 'Searching…' : 'Search'}
        </button>
      </form>

      <Banner message={error} onDismiss={() => setError(null)} />

      {progress && (
        <div className='youtube-progress' role='status' aria-live='polite'>
          <span className='spinner' aria-hidden='true' />
          {progress}
        </div>
      )}

      {loading && (
        <div className='youtube-loading' role='status' aria-live='polite'>
          <span className='spinner' aria-hidden='true' />
          Searching YouTube Music…
        </div>
      )}

      {!loading && mode === 'songs' && songs.length === 0 && (
        <p className='muted small'>Search results appear here as you type.</p>
      )}

      {!loading && mode === 'playlists' && playlists.length === 0 && (
        <p className='muted small'>Search a playlist, or import individual songs.</p>
      )}

      {!loading && (songs.length > 0 || playlists.length > 0) && (
        <div className='youtube-selection-bar'>
          <label className='youtube-select-all'>
            <input
              type='checkbox'
              checked={
                mode === 'songs'
                  ? selectedSongs.size === songs.length && songs.length > 0
                  : selectedPlaylists.size === playlists.length && playlists.length > 0
              }
              onChange={mode === 'songs' ? selectAllSongs : selectAllPlaylists}
            />
            Select all {mode === 'songs' ? 'songs' : 'playlists'}
          </label>

          <span className='muted small'>{selectionCount} selected</span>

          <button
            type='button'
            className='btn btn-primary'
            disabled={selectionCount === 0 || busy}
            onClick={() => void importSelected()}
          >
            <span className='material-symbols-outlined' aria-hidden='true'>
              library_add
            </span>
            {busy ? 'Importing…' : `Import selected${selectionCount ? ` (${selectionCount})` : ''}`}
          </button>
        </div>
      )}

      {!loading && mode === 'songs' && songs.length > 0 && (
        <table className='preview youtube-import-table'>
          <thead>
            <tr>
              <th scope='col'>
                <input
                  type='checkbox'
                  aria-label='Select all songs'
                  checked={selectedSongs.size === songs.length && songs.length > 0}
                  onChange={selectAllSongs}
                />
              </th>
              <th scope='col'>Title</th>
              <th scope='col'>Artist</th>
              <th scope='col'>Length</th>
              <th scope='col'>
                <span className='sr-only'>Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {songs.map((song) => (
              <tr key={song.videoId}>
                <td>
                  <input
                    type='checkbox'
                    aria-label={`Select ${song.title}`}
                    checked={selectedSongs.has(song.videoId)}
                    onChange={() => toggleSong(song.videoId)}
                  />
                </td>
                <td title={song.title}>{song.title}</td>
                <td title={song.artist}>{song.artist}</td>
                <td>{formatDuration(song.durationSeconds)}</td>
                <td className='youtube-import-actions'>
                  <button
                    type='button'
                    className='icon-btn'
                    title={`Play ${song.title}`}
                    aria-label={`Play ${song.title}`}
                    disabled={busyId === song.videoId}
                    onClick={() => void play(song)}
                  >
                    <span className='material-symbols-outlined' aria-hidden='true'>
                      play_arrow
                    </span>
                  </button>
                  <button
                    type='button'
                    className='icon-btn'
                    title={`Import ${song.title}`}
                    aria-label={`Import ${song.title}`}
                    disabled={busyId === song.videoId || busy || imported.has(song.videoId)}
                    onClick={() => void importSongs([song])}
                  >
                    <span className='material-symbols-outlined' aria-hidden='true'>
                      {imported.has(song.videoId) ? 'check' : 'library_add'}
                    </span>
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {!loading && mode === 'playlists' && playlists.length > 0 && (
        <table className='preview youtube-import-table'>
          <thead>
            <tr>
              <th scope='col'>
                <input
                  type='checkbox'
                  aria-label='Select all playlists'
                  checked={selectedPlaylists.size === playlists.length && playlists.length > 0}
                  onChange={selectAllPlaylists}
                />
              </th>
              <th scope='col'>Playlist</th>
              <th scope='col'>Artist</th>
              <th scope='col'>Tracks</th>
              <th scope='col'>
                <span className='sr-only'>Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {playlists.map((playlist) => (
              <tr key={playlist.playlistId}>
                <td>
                  <input
                    type='checkbox'
                    aria-label={`Select ${playlist.title}`}
                    checked={selectedPlaylists.has(playlist.playlistId)}
                    onChange={() => togglePlaylist(playlist.playlistId)}
                  />
                </td>
                <td>{playlist.title}</td>
                <td>{playlist.artist}</td>
                <td>{playlist.trackCount ?? '—'}</td>
                <td className='youtube-import-actions'>
                  <button
                    type='button'
                    className='icon-btn'
                    title={`Import ${playlist.title}`}
                    aria-label={`Import ${playlist.title}`}
                    disabled={busyId === playlist.playlistId || busy}
                    onClick={() => void importPlaylist(playlist)}
                  >
                    <span className='material-symbols-outlined' aria-hidden='true'>
                      library_add
                    </span>
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {(songs.length > 0 || playlists.length > 0) && (
        <div className='import-actions'>
          <button
            type='button'
            className='btn btn-primary'
            disabled={selectionCount === 0 || busy}
            onClick={() => void importSelected()}
          >
            <span className='material-symbols-outlined' aria-hidden='true'>
              library_add
            </span>
            {busy ? 'Importing…' : `Import selected${selectionCount ? ` (${selectionCount})` : ''}`}
          </button>
        </div>
      )}
    </section>
  );
};

export default YouTubeImportPanel;
