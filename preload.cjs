const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('replayForge', {
  getState: () => ipcRenderer.invoke('get-state'),
  getClips: () => ipcRenderer.invoke('get-clips'),
  listCaptureWindows: () => ipcRenderer.invoke('list-capture-windows'),
  startBuffer: () => ipcRenderer.invoke('start-buffer'),
  appendCaptureChunk: data => ipcRenderer.invoke('append-capture-chunk', data),
  stopBuffer: () => ipcRenderer.invoke('stop-buffer'),
  saveClip: () => ipcRenderer.invoke('save-clip'),
  revealClip: name => ipcRenderer.invoke('reveal-clip', name),
  openClipsFolder: () => ipcRenderer.invoke('open-clips-folder'),
  onState: callback => ipcRenderer.on('state', (_event, value) => callback(value)),
  onHotkeyClip: callback => ipcRenderer.on('hotkey-clip', callback),
  onError: callback => ipcRenderer.on('app-error', (_event, value) => callback(value))
});
