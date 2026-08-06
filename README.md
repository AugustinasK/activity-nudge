# Activity Nudge

A quiet tray app that reminds you to stand up after a stretch of uninterrupted work.

No account, no server, no telemetry. It runs on your machine, counts on your machine, and talks to nothing.

[![Download](https://img.shields.io/github/v/release/AugustinasK/activity-nudge?label=Download&style=for-the-badge&color=1c1c1c)](https://github.com/AugustinasK/activity-nudge/releases/latest)

![platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-333)
![license](https://img.shields.io/badge/license-MIT-333)

**[⬇ Download the latest release](https://github.com/AugustinasK/activity-nudge/releases/latest)** — Windows installer, macOS `.dmg`, Linux AppImage.

## Why another reminder app

Most of them fire on a wall clock: every 60 minutes, whatever you were doing. So the reminder arrives two minutes after you got back from lunch, you dismiss it, and a week later you have trained yourself to ignore it.

activityNudge measures **uninterrupted work** instead. It asks the operating system how long it has been since you last touched the keyboard or mouse. Step away for five minutes and the timer resets on its own — no button to press, nothing to remember. The nudge only arrives when you have genuinely been sitting there the whole time.

That single difference is the entire point of the app.

## What it does

- Sits in the tray or menu bar; no window unless you open one
- Counts continuous activity; a real idle break resets it
- Sends a native notification when you cross your threshold
- Stays quiet outside your active hours, and during a cooldown after each nudge
- Resets itself when the machine sleeps or the screen locks

## Settings

Everything is configurable from the tray menu → **Settings…**

| Setting | Default | What it means |
|---|---|---|
| Nudge after | 60 min | Uninterrupted work before a reminder |
| Cooldown | 60 min | Minimum gap between two reminders |
| Break threshold | 180 s | Idle time that counts as a real break and resets the timer |
| Active hours | 8–23 | Outside this window it stays silent (may wrap past midnight) |
| Title / Body | — | Your own wording. `{minutes}` is replaced with the streak length |
| Start with system | on | Launch at login, hidden |
| Nudges enabled | on | Master switch; also available as Pause in the tray menu |

## Install

| Platform | File |
|---|---|
| Windows | `ActivityNudge-Setup-x.y.z.exe` |
| macOS | `Activity Nudge-x.y.z.dmg` (Intel and Apple Silicon) |
| Linux | `Activity Nudge-x.y.z.AppImage` |

Grab one from **[Releases](https://github.com/AugustinasK/activity-nudge/releases/latest)**, or build it yourself:

```bash
npm install
npm run dist:win     # Windows
npm run dist:mac     # macOS
npm run dist         # current platform
```

**Windows:** the installer is unsigned, so SmartScreen shows "Windows protected your PC". Click *More info* → *Run anyway*. There is no form to fill in for this: SmartScreen's "unknown publisher" prompt is a reputation signal, not a malware detection, and consumer endpoints have no manual review path. Microsoft's file-submission form clears a false *detection*, which is a different problem.

Signing would change the shape of it rather than remove it: an unsigned build starts from zero reputation with every release, whereas a signed one accrues reputation to the certificate. Since 2024 an EV certificate no longer grants instant trust either. Trusted Signing (now Artifact Signing) is about $10/month and open to individuals — worth it once this is distributed widely, not before.

**macOS:** builds here are unsigned, so the first launch shows Gatekeeper's warning. Open it once via right-click → Open, or System Settings → Privacy & Security → Open Anyway. Signing requires a paid Apple Developer account and is deliberately not part of this project.

## Development

```bash
npm install
npm start     # build and run
npm test      # timing logic
```

The decision logic lives in [`src/tracker.ts`](src/tracker.ts) and is deliberately free of Electron and of the system clock, so it can be tested directly. Reproducing "an hour of work, then a five minute break" through a GUI is not a test anyone runs twice — so it is covered by [`src/tracker.test.ts`](src/tracker.test.ts) instead: thresholds, breaks, cooldowns, quiet hours that wrap past midnight, and settings sanitising.

The streak accumulates **real elapsed time** rather than tick counts. A throttled timer or a sleeping machine would otherwise under-count silently and the reminder would arrive late.

## License

MIT
