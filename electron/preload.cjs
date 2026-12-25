const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('xeltrhaDesktop', {
  isDesktop: true,
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  },
});
