// Sandboxed preloads run as CommonJS and may only load Electron's renderer modules.
const { contextBridge, ipcRenderer } = require('electron') as typeof import('electron')

contextBridge.exposeInMainWorld('awLIB', {
  call: (name: string, values: unknown[]): Promise<unknown> => ipcRenderer.invoke('api', name, values),
})
