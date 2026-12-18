import electron = require('electron');

const { contextBridge, ipcRenderer } = electron;

contextBridge.exposeInMainWorld('reviewer', {
  call: async (method: string, ...args: unknown[]) => {
    const result = await ipcRenderer.invoke('call', method, args);
    if (!result.ok) throw Error(result.error);
    return result.value;
  },
  onChange: (listener: () => void) => {
    const handler = () => listener();
    ipcRenderer.on('changed', handler);
    return () => ipcRenderer.removeListener('changed', handler);
  },
  onNavigate: (listener: (hash: string) => void) => {
    const handler = (_event: unknown, hash: string) => listener(hash);
    ipcRenderer.on('navigate', handler);
    return () => ipcRenderer.removeListener('navigate', handler);
  },
});
