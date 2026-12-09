const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('recordingStore', {
  list: () => ipcRenderer.invoke('recordings:list'),
  save: (recording, bytes) => ipcRenderer.invoke('recordings:save', recording, bytes),
  audio: id => ipcRenderer.invoke('recordings:audio', id),
  remove: id => ipcRenderer.invoke('recordings:remove', id)
});
