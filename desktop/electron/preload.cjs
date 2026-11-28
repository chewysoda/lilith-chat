// tells the page it's running in the standalone app (so it uses Windows dictation for the mic, and so on)
const { contextBridge } = require('electron')
contextBridge.exposeInMainWorld('lilithApp', { standalone: true, platform: process.platform })
