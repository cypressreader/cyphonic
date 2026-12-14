# CyPhonic

Sound & Discovery. A free personal radio app for Android (built for the Samsung Z Fold).

- **Station picks:** ListenBrainz similar songs and artists (free, no key), steered by thumbs, skips,
  Familiar / Discovery / Deep cuts, Add variety, no repeats, "I'm tired of this song" and the Mellow to Upbeat dial.
- **Tempo and energy:** AcousticBrainz where it has the song; otherwise an estimate from genre.
- **Playback:** Apple's public iTunes Search API (no key) finds each song and plays its 30-second preview.
  "Open in Apple Music" plays the full song there.
- No paid keys, no accounts, no Apple Developer membership.

## Layout

- `www/index.html` is the whole app.
- `native/` holds the small Android pieces (background playback, in-app updater, share).
- `scripts/prepare_android.py` applies them to the generated Capacitor project.
- `tests/run.js` runs the app in a browser with recorded service answers: `npm ci && node tests/run.js`.
  `node tests/run.js --live --only=live:` checks the real ListenBrainz and AcousticBrainz services.

## Builds

Every push to `main` runs the tests, builds a signed APK and publishes it as a GitHub Release.
The app's **Check for updates** button installs the newest release.

Repo secrets needed: `KEYSTORE_BASE64` and `KEYSTORE_PASSWORD` (key alias `cyphonic`).
The signing key must never change, or phones will refuse the update.
