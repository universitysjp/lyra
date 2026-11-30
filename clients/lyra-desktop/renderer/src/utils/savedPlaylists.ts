import type { PlaylistDto, PlaylistTrackDto } from '../types/lyra';

export interface SavedPlaylist {
  id: string;
  title: string;
  description: string;
  createdAt: string;
  tracks: PlaylistTrackDto[];
}

const STORAGE_KEY = 'lyra.playlists.saved';
const MAX_SAVED = 50;

const readStorage = (): Storage | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

const isTrack = (value: unknown): value is PlaylistTrackDto => {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const track = value as Partial<PlaylistTrackDto>;

  return (
    typeof track.localTrackId === 'string' &&
    typeof track.title === 'string' &&
    typeof track.artist === 'string' &&
    typeof track.durationSeconds === 'number'
  );
};

const isSavedPlaylist = (value: unknown): value is SavedPlaylist => {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const playlist = value as Partial<SavedPlaylist>;

  return (
    typeof playlist.id === 'string' &&
    typeof playlist.title === 'string' &&
    typeof playlist.createdAt === 'string' &&
    Array.isArray(playlist.tracks) &&
    playlist.tracks.every(isTrack)
  );
};

/** Newest first, ignoring malformed entries left by older builds or manual edits. */
export const loadSavedPlaylists = (): SavedPlaylist[] => {
  const storage = readStorage();

  if (!storage) {
    return [];
  }

  try {
    const raw = storage.getItem(STORAGE_KEY);

    if (!raw) {
      return [];
    }

    const parsed: unknown = JSON.parse(raw);

    return Array.isArray(parsed)
      ? parsed
          .filter(isSavedPlaylist)
          .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      : [];
  } catch {
    return [];
  }
};

const persist = (playlists: SavedPlaylist[]): SavedPlaylist[] => {
  const next = playlists.slice(0, MAX_SAVED);

  try {
    readStorage()?.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage may be full or unavailable; the in-memory result is still returned.
  }

  return next;
};

/**
 * Saves a generated playlist on this device. Re-saving the same title and track sequence
 * returns the existing entry instead of creating a duplicate.
 */
export const saveGeneratedPlaylist = (playlist: PlaylistDto): SavedPlaylist => {
  const existing = loadSavedPlaylists();
  const signature = `${playlist.title}::${playlist.tracks.map((track) => track.localTrackId).join('|')}`;
  const match = existing.find(
    (item) =>
      `${item.title}::${item.tracks.map((track) => track.localTrackId).join('|')}` === signature,
  );

  if (match) {
    return match;
  }

  const saved: SavedPlaylist = {
    id: globalThis.crypto?.randomUUID?.() ?? `playlist-${Date.now()}`,
    title: playlist.title,
    description: playlist.description,
    createdAt: new Date().toISOString(),
    tracks: playlist.tracks.map((track) => ({ ...track })),
  };

  persist([saved, ...existing]);

  return saved;
};

export const deleteSavedPlaylist = (id: string): SavedPlaylist[] =>
  persist(loadSavedPlaylists().filter((playlist) => playlist.id !== id));

export const savedPlaylistToDto = (playlist: SavedPlaylist): PlaylistDto => ({
  title: playlist.title,
  description: playlist.description,
  tracks: playlist.tracks.map((track) => ({ ...track })),
});
