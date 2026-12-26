import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('electron', {
  resizeWindow: (width: number, height: number) => {
    ipcRenderer.send('resize-window', { width, height });
  },
  // Native window full screen (issue #135); the same state F11 toggles.
  toggleFullscreen: () => {
    ipcRenderer.send('toggle-fullscreen');
  },
  isFullscreen: (): Promise<boolean> => ipcRenderer.invoke('get-fullscreen'),
  onFullscreenChange: (callback: (isFullscreen: boolean) => void) => {
    const listener = (_event: unknown, value: boolean) => callback(!!value);
    ipcRenderer.on('fullscreen-changed', listener);
    return () => { ipcRenderer.removeListener('fullscreen-changed', listener); };
  },
  isElectron: true,
  onOutboundAudio: (callback: (data: Uint8Array) => void) => {
    ipcRenderer.on('outbound-audio-data', (_event, data: Buffer) => {
      callback(new Uint8Array(data));
    });
  },
  saveTextFile: (content: string, defaultFilename: string) => {
    return ipcRenderer.invoke('save-text-file', { content, defaultFilename });
  }
});
