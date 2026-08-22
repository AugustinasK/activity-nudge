import { app, BrowserWindow, ipcMain, Menu, nativeImage, nativeTheme, Notification, powerMonitor, shell, Tray } from 'electron';
import { execFile } from 'node:child_process';
import { join } from 'node:path';

import { DEFAULTS, load, save, type Settings } from './settings';
import { AUTOSTART_FLAG, renderBody, shouldOpenSettings, statusLine, tick, type TrackerState } from './tracker';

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

function status(): string {
  return statusLine(settings, state, { now: Date.now(), hour: new Date().getHours() });
}

function buildMenu() {
  if (!tray) return;
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: status(), enabled: false },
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
  tray.setToolTip(`Activity Nudge — ${status()}`);
}

/**
 * Kiek laiko priminimas kabo, kol pats užsidaro.
 *
 * Windows pranešimas, kurio niekas neuždaro, lieka platformos eilėje. Vieno
 * užtenka: 2026-08-22 Augio kompiuteryje `WpnUserService` dėl tokios eilutės
 * ėmė kalti į diską po 6-7 MB/s ir per parą prirašė dešimtis gigabaitų. Bazėje
 * gulėjo mūsų pačių priminimas („Tu jau sėdi 60 minučių"), o platforma jo
 * nepristatydavo ir kartojo be perstojo.
 *
 * Priminimas yra bakstelėjimas, ne dokumentas: po pusės minutės jis nieko
 * nebepasako, o eilėje kainuoja realiai.
 */
const NUDGE_TTL_MS = 30_000;

let lastNudge: Notification | null = null;

function notify(minutes: number) {
  if (!Notification.isSupported()) return;

  // Ankstesnis priminimas užsidaro PRIEŠ naują: du „pasikrutink" vienas ant kito
  // nieko neprideda, o eilė auga.
  lastNudge?.close();

  const n = new Notification({
    title: settings.title,
    body: renderBody(settings.body, minutes),
    silent: false,
  });
  lastNudge = n;
  n.on('close', () => {
    if (lastNudge === n) lastNudge = null;
  });
  n.show();
  setTimeout(() => {
    n.close();
  }, NUDGE_TTL_MS).unref?.();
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

/**
 * Windows writes the autostart entry under a key named after the app, and the
 * name depends on whether `setAppUserModelId` has run yet. An earlier version
 * called it AFTER registering autostart, so the entry landed under
 * `lt.workshopai.activity-nudge`; the current order produces
 * `electron.app.Activity Nudge`. Both stayed, both launched, and the second
 * copy opened the settings window on every boot (Augi 2026-08-16).
 *
 * Removing the stale key is the other half of the fix — the ordering below
 * stops new duplicates, this clears the one already there. Silent by design: on
 * a machine that never had it, there is nothing to report.
 */
function removeLegacyAutostart() {
  if (process.platform !== 'win32') return;
  execFile(
    'reg',
    ['delete', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', 'lt.workshopai.activity-nudge', '/f'],
    () => { /* absent is the normal case */ },
  );
}

function applyLaunchAtLogin(settings: Settings) {
  // Not supported when running from a dev checkout on Linux; harmless to skip.
  if (process.platform === 'linux') return;
  app.setLoginItemSettings({
    openAtLogin: settings.launchAtLogin,
    // macOS only, and ignored on Windows — which is why the flag below exists.
    openAsHidden: settings.startMinimized,
    // The argument is what lets a launch say where it came from. Windows can
    // hold more than one autostart entry for the same program, and without it
    // the extra copy greets you with the settings window every morning.
    args: settings.startMinimized ? [AUTOSTART_FLAG] : [],
  });
}

app.on('second-instance', (_e, argv) => {
  // A person double-clicking the icon wants the window. A duplicate autostart
  // entry does not, and says so through its arguments.
  if (shouldOpenSettings(argv)) openSettings();
});
app.on('window-all-closed', () => { /* tray app: closing the window must not quit */ });

app.whenReady().then(() => {
  settings = load();

  // Identity first: the autostart key is named after the app, so registering
  // it before this line writes the entry under a different name.
  if (process.platform === 'darwin') app.dock?.hide();
  if (process.platform === 'win32') app.setAppUserModelId('lt.workshopai.activity-nudge');

  removeLegacyAutostart();
  applyLaunchAtLogin(settings);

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
    applyLaunchAtLogin(settings);
    buildMenu();
    return settings;
  });
  ipcMain.handle('settings:defaults', () => DEFAULTS);
  ipcMain.handle('settings:test', () => { notify(settings.nudgeAfterMinutes); });
  ipcMain.handle('app:home', () => shell.openExternal(HOME_URL));
});

app.on('before-quit', () => { if (timer) clearInterval(timer); });
