// Bridge for the sticky note window (note.html): send the drawing or cancel.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('noteBridge', {
  submit: (drawing) => ipcRenderer.invoke('pg-submit', drawing),
  cancel: () => ipcRenderer.invoke('pg-cancel'),
});
