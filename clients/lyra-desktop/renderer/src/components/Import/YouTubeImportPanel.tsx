import { useState } from 'react';

import Banner from '../Feedback/Banner';

import useLibrary from '../../hooks/useLibrary';
import useTrack from '../../hooks/useTrack';

import { toLrc, youtubeBridge } from '../../integrations/youtube';
import type { YoutubeSong } from '../../integrations/youtube';
import { artworkFor } from '../../utils/artwork';
import { formatDuration } from '../../utils/toolbox';

import type { ITrack } from '../../types/types';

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

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<YoutubeSong[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [imported, setImported] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  const search = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const text = query.trim();

    if (!text || !bridge) {
      if (!bridge) {
        setError('YouTube Music is available in the desktop app.');
      }
      return;
    }

    setLoading(true);
    setError(null);

    try {
      setResults(await bridge.search(text));
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : 'YouTube Music search failed.');
    } finally {
      setLoading(false);
    }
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

  const add = async (song: YoutubeSong): Promise<void> => {
    if (!bridge) {
      return;
    }

    setBusyId(song.videoId);
    setError(null);

    try {
      const lyrics = await bridge.lyrics(song.videoId);
      const result = await importTracks([
        {
          localTrackId: `youtube:${song.videoId}`,
          title: song.title,
          artist: song.artist,
          album: song.album,
          durationSeconds: song.durationSeconds,
          source: 'youtube-music',
          externalId: song.videoId,
          plainLyrics: lyrics.plain?.join('\n') ?? null,
          syncedLyrics: toLrc(lyrics.timed),
        },
      ]);

      if (result) {
        setImported((current) => new Set(current).add(song.videoId));
      }
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : 'This song could not be imported.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className='import flex flex-column flex-gap'>
      <form className='youtube-import-search' onSubmit={(event) => void search(event)}>
        <input
          type='search'
          value={query}
          placeholder='Search a YouTube Music song'
          aria-label='Search YouTube Music to import'
          onChange={(event) => setQuery(event.target.value)}
        />
        <button className='btn btn-primary' type='submit' disabled={loading}>
          {loading ? 'Searching…' : 'Search'}
        </button>
      </form>

      <Banner message={error} onDismiss={() => setError(null)} />

      {results.length === 0 ? (
        <p className='muted small'>
          Search YouTube Music, then play a song or add its metadata and lyrics to Lyra.
        </p>
      ) : (
        <table className='preview youtube-import-table'>
          <thead>
            <tr>
              <th scope='col'>Title</th>
              <th scope='col'>Artist</th>
              <th scope='col'>Album</th>
              <th scope='col'>Length</th>
              <th scope='col'>
                <span className='sr-only'>Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {results.map((song) => (
              <tr key={song.videoId}>
                <td>{song.title}</td>
                <td>{song.artist}</td>
                <td>{song.album ?? 'Single'}</td>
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
                    disabled={busyId === song.videoId || importing || imported.has(song.videoId)}
                    onClick={() => void add(song)}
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
    </section>
  );
};

export default YouTubeImportPanel;
