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
});
