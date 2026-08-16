import type { Settings } from './settings';
import { withinActiveHours } from './settings';

export interface TrackerState {
  /** Seconds of uninterrupted activity accumulated so far. */
  streakSeconds: number;
  /** Epoch ms of the last nudge, or 0 if none yet. */
  lastNudgeAt: number;
}

export interface TickInput {
  idleSeconds: number;
  now: number;
  hour: number;
  /** Seconds since the previous tick. */
  elapsedSeconds: number;
}

export interface TickResult {
  state: TrackerState;
  nudge: boolean;
  /** Streak length in whole minutes at the moment of the nudge. */
  minutes: number;
}

/**
 * One step of the decision. Kept free of Electron and of the clock so it can be
 * tested directly — the interesting bugs here are all about time, and time is
 * exactly what is painful to reproduce through a GUI.
 *
 * The streak grows by real elapsed time rather than by tick count: if the
 * machine sleeps or the timer is throttled, counting ticks would silently
 * under-count and the nudge would arrive late.
 */
export function tick(settings: Settings, state: TrackerState, input: TickInput): TickResult {
  const { idleSeconds, now, hour, elapsedSeconds } = input;

  if (!settings.enabled) {
    return { state: { ...state, streakSeconds: 0 }, nudge: false, minutes: 0 };
  }

  // A real break resets the streak. This is the whole reason idle time is read
  // from the OS instead of being inferred from a polling interval: stepping out
  // for five minutes between two checks would otherwise go unnoticed.
  if (idleSeconds >= settings.breakAfterSeconds) {
    return { state: { ...state, streakSeconds: 0 }, nudge: false, minutes: 0 };
  }

  const streakSeconds = state.streakSeconds + Math.max(0, elapsedSeconds);
  const minutes = Math.floor(streakSeconds / 60);

  const ready = minutes >= settings.nudgeAfterMinutes;
  const cooled = state.lastNudgeAt === 0 || now - state.lastNudgeAt >= settings.cooldownMinutes * 60_000;
  const inHours = withinActiveHours(settings, hour);

  if (ready && cooled && inHours) {
    // The streak restarts so the next nudge measures a fresh stretch rather
    // than firing again the moment the cooldown expires.
    return { state: { streakSeconds: 0, lastNudgeAt: now }, nudge: true, minutes };
  }

  return { state: { ...state, streakSeconds }, nudge: false, minutes };
}

/**
 * What the tray should say right now.
 *
 * The label used to be derived from the streak alone: `nudgeAfterMinutes -
 * minutes`, floored at zero. Past the active hours that left it reading "next
 * nudge in 0 min" for as long as you kept working, while no nudge was ever
 * going to arrive — the app looked broken when it was in fact doing exactly
 * what it had been told (Augi, 2026-08-06).
 *
 * A countdown must count down to something real. When nothing is due, the label
 * says why instead of promising zero.
 */
export function statusLine(settings: Settings, state: TrackerState,
                           input: { now: number; hour: number }): string {
  if (!settings.enabled) return 'Paused';

  const minutes = Math.floor(state.streakSeconds / 60);
  const sitting = `Sitting ${minutes} min`;

  if (!withinActiveHours(settings, input.hour)) {
    const from = String(settings.activeFromHour).padStart(2, '0');
    return `${sitting} · quiet until ${from}:00`;
  }

  const untilReady = Math.max(0, settings.nudgeAfterMinutes - minutes);
  const cooldownLeft = state.lastNudgeAt === 0
    ? 0
    : Math.max(0, Math.ceil((state.lastNudgeAt + settings.cooldownMinutes * 60_000 - input.now) / 60_000));

  return `${sitting} · next nudge in ${Math.max(untilReady, cooldownLeft)} min`;
}

export function renderBody(template: string, minutes: number): string {
  return template.replace(/\{minutes\}/g, String(minutes));
}

/** Flag the autostart entry carries, so a launch can say where it came from. */
export const AUTOSTART_FLAG = '--autostart';

/**
 * Should a SECOND launch bring up the settings window?
 *
 * Only one copy may run, so a second launch is normally a person double-clicking
 * the icon and wondering why nothing happened — showing settings is the right
 * answer for them.
 *
 * It is the wrong answer at boot. Windows can hold more than one autostart entry
 * for the same program (Augi's machine had two: one from the installer, one
 * written by Electron), and then the second one greets him with a window every
 * morning. The flag is what tells the two situations apart — the argument list,
 * not a guess about timing.
 */
export function shouldOpenSettings(argv: readonly string[]): boolean {
    return !argv.includes(AUTOSTART_FLAG);
}
