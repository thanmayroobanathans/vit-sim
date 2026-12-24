// The Windows desktop app (Electron). It serves the built website (www/, from tools/build_site.mjs) from
// app://vit-sim/, so ES modules, fetch and WebGL behave exactly as on the site, with no local web server and no
// network: the whole campus ships inside the app. Asks the system for the fast graphics card on laptops with two.
const { app, BrowserWindow, Menu, net, protocol, shell } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const WWW = path.join(__dirname, 'www');
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('force_high_performance_gpu');

app.whenReady().then(() => {
  protocol.handle('app', req => {
    const { pathname } = new URL(req.url);
    const file = path.normalize(path.join(WWW, decodeURIComponent(pathname === '/' ? '/index.html' : pathname)));
    if (!file.startsWith(WWW + path.sep)) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
  Menu.setApplicationMenu(null);
  const win = new BrowserWindow({
    width: 1600, height: 900, backgroundColor: '#16120e', title: 'VIT Vellore Simulator', autoHideMenuBar: true,
    icon: path.join(__dirname, 'icon.png'), webPreferences: { contextIsolation: true, sandbox: true },
  });
  // links (credits, licences) open in the normal browser; the game window never navigates away
  win.webContents.setWindowOpenHandler(({ url }) => { if (url.startsWith('https://')) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://vit-sim/')) { e.preventDefault(); if (url.startsWith('https://')) shell.openExternal(url); } });
  win.webContents.on('before-input-event', (e, input) => { // F11: full screen
    if (input.type === 'keyDown' && input.key === 'F11') { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
  });
  win.loadURL('app://vit-sim/index.html');
});
app.on('window-all-closed', () => app.quit());
