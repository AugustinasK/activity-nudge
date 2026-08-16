/**
 * Timing rules are the whole product, and they are the one thing a GUI cannot
 * be used to check: reproducing "an hour of work, then a five minute break"
 * by hand is not a test anyone runs twice.
 *
 * Run with: npm test
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { DEFAULTS, sanitize, withinActiveHours, type Settings } from './settings';
import { renderBody, statusLine, tick, type TrackerState, shouldOpenSettings, AUTOSTART_FLAG } from './tracker';

const S = (over: Partial<Settings> = {}): Settings => ({ ...DEFAULTS, ...over });
const FRESH: TrackerState = { streakSeconds: 0, lastNudgeAt: 0 };
const NOON = new Date(2026, 0, 1, 12, 0, 0).getTime();

/** Runs `minutes` of activity in 30 s steps, exactly as the app ticks. */
function work(settings: Settings, state: TrackerState, minutes: number, opts: { idle?: number; hour?: number; from?: number } = {}) {
  let s = state;
  let nudges = 0;
  let at = opts.from ?? NOON;
  for (let i = 0; i < minutes * 2; i++) {
    at += 30_000;
    const r = tick(settings, s, { idleSeconds: opts.idle ?? 0, now: at, hour: opts.hour ?? 12, elapsedSeconds: 30 });
    s = r.state;
    if (r.nudge) nudges++;
  }
  return { state: s, nudges, at };
}

test('no nudge before the threshold', () => {
  const { nudges } = work(S(), FRESH, 59);
  assert.equal(nudges, 0);
});

test('nudges once at the threshold', () => {
  const { nudges } = work(S(), FRESH, 61);
  assert.equal(nudges, 1);
});

test('a real break resets the streak', () => {
  const settings = S();
  // 50 minutes in, then idle past the break threshold
  const a = work(settings, FRESH, 50);
  const broken = tick(settings, a.state, { idleSeconds: settings.breakAfterSeconds, now: a.at, hour: 12, elapsedSeconds: 30 });
  assert.equal(broken.state.streakSeconds, 0, 'streak should be cleared by a break');
  // and 20 more minutes must not be enough on its own
  const b = work(settings, broken.state, 20, { from: a.at });
  assert.equal(b.nudges, 0);
});

test('idle shorter than the break threshold does not reset', () => {
  const settings = S({ breakAfterSeconds: 180 });
  const a = work(settings, FRESH, 30, { idle: 120 });
  assert.ok(a.state.streakSeconds > 0, 'brief idling is still working time');
});

test('cooldown prevents a second nudge straight away', () => {
  const settings = S({ nudgeAfterMinutes: 1, cooldownMinutes: 60 });
  const { nudges } = work(settings, FRESH, 30);
  assert.equal(nudges, 1, 'only the first nudge may fire inside the cooldown');
});

test('after the cooldown a further nudge is allowed', () => {
  const settings = S({ nudgeAfterMinutes: 1, cooldownMinutes: 10 });
  const { nudges } = work(settings, FRESH, 40);
  assert.ok(nudges >= 2, `expected repeat nudges, got ${nudges}`);
});

test('quiet hours are respected', () => {
  const settings = S({ activeFromHour: 8, activeToHour: 23 });
  const { nudges } = work(settings, FRESH, 90, { hour: 3 });
  assert.equal(nudges, 0);
});

test('active window may wrap past midnight', () => {
  const s = S({ activeFromHour: 22, activeToHour: 6 });
  assert.equal(withinActiveHours(s, 23), true);
  assert.equal(withinActiveHours(s, 2), true);
  assert.equal(withinActiveHours(s, 12), false);
});

test('paused means never', () => {
  const { nudges, state } = work(S({ enabled: false }), FRESH, 120);
  assert.equal(nudges, 0);
  assert.equal(state.streakSeconds, 0);
});

test('streak follows real elapsed time, not tick count', () => {
  // One tick that covers 40 minutes — what a throttled timer or a sleeping
  // machine looks like. Counting ticks would report 30 seconds.
  const r = tick(S(), { streakSeconds: 20 * 60, lastNudgeAt: 0 }, {
    idleSeconds: 0, now: NOON, hour: 12, elapsedSeconds: 40 * 60,
  });
  assert.equal(r.nudge, true);
  assert.equal(r.minutes, 60);
});

test('nudging restarts the streak', () => {
  const r = tick(S(), { streakSeconds: 60 * 60, lastNudgeAt: 0 }, {
    idleSeconds: 0, now: NOON, hour: 12, elapsedSeconds: 30,
  });
  assert.equal(r.nudge, true);
  assert.equal(r.state.streakSeconds, 0);
  assert.equal(r.state.lastNudgeAt, NOON);
});

test('body template substitutes the streak length', () => {
  assert.equal(renderBody('after {minutes} min', 73), 'after 73 min');
  assert.equal(renderBody('no placeholder', 73), 'no placeholder');
});

test('settings from the form are clamped, never trusted', () => {
  const s = sanitize({ nudgeAfterMinutes: -5, breakAfterSeconds: 999999, activeFromHour: 99, title: '   ' } as Partial<Settings>);
  assert.equal(s.nudgeAfterMinutes, 1);
  assert.equal(s.breakAfterSeconds, 3600);
  assert.equal(s.activeToHour <= 23, true);
  assert.equal(s.activeFromHour, 23);
  assert.equal(s.title, DEFAULTS.title, 'blank title falls back instead of showing an empty notification');
});

test('non-numeric input falls back to the default', () => {
  const s = sanitize({ nudgeAfterMinutes: 'abc' as unknown as number });
  assert.equal(s.nudgeAfterMinutes, DEFAULTS.nudgeAfterMinutes);
});

/**
 * The label is the only thing the user ever sees between nudges, so a label
 * that promises a nudge which cannot come is a bug in its own right.
 */
test('outside active hours the label says why, not "in 0 min"', () => {
  const s = { ...DEFAULTS, activeFromHour: 8, activeToHour: 23 };
  const line = statusLine(s, { streakSeconds: 75 * 60, lastNudgeAt: 0 }, { now: 0, hour: 0 });
  assert.equal(line, 'Sitting 75 min · quiet until 08:00');
});

test('during the cooldown the countdown follows the cooldown, not the streak', () => {
  const s = { ...DEFAULTS, nudgeAfterMinutes: 60, cooldownMinutes: 60 };
  const now = 10 * 60 * 60_000;
  // Nudged 20 minutes ago, so 40 remain — even though the streak is short.
  const line = statusLine(s, { streakSeconds: 5 * 60, lastNudgeAt: now - 20 * 60_000 }, { now, hour: 10 });
  assert.equal(line, 'Sitting 5 min · next nudge in 55 min');
});

test('within active hours and idle cooldown the countdown is the streak', () => {
  const s = { ...DEFAULTS, nudgeAfterMinutes: 60 };
  const line = statusLine(s, { streakSeconds: 10 * 60, lastNudgeAt: 0 }, { now: 0, hour: 10 });
  assert.equal(line, 'Sitting 10 min · next nudge in 50 min');
});

test('paused says paused, whatever the clock', () => {
  const s = { ...DEFAULTS, enabled: false };
  assert.equal(statusLine(s, { streakSeconds: 999, lastNudgeAt: 0 }, { now: 0, hour: 3 }), 'Paused');
});

test('a second launch opens settings when a person started it', () => {
  assert.equal(shouldOpenSettings(['C:\\...\\Activity Nudge.exe']), true);
});

test('a second launch stays quiet when Windows started it', () => {
  // Augi's machine carried TWO autostart entries for the same exe, so every
  // boot launched a second copy — and it greeted him with a settings window.
  assert.equal(shouldOpenSettings(['C:\\...\\Activity Nudge.exe', AUTOSTART_FLAG]), false);
});

test('the flag is read anywhere in the arguments', () => {
  assert.equal(shouldOpenSettings(['exe', '--other', AUTOSTART_FLAG, '--more']), false);
});
