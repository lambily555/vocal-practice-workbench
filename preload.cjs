const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('recordingStore', {
  list: () => ipcRenderer.invoke('recordings:list'),
  save: (recording, bytes) => ipcRenderer.invoke('recordings:save', recording, bytes),
  audio: id => ipcRenderer.invoke('recordings:audio', id),
  rename: (id, name) => ipcRenderer.invoke('recordings:rename', id, name),
  lesson: url => ipcRenderer.invoke('lesson:open', url),
  remove: id => ipcRenderer.invoke('recordings:remove', id)
});
