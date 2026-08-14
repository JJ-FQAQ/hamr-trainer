# HAMR Trainer

A drift-free pace controller for the **20 m HAMR** (High Aerobic Multi-shuttle Run). It beeps when you have to be at the next line, counts your shuttles, and keeps working with no signal.

**Live app: <https://jj-fqaq.github.io/hamr-trainer/>**

> **Unofficial.** Not affiliated with, endorsed by, or connected to the U.S. Air Force or the Department of Defense. It is a personal training aid, nothing more. Always run the real assessment under whoever officially administers it.

---

## Safety

**Stop immediately** if you feel chest pain, dizziness, faintness, sharp pain, or shortness of breath that is unusual or severe for you.

This is not a medical device and gives no medical advice. Shuttle running is a maximal-effort test. If you have any reason to think you should be cleared before doing hard interval work, get cleared first.

---

## What it does

The whole protocol reduces to one number. You cover 20 m per shuttle, so at a pace of `v` km/h each shuttle takes

```
t = 0.020 km / v km/h  ->  72000 / v  milliseconds
```

Level 5 is 10.5 km/h, so 6857.142857… ms per shuttle. Nothing in the app stores a pre-rounded interval. Every cue time is derived from the pace table at the moment it is scheduled, and cues are handed to the Web Audio clock ahead of time rather than fired from `setTimeout`, so the beeps do not accumulate error over a long workout the way a naive timer does.

The built-in pace table covers levels 1 to 21 (8.5 km/h to 18.0 km/h).

### Five tabs

| Tab | What it is |
| --- | --- |
| **Train** | Pick a workout, start it, run it. Live shuttle count, level, pace, and time to the next line. |
| **Presets** | Six built-in workouts, including the `L5 → L6 Bridge` (three rounds shifting volume from Level 5 to Level 6: 6+2, 5+3, 4+4, holding 24 shuttles total while the share at the harder pace climbs 25% → 50%). |
| **Builder** | Build your own workout from shuttle steps, timed rests, and manual steps. |
| **History** | Past sessions, stored locally on the device. |
| **Settings** | Beeps, voice, haptics, wake lock, theme. |

Nothing leaves your phone. There is no backend, no account, and no analytics. History lives in `localStorage` and disappears if you clear site data.

---

## Run it locally

Requires Node 20 or newer.

```bash
git clone https://github.com/JJ-FQAQ/hamr-trainer.git
cd hamr-trainer
npm install
npm run dev
```

Then open the URL Vite prints (usually <http://localhost:5173/hamr-trainer/> — note the `/hamr-trainer/` path, it matches the Pages base).

Other scripts:

```bash
npm run test       # vitest, the timing/engine/storage suite
npm run typecheck  # tsc -b
npm run lint       # oxlint
npm run build      # tsc -b && vite build  -> dist/
npm run preview    # serve the production build
```

The service worker is deliberately **off** in dev (it would cache the file you are editing). To exercise offline behaviour, use `npm run build && npm run preview`.

---

## Install it on an iPhone

There is no App Store build. It installs as a Home Screen web app.

1. Open <https://jj-fqaq.github.io/hamr-trainer/> **in Safari**. Chrome and Firefox on iOS cannot install to the Home Screen.
2. Tap the **Share** button (the square with the arrow).
3. Scroll and tap **Add to Home Screen**, then **Add**.
4. Launch it from the Home Screen icon, not from Safari. It opens full screen with no browser chrome.

Once it has loaded a single time it is cached and runs with the phone in airplane mode.

---

## Known iOS limitations

These are real platform gaps, not bugs in the app. Every one is detected at runtime rather than guessed from a version string, and Settings shows you what your particular phone actually supports.

**The ring/silent switch can mute the beeps.** The only documented fix is `navigator.audioSession`, which is Safari-only and still marked experimental (WebKit bug 237322). The app sets it to `playback` when it exists. If your iOS build does not expose it, the hardware mute switch will silence the cues — **check the switch is off silent before you start**, and turn the volume up.

**The screen can sleep mid-workout.** Screen Wake Lock works in a Safari tab from iOS 16.4, but was broken in Home Screen (standalone) web apps until **iOS 18.4** (WebKit bug 254545). On older iOS in a Home Screen install, expect the screen to sleep. Low Power Mode can also refuse the lock outright. Workaround: set Settings → Display & Brightness → Auto-Lock to Never for the session.

**No vibration, ever.** `navigator.vibrate` does not exist on iOS Safari at any version. Haptics are decoration on iOS and nothing in the timing depends on them. They work on Android.

**Keep the app open and the screen on.** iOS throttles backgrounded tabs. If you switch apps or the phone locks, cues can be missed or arrive late. Put the phone down with the app in front.

**Voice callouts are layered over the beep, never instead of it.** `speechSynthesis` exists on iOS, but its mid-session reliability and whether it ducks Web Audio are not something this project has verified. The beep is the source of truth.

---

## Tech

React 19 + TypeScript + Vite 8, `vite-plugin-pwa` (Workbox `generateSW`) for the offline shell, Vitest for the suite. No runtime dependencies beyond React. Deployed by GitHub Actions to GitHub Pages on every push to `main`; the workflow runs the tests first, so a red suite cannot deploy.

`base` is `/hamr-trainer/` and the manifest `id`, `start_url`, and `scope` all match it. If you fork this under a different repo name, change `BASE` in `vite.config.ts` or you will get a white screen and 404s on every chunk.

## License

MIT. See [LICENSE](LICENSE).
