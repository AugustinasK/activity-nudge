import { contextBridge, ipcRenderer } from 'electron';

// Renderer gets exactly these four calls and nothing else — no node access.
contextBridge.exposeInMainWorld('nudge', {
  get: () => ipcRenderer.invoke('settings:get'),
  set: (s: unknown) => ipcRenderer.invoke('settings:set', s),
  defaults: () => ipcRenderer.invoke('settings:defaults'),
  test: () => ipcRenderer.invoke('settings:test'),
  home: () => ipcRenderer.invoke('app:home'),
});
