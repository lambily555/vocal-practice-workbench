const { app, BrowserWindow, Menu, Tray, ipcMain, net, protocol, session, shell } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { mkdirSync } = require('node:fs');
const takeStore = require('./take-store.cjs');
const icon = path.join(__dirname, '练唱工作台.ico');
let mainWindow;
let tray;

function showWindow() {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

app.setName('练唱工作台');
app.setAppUserModelId('VocalPractice.Workbench');
app.setPath('userData', path.join(__dirname, '本地数据'));
mkdirSync(app.getPath('userData'), { recursive: true });
app.disableHardwareAcceleration();
protocol.registerSchemesAsPrivileged([{ scheme: 'studio', privileges: {
  standard: true, secure: true, supportFetchAPI: true, corsEnabled: true
} }]);
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWindow);
  app.whenReady().then(start);
}

function start() {
  if (process.platform === 'win32' && process.argv.includes('--create-desktop-shortcut')) {
    const shortcut = path.join(app.getPath('desktop'), '练唱工作台.lnk');
    shell.writeShortcutLink(shortcut, {
      target: process.execPath,
      args: '"' + __filename + '"',
      cwd: __dirname,
      description: '打开练唱工作台',
      icon,
      iconIndex: 0,
      appUserModelId: 'VocalPractice.Workbench'
    });
  }
  const recordings = takeStore(path.join(app.getPath('userData'), '录制副本'));
  for (const method of ['list', 'save', 'audio', 'rename', 'remove']) {
    ipcMain.handle('recordings:' + method, (event, ...args) => {
      if (event.senderFrame?.url !== 'studio://local/index.html') throw Error('Invalid recording request');
      return recordings[method](...args);
    });
  }
  protocol.handle('studio', request => {
    const url = new URL(request.url);
    const file = path.resolve(__dirname, '.' + decodeURIComponent(url.pathname));
    const allowed = ['index.html', 'app.js', 'peak-guard.js', 'pitch.js', 'review.js', 'web-store.js', 'style.css'].some(name => file === path.join(__dirname, name))
      || file.startsWith(path.join(__dirname, 'models') + path.sep);
    return url.host === 'local' && allowed
      ? net.fetch(pathToFileURL(file).href) : new Response(null, { status: 404 });
  });
  session.defaultSession.setPermissionRequestHandler((contents, permission, reply) => {
    reply(permission === 'media' && contents.getURL() === 'studio://local/index.html');
  });
  mainWindow = new BrowserWindow({ width: 1260, height: 900, backgroundColor: '#121719',
    icon, title: '练唱工作台', autoHideMenuBar: true, webPreferences: {
      sandbox: true, preload: path.join(__dirname, 'preload.cjs')
    } });
  ipcMain.handle('lesson:open', (event, link) => {
    if (event.sender !== mainWindow.webContents || !/^https:\/\/www\.bilibili\.com\/video\/BV[0-9A-Za-z]{10}\/(?:\?p=\d+)?$/.test(link)) throw Error('Invalid lesson');
    return shell.openExternal(link);
  });
  mainWindow.webContents.setWindowOpenHandler(({url,frameName}) =>
    url === 'about:blank' && ['practice-review','practice-library'].includes(frameName)
      ? {action:'allow', overrideBrowserWindowOptions:{width:1080,height:800,icon,autoHideMenuBar:true}}
      : {action:'deny'});
  mainWindow.webContents.on('did-create-window', child => {
    child.webContents.setWindowOpenHandler(() => ({action:'deny'}));
    child.webContents.on('will-navigate', event => event.preventDefault());
  });
  mainWindow.webContents.on('will-navigate', event => event.preventDefault());
  mainWindow.loadURL('studio://local/index.html');

  tray = new Tray(icon);
  tray.setToolTip('练唱工作台');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '打开练唱工作台', click: showWindow },
    { label: '隐藏到托盘', click: () => mainWindow.hide() },
    { label: '退出', click: () => app.quit() }
  ]));
  tray.on('click', showWindow);
  mainWindow.on('minimize', event => {
    event.preventDefault();
    mainWindow.hide();
  });
}
app.on('window-all-closed', () => app.quit());
