# Cyren

_Formerly CyPhonic. The app id (`com.cyphonic.app`), the signing key alias, the repository and `cyphonic.apk` keep the old name on purpose, so installed copies keep updating._

Sound & Discovery. A free personal radio app for Android (built for the Samsung Z Fold).

- **Station picks:** ListenBrainz similar songs and artists (free, no key), steered by thumbs, skips,
  Familiar / Discovery / Deep cuts, Add variety, no repeats, "I'm tired of this song" and the Mellow to Upbeat dial.
- **Tempo and energy:** AcousticBrainz where it has the song; otherwise an estimate from genre.
- **Playback:** Apple's public iTunes Search API (no key) finds each song, its artwork and its length. In the Android app the
  whole song then plays from YouTube (its public search and embedded player, no key), matched by artist, title and length.
- **The wave (progress bar):** a "wake" (one solid wave) drawn on a canvas. For a preview its heights come from the preview's own sound;
  for a full song, if the person allows it, from Android's visualizer (`android.media.audiofx.Visualizer` on the output mix,
  which needs the RECORD_AUDIO permission; only three band levels a moment reach the page, nothing is recorded). Without it,
  a per-song sketch from the song's energy.
  When no YouTube copy plays, or "Full songs from YouTube" is off in settings, Apple's 30-second preview plays instead.
- No paid keys, no accounts, no Apple Developer membership.

## Layout

- `www/index.html` is the whole app.
- `native/` holds the small Android pieces (background playback, in-app updater, share, and `CyWebView`, which keeps YouTube playing with the screen off).
- `scripts/prepare_android.py` applies them to the generated Capacitor project.
- `tests/run.js` runs the app in a browser with recorded service answers: `npm ci && node tests/run.js`.
  `node tests/run.js --live --only=live:` checks the real ListenBrainz and AcousticBrainz services.

## Web version

The same `www/index.html` also runs in a browser at https://cypressreader.com/Cyren/ (made for an iPhone: Safari, Share, Add to Home Screen).
`worker/cyren-worker.js` is a Cloudflare Worker on the `cypressreader.com/Cyren*` route: it serves `www/` from this repo's main branch and relays the YouTube search the browser cannot make itself (`POST /Cyren/api/yt`).
Pushing to main updates the web version straight away; the worker only needs deploying again if `worker/cyren-worker.js` changes.
On the web, the bar under the song is a plain bar in the album art's colors. Full songs stop when an iPhone's screen locks; Apple's 30-second previews keep going.

## Builds

Every push to `main` runs the tests, builds a signed APK and publishes it as a GitHub Release.
The app's **Check for updates** button installs the newest release.

Repo secrets needed: `KEYSTORE_BASE64` and `KEYSTORE_PASSWORD` (key alias `cyphonic`).
The signing key must never change, or phones will refuse the update.
