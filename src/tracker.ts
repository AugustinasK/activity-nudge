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

export function renderBody(template: string, minutes: number): string {
  return template.replace(/\{minutes\}/g, String(minutes));
}
