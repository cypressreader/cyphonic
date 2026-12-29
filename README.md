# Cyren

_Formerly CyPhonic. The app id (`com.cyphonic.app`), the signing key alias, the repository and `cyphonic.apk` keep the old name on purpose, so installed copies keep updating._

Sound & Discovery. A free personal radio app for Android (built for the Samsung Z Fold).

- **Station picks:** ListenBrainz similar songs and artists (free, no key), steered by thumbs, skips,
  Familiar / Discovery / Deep cuts, artists you add in Tune, no repeats, "Hide this song for a month" and the energy dial.
- **Tempo and energy:** AcousticBrainz where it has the song; otherwise an estimate from genre.
- **Playback:** Apple's public iTunes Search API (no key) finds each song, its artwork and its length. In the Android app the
  whole song then plays from YouTube (its public search and embedded player, no key), matched by artist, title and length.
- **The progress bar:** a plain bar drawn on a canvas, colored from the album art the way the background is (since 3.3, in the
  app and on the web alike). The app asks for no microphone or "record audio" permission, and the build fails if one appears.
  When no YouTube copy plays, or "Full songs" is off in Settings, Apple's 30-second preview plays instead.
- **Library (since 3.4):** pinned favorites (up to 8), your own groups, sort, filter and search, rename, and a "Playing from"
  switcher on the player. A station can be sent as a link (`cypressreader.com/Cyren/#st=…`, the seeds and settings only).
- **Lyrics:** LRCLIB (free, no key). Timed lyrics move with full YouTube songs.
- **Volume:** smooth song changes (a short fade, on by default) and "Same volume for every song" (off by default), which uses
  AcousticBrainz's replay-gain measurement. An iPhone doesn't let a web page change the volume, so both are Android only.
- **Sleep timer, wake-up alarm and widget:** the sleep timer works everywhere. In the Android app, "Wake up to a station" uses
  Android's alarm clock (`CyAlarm`, set again after a restart) and a Home Screen widget (`CyWidget`) shows the song with
  Thumbs down, Play/Pause, Next and Thumbs up.
- **Your listening:** minutes, songs, top artists and stations for each month, kept on the phone.
- No paid keys, no accounts, no Apple Developer membership.

## Layout

- `www/index.html` is the whole app.
- `native/` holds the small Android pieces (background playback, in-app updater, share, the wake-up alarm, the Home Screen widget, and `CyWebView`, which keeps YouTube playing with the screen off).
- `scripts/prepare_android.py` applies them to the generated Capacitor project.
- `tests/run.js` runs the app in a browser with recorded service answers: `npm ci && node tests/run.js`.
  `node tests/run.js --live --only=live:` checks the real ListenBrainz and AcousticBrainz services.

## Web version

The same `www/index.html` also runs in a browser at https://cypressreader.com/Cyren/ (made for an iPhone: Safari, Share, Add to Home Screen).
`worker/cyren-worker.js` is a Cloudflare Worker on the `cypressreader.com/Cyren*` route: it serves `www/` from this repo's `web` marker (a branch the build moves forward only after every test has passed; until it exists, `main` is served) and relays the YouTube search the browser cannot make itself (`POST /Cyren/api/yt`).
The same worker also keeps the list of people who may use Cyren (`/Cyren/api/acct`, in the KV namespace `cyren-people`, bound as `CY`) and asks Claude for "Tell Claude" (`/Cyren/api/ai`, with the secret `ANTHROPIC_API_KEY` set by David in the Cloudflare dashboard; it is never in the repo or the app).
It also holds the app back on the web: without a valid sign-in cookie (`cyt`) the page request gets a small sign-in page instead (`GATE` in the worker).
**Listen together** (10.9) is one small room per group on the worker (`Room`, a Cloudflare Durable Object, inside the free plan). It holds first names, the songs in line and the song that is on, never a sign-in name, and is erased ten minutes after the last person leaves. `tests/room.js` runs the same code without the internet. Since 11.0 a room can be on a live station instead (`S.live`: only the station's id and name are sent, each phone looks up the address; the song on waits; a room with somebody on an older Cyren in it says no), and has a chat (the last hundred messages, under the key `c`, erased with the room; you see what was said since you came in). From 11.2.1 the room also keeps its last twelve songs (title, artist, who picked it, skipped or not) so what comes next goes with them, and marks (short hashes) of the songs and artists each person dislikes, which only the server compares; an artist two people share is told to those two. Since 11.2.2 a heart or a No on the song that is on, a vote for this party, is told to everybody in the room. Thumbs up and down are your own likes and dislikes, and nobody there is told of them.

**The radio globe** (11.0): `gb*` in `www/index.html`, drawn on a canvas from `www/globe/*.json` (coast, borders, states, cities; from Natural Earth, public domain). The stations come from the branch `radio`, made every Tuesday by `scripts/radio/build.js` (`.github/workflows/radio.yml`): radio-browser.info, the IPRD catalog and Wikidata, each doubtful address tried first. A station that must be there goes in `scripts/radio/extra.json`. A work branch publishes to `radio-test` instead; only `main` writes `radio`, and the job stops when the list is suddenly much shorter than last week.

Deploy it with: `PUT accounts/<id>/workers/scripts/cyren` (multipart: the file as `cyren-worker.js`, plus metadata `{"main_module":"cyren-worker.js","compatibility_date":"2024-11-01","bindings":[{"type":"kv_namespace","name":"CY","namespace_id":"e997dce0d68048d9937d546dbcefb6b9"},{"type":"ratelimit","name":"RL","namespace_id":"1001","simple":{"limit":10,"period":60}},{"type":"durable_object_namespace","name":"ROOM","class_name":"Room"}],"keep_bindings":["secret_text"]}`; the first deploy with `Room` (done 28 Dec 2026) also had `"migrations":{"new_tag":"v1","new_sqlite_classes":["Room"]}`, and never again). Leaving out `keep_bindings` deletes the Claude key and the two keys `SIGN_KEY` (sign-ins) and `PW_KEY` (the passwords the owner can read), each 32 random bytes in base64url. The worker reads them from its settings when they are there, and from the storage when they are not. `RL` is Cloudflare's own free limit on sign-in tries per address (the worker also runs without it).
A push to main reaches the web version once its tests pass; a push that fails them leaves the web version as it was. The worker only needs deploying again if `worker/cyren-worker.js` changes.
Full songs stop when an iPhone's screen locks; Apple's 30-second previews keep going.

## The morning check

`scripts/services-check.js` asks each real service one question the app asks (Apple, ListenBrainz, lyrics, and YouTube read by the app's own picker). `.github/workflows/services-check.yml` runs it every morning; when a service is down it opens an issue, which GitHub emails, and closes it on the first good morning. Run it by hand with `node scripts/services-check.js`.

## Builds

Every push to `main` runs the tests, builds a signed APK and publishes it as a GitHub Release.
The app's **Check for updates** button installs the newest release.

Repo secrets needed: `KEYSTORE_BASE64` and `KEYSTORE_PASSWORD` (key alias `cyphonic`).
The signing key must never change, or phones will refuse the update.
