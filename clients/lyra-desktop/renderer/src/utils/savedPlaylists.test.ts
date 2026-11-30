import { beforeEach, describe, expect, it } from 'vite-plus/test';

import {
  deleteSavedPlaylist,
  loadSavedPlaylists,
  saveGeneratedPlaylist,
  savedPlaylistToDto,
} from './savedPlaylists';

import type { PlaylistDto } from '../types/lyra';

const playlist = (title = 'Late night drive'): PlaylistDto => ({
  title,
  description: 'A playlist drawn only from your own library.',
  tracks: [
    {
      localTrackId: 'local-1',
      title: 'Bohemian Rhapsody',
      artist: 'Queen',
      album: 'A Night at the Opera',
      durationSeconds: 355,
      reason: 'Fits the prompt.',
    },
    {
      localTrackId: 'local-2',
      title: 'Sultans of Swing',
      artist: 'Dire Straits',
      album: 'Dire Straits',
      durationSeconds: 348,
      reason: 'Fits the prompt.',
    },
  ],
});

describe('savedPlaylists', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('saves and reloads a generated playlist', () => {
    const saved = saveGeneratedPlaylist(playlist());

    expect(saved.title).toBe('Late night drive');
    expect(loadSavedPlaylists()).toHaveLength(1);
    expect(savedPlaylistToDto(saved).tracks).toHaveLength(2);
  });

  it('does not duplicate the same title and track sequence', () => {
    const first = saveGeneratedPlaylist(playlist());
    const second = saveGeneratedPlaylist(playlist());

    expect(second.id).toBe(first.id);
    expect(loadSavedPlaylists()).toHaveLength(1);
  });

  it('deletes a saved playlist', () => {
    const saved = saveGeneratedPlaylist(playlist());

    expect(deleteSavedPlaylist(saved.id)).toEqual([]);
    expect(loadSavedPlaylists()).toEqual([]);
  });

  it('ignores malformed stored entries', () => {
    localStorage.setItem('lyra.playlists.saved', JSON.stringify([{ id: 'broken' }, null]));

    expect(loadSavedPlaylists()).toEqual([]);
  });
});
