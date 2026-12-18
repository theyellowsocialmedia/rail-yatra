# Rail Yatra — Indian Railways simulator

Drive 22 Indian trains — Vande Bharat, Rajdhani, WAP-7, WDM-3A, steam and the Kalka–Shimla toy train — between the capitals of every state. Real routes, rivers and ghats, stations with vendors and crowds, signals and loop lines, level crossings, and platform announcements in English, Hindi and the local language.

## Play
- **Web / phone:** open the GitHub Pages link (Settings → Pages once the first workflow run finishes). On a phone, use the browser's *Add to Home screen* to install it as an app; it then works offline.
- **Android APK:** every push to `main` builds `RailYatra.apk` under *Actions → Build Android app → Artifacts*. Push a tag like `v1.0.0` to attach the APK to a GitHub Release.

## Modes and progression
- **Mission board:** eight skill challenges with bronze/silver/gold medals and sequential unlocks.
- **Driver career:** offline XP, ranks, journey history and precision-stop stats.
- **Train workshop:** choose single/double-heading locomotives plus 3–20 coaches or wagons (3–8 on narrow gauge); longer consists change power, train length and braking performance.
- **Journey resume:** fixed-route journeys save a checkpoint at each station. Turn off junction diversions to enable safe resume. Free-roam and branching journeys are not checkpointed yet.
- **Leaderboard:** local top-ten scores on this device only; no account or online leaderboard is connected.

## Controls
W / S or the lever: power and brake · Space: horn · D: doors · E: emergency brake · C: cycle seven views (cab, chase, trackside, bird, coach seat, door, flyby) · Z: auto-drive · T: time speed · H: headlight · X: sand · R: wipers

## Multiplayer architecture
See [MULTIPLAYER_ARCHITECTURE.md](MULTIPLAYER_ARCHITECTURE.md). The current game remains offline-first; online matchmaking, server authority and global rankings are documented as future work, not advertised as active features.

## Develop
```bash
npm run serve      # builds www/ and serves it on http://localhost:8080
npm run android    # builds, syncs and opens the Android project (needs Android Studio)
```
Game code: `main.js` (game loop, sound, HUD), `world.js` (scenery and stations), `track.js` (route, signals), `train.js` (rolling stock), `data.js` (capitals, routes, trains), `geo.js` (map maths), `progression.js` (missions, career and checkpoint persistence). Sounds in `sounds/` were made with ElevenLabs.
