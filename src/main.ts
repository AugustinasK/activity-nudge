import { app, BrowserWindow, ipcMain, Menu, nativeImage, nativeTheme, Notification, powerMonitor, shell, Tray } from 'electron';
import { join } from 'node:path';

import { DEFAULTS, load, save, type Settings } from './settings';
import { renderBody, tick, type TrackerState } from './tracker';

const TICK_MS = 30_000;
const HOME_URL = 'https://workshopai.lt';

let tray: Tray | null = null;
let settingsWindow: BrowserWindow | null = null;
let settings: Settings = { ...DEFAULTS };
let state: TrackerState = { streakSeconds: 0, lastNudgeAt: 0 };
let lastTickAt = Date.now();
let timer: NodeJS.Timeout | null = null;

// Only one instance may run: two copies would each keep their own streak and
// nudge independently, which reads as the app being broken.
if (!app.requestSingleInstanceLock()) {
  app.quit();
}

function trayIcon(): Electron.NativeImage {
  // macOS handles light/dark itself through template images. Windows and Linux
  // do not, so the file is picked to match the current system theme — a white
  // glyph is invisible on a light taskbar.
  const file = process.platform === 'darwin' || nativeTheme.shouldUseDarkColors ? 'tray.png' : 'tray-light.png';
  const icon = nativeImage.createFromPath(join(__dirname, '..', 'assets', file));
  if (icon.isEmpty()) return icon;
  const resized = icon.resize({ width: 16, height: 16 });
  if (process.platform === 'darwin') resized.setTemplateImage(true);
  return resized;
}

function statusLine(): string {
  if (!settings.enabled) return 'Paused';
  const mins = Math.floor(state.streakSeconds / 60);
  const left = Math.max(0, settings.nudgeAfterMinutes - mins);
  return `Sitting ${mins} min · next nudge in ${left} min`;
}

function buildMenu() {
  if (!tray) return;
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: statusLine(), enabled: false },
      { type: 'separator' },
      {
        label: settings.enabled ? 'Pause' : 'Resume',
        click: () => {
          settings = save({ ...settings, enabled: !settings.enabled });
          state = { ...state, streakSeconds: 0 };
          buildMenu();
        },
      },
      { label: 'Reset timer', click: () => { state = { ...state, streakSeconds: 0 }; buildMenu(); } },
      { type: 'separator' },
      { label: 'Settings…', click: openSettings },
      { type: 'separator' },
      { label: 'Activity Nudge — workshopai.lt', click: () => shell.openExternal(HOME_URL) },
      { label: 'Quit', click: () => app.quit() },
    ]),
  );
  tray.setToolTip(`Activity Nudge — ${statusLine()}`);
}

function notify(minutes: number) {
  if (!Notification.isSupported()) return;
  new Notification({
    title: settings.title,
    body: renderBody(settings.body, minutes),
    silent: false,
  }).show();
}

function runTick() {
  const now = Date.now();
  const elapsedSeconds = Math.max(0, Math.round((now - lastTickAt) / 1000));
  lastTickAt = now;

  const result = tick(settings, state, {
    idleSeconds: powerMonitor.getSystemIdleTime(),
    now,
    hour: new Date().getHours(),
    elapsedSeconds,
  });
  state = result.state;
  if (result.nudge) notify(result.minutes);
  buildMenu();
}

function openSettings() {
  if (settingsWindow) {
    settingsWindow.show();
    settingsWindow.focus();
    return;
  }
  settingsWindow = new BrowserWindow({
    width: 460,
    height: 640,
    resizable: false,
    title: 'Activity Nudge — Settings',
    autoHideMenuBar: true,
    webPreferences: { preload: join(__dirname, 'preload.js') },
  });
  settingsWindow.loadFile(join(__dirname, '..', 'assets', 'settings.html'));
  settingsWindow.on('closed', () => { settingsWindow = null; });
}

function applyLaunchAtLogin(enabled: boolean) {
  // Not supported when running from a dev checkout on Linux; harmless to skip.
  if (process.platform === 'linux') return;
  app.setLoginItemSettings({ openAtLogin: enabled, openAsHidden: true });
}

app.on('second-instance', openSettings);
app.on('window-all-closed', () => { /* tray app: closing the window must not quit */ });

app.whenReady().then(() => {
  settings = load();
  applyLaunchAtLogin(settings.launchAtLogin);

  if (process.platform === 'darwin') app.dock?.hide();
  if (process.platform === 'win32') app.setAppUserModelId('lt.workshopai.activity-nudge');

  tray = new Tray(trayIcon());
  tray.on('double-click', openSettings);
  buildMenu();

  nativeTheme.on('updated', () => tray?.setImage(trayIcon()));

  // A resumed machine should not count the time it spent asleep as sitting.
  powerMonitor.on('resume', () => { state = { ...state, streakSeconds: 0 }; lastTickAt = Date.now(); });
  powerMonitor.on('unlock-screen', () => { state = { ...state, streakSeconds: 0 }; lastTickAt = Date.now(); });

  lastTickAt = Date.now();
  timer = setInterval(runTick, TICK_MS);

  ipcMain.handle('settings:get', () => settings);
  ipcMain.handle('settings:set', (_e, next: Settings) => {
    settings = save(next);
    applyLaunchAtLogin(settings.launchAtLogin);
    buildMenu();
    return settings;
  });
  ipcMain.handle('settings:defaults', () => DEFAULTS);
  ipcMain.handle('settings:test', () => { notify(settings.nudgeAfterMinutes); });
  ipcMain.handle('app:home', () => shell.openExternal(HOME_URL));
});

app.on('before-quit', () => { if (timer) clearInterval(timer); });
