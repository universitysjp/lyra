const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('lyraDesktop', {
  youtube: {
    search: (query) => ipcRenderer.invoke('lyra:youtube:search', query),
    searchPlaylists: (query) => ipcRenderer.invoke('lyra:youtube:search-playlists', query),
    playlistVideos: (playlistId) =>
      ipcRenderer.invoke('lyra:youtube:playlist-videos', playlistId),
    resolveAudio: (videoId) => ipcRenderer.invoke('lyra:youtube:resolve-audio', videoId),
    prefetchAudio: (videoId) => ipcRenderer.invoke('lyra:youtube:prefetch-audio', videoId),
    lyrics: (videoId) => ipcRenderer.invoke('lyra:youtube:lyrics', videoId),
    embedUrl: (videoId) =>
      `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?autoplay=1`,
  },
  backend: {
    status: () => ipcRenderer.invoke('lyra:backend:status'),
    start: () => ipcRenderer.invoke('lyra:backend:start'),
    stop: () => ipcRenderer.invoke('lyra:backend:stop'),
    setEnabled: (enabled) => ipcRenderer.invoke('lyra:backend:set-enabled', enabled),
    setKeepRunning: (keepRunning) =>
      ipcRenderer.invoke('lyra:backend:set-keep-running', keepRunning),
    onStatus: (listener) => {
      const handler = (_event, status) => listener(status);
      ipcRenderer.on('lyra:backend:status', handler);

      return () => ipcRenderer.removeListener('lyra:backend:status', handler);
    },
  },
});
