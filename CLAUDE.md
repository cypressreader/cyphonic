# Cyren — read this first, every session

**Before anything else, read `HANDOFF.md`** (what's live, what's next, what needs a phone).
If David types `Continue`, pick up from its "Next" list without asking him to repeat anything.

## What this is
Cyren (formerly CyPhonic): a free Pandora-style radio app for David's Samsung Z Fold. One HTML file,
`www/index.html`, wrapped as a Capacitor 8 Android app (`com.cyphonic.app`). Every push to `main` that changes
the app is tested, built and published as a GitHub release; the app updates itself ("Check for updates").
The web version (for an iPhone) is https://cypressreader.com/Cyren/: the Cloudflare worker `worker/cyren-worker.js`
serves `www/` straight from `main` and relays the YouTube search.

## Rules (from David)
- **Free forever:** no paid keys, no Apple Developer account.
- **Wait to build until David says "Build".** Work on branch `claude/next`. On "Build": fast-forward `main` to
  `claude/next`, push, wait for the "Build Cyren APK" workflow, and give him the APK link.
  (Pushes that only change `*.md` never trigger a build.)
- **Test thoroughly before calling anything done:** `node tests/run.js` (about 10 min; `--only=<name part>` for one).
  Count failures; a flaky test is a bug to find, not to rerun.
- **Plain English** replies, **US spelling**, **times in Pacific** (`TZ=America/Los_Angeles date`).
- No pull requests unless asked.
- `const CP_REPO='';` stays empty in the repo (the build fills it in).
- The signing keystore never changes (alias `cyphonic`; David holds the file and the GitHub secrets).
- `APP_LABEL` must match in `www/index.html` and `.github/workflows/build-apk.yml`, and `whats-new.txt`
  gets a section for it at the TOP (newest first).
- Names kept on purpose: `com.cyphonic.app`, alias `cyphonic`, plugin `CyPhonic`, `cyphonic.apk`, localStorage `cyphonic.*`, Java class names.
- GitHub from the container: REST only (`gh api ...`); GraphQL and setting secrets are blocked.
- The build fails if the app asks for location, contacts, camera or "record audio". Keep it that way.

## Map
| What | Where |
|---|---|
| The app | `www/index.html` (big: `grep -n` a name, then read only those lines) |
| Android pieces | `native/` — `MainActivity`, `CyPhonicPlugin` (JS bridge), `PlayService` (notification/lock screen), `CyWebView`, `CyAlarm` (wake-up alarm), `CyWidget` (Home Screen widget), `layout/ xml/ drawable/`, `AndroidManifest.extra.xml` |
| Applies them to the Capacitor project | `scripts/prepare_android.py` |
| Tests (Playwright with stand-in services) | `tests/run.js`, `tests/mock.js` |
| Release notes | `whats-new.txt` |
| Web worker | `worker/cyren-worker.js` |

**Local Android build check** (before a Build that touches `native/`): copy `www native scripts/prepare_android.py icons`
into a scratch folder, `npx cap add android`, `APP_LABEL=x.y python3 scripts/prepare_android.py`, `npx cap sync android`,
then in `android/`: `ANDROID_HOME=/opt/android-sdk ./gradlew assembleRelease lintRelease --no-daemon -q --max-workers=1`.
