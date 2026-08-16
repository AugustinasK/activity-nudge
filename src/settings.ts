import { app } from 'electron';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

export interface Settings {
  /** Minutes of uninterrupted work before a nudge. */
  nudgeAfterMinutes: number;
  /** Seconds of no keyboard/mouse that count as a real break and reset the streak. */
  breakAfterSeconds: number;
  /** Minimum minutes between two nudges. */
  cooldownMinutes: number;
  /** Local hours during which nudges are allowed, 0–23. */
  activeFromHour: number;
  activeToHour: number;
  title: string;
  body: string;
  launchAtLogin: boolean;
  /**
   * Start into the tray, without the settings window.
   *
   * On by default: a nudge app has nothing to say at boot, and a window that
   * opens by itself every morning is something to close every morning.
   */
  startMinimized: boolean;
  enabled: boolean;
}

export const DEFAULTS: Settings = {
  nudgeAfterMinutes: 60,
  breakAfterSeconds: 180,
  cooldownMinutes: 60,
  activeFromHour: 8,
  activeToHour: 23,
  title: 'Time to move',
  // {minutes} is replaced with the actual streak length.
  body: "You've been at it for {minutes} minutes. Stand up, roll your shoulders back.",
  launchAtLogin: true,
  startMinimized: true,
  enabled: true,
};

const FILE = () => join(app.getPath('userData'), 'settings.json');

const NUMERIC: Array<[keyof Settings, number, number]> = [
  ['nudgeAfterMinutes', 1, 600],
  ['breakAfterSeconds', 30, 3600],
  ['cooldownMinutes', 1, 600],
  ['activeFromHour', 0, 23],
  ['activeToHour', 0, 23],
];

/**
 * Values come from a text field the user can type anything into, so every one
 * is clamped rather than trusted. A silently broken setting would look exactly
 * like the app not working.
 */
export function sanitize(input: Partial<Settings>): Settings {
  const out: Settings = { ...DEFAULTS, ...input };
  for (const [key, min, max] of NUMERIC) {
    const n = Number(out[key]);
    (out[key] as number) = Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : (DEFAULTS[key] as number);
  }
  out.title = String(out.title ?? '').trim() || DEFAULTS.title;
  out.body = String(out.body ?? '').trim() || DEFAULTS.body;
  out.launchAtLogin = Boolean(out.launchAtLogin);
  out.startMinimized = Boolean(out.startMinimized);
  out.enabled = Boolean(out.enabled);
  return out;
}

export function load(): Settings {
  try {
    return sanitize(JSON.parse(readFileSync(FILE(), 'utf8')));
  } catch {
    return { ...DEFAULTS };
  }
}

export function save(settings: Settings): Settings {
  const clean = sanitize(settings);
  const path = FILE();
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(clean, null, 2), 'utf8');
  return clean;
}

/** True when `hour` falls inside the active window, including windows that wrap midnight. */
export function withinActiveHours(s: Settings, hour: number): boolean {
  if (s.activeFromHour === s.activeToHour) return true;
  if (s.activeFromHour < s.activeToHour) {
    return hour >= s.activeFromHour && hour < s.activeToHour;
  }
  return hour >= s.activeFromHour || hour < s.activeToHour;
}
