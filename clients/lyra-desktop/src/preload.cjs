const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('lyraDesktop', {
  youtube: {
    search: (query) => ipcRenderer.invoke('lyra:youtube:search', query),
    resolveAudio: (videoId) => ipcRenderer.invoke('lyra:youtube:resolve-audio', videoId),
    lyrics: (videoId) => ipcRenderer.invoke('lyra:youtube:lyrics', videoId),
    embedUrl: (videoId) =>
      `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?autoplay=1`,
  },
});
