# Cyren — read this first, every session

**Before anything else, read `HANDOFF.md`** (what's live, what's next, what needs a phone).
If David types `Continue`, pick up from its "Next" list without asking him to repeat anything.

## Handing off to a new chat
New chats usually open on CyPress (a different app, repo `cypress-android`), so the line David pastes must name this project and
repo; a bare "Checkout branch claude/next" was picked up as CyPress work (21 Dec 2026). When he says "hand off" / "wrap up": commit and
push `HANDOFF.md` to `claude/next`, then give him ONE code block to paste, starting with exactly this line, followed by the current
"Active state" and "Next 3 tasks" in the same block:

`Cyren, the music app (repo cypressreader/cyphonic, NOT CyPress): add that repo if it isn't attached, checkout its branch claude/next, read its CLAUDE.md and HANDOFF.md, and Continue.`

The chat it continues in is always titled exactly `Cyren` (David, 30 Dec 2026: 'make it so the chat is called Cyren when handing off so I don't get confused').
A new chat checks its own title on its first turn and sets it with `set_session_title` if it is anything else.

His third app is **Sketch Stack!**, a block game: repo `cypressreader/sketch-stack`, branch `main`. If he names that one or CyPress,
attach its repo and follow its own CLAUDE.md; do not start work here.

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
| Android pieces | `native/` — `MainActivity`, `CyPhonicPlugin` (JS bridge), `PlayService` (notification/lock screen), `CyWebView`, `CyAlarm` (wake-up alarm), `CyWidget` (Home Screen widget), `CyFloat` (floating bubble and player), `layout/ xml/ drawable/`, `AndroidManifest.extra.xml` |
| Applies them to the Capacitor project | `scripts/prepare_android.py` |
| Tests (Playwright with stand-in services) | `tests/run.js`, `tests/mock.js` |
| Test on a real Android emulator (GitHub) | `tests/device/run.js`; change `tests/device/RUN` on `claude/next` to start it |
| Release notes | `whats-new.txt` |
| Web worker | `worker/cyren-worker.js` |

**Local Android build check** (before a Build that touches `native/`): copy `www native scripts/prepare_android.py icons`
into a scratch folder, `npx cap add android`, `APP_LABEL=x.y python3 scripts/prepare_android.py`, `npx cap sync android`,
then in `android/`: `ANDROID_HOME=/opt/android-sdk ./gradlew assembleRelease lintRelease --no-daemon -q --max-workers=1`.

## Review pages: "my style" = the Listening Booth (David's favorite, named 20 Dec 2026; 21 Dec: "can we just call it my style")
When David asks for "my style", "in the style I like" or "Listening Booth": a dark plum page (`#0e0c10`, panels `#18151b`), Archivo
headings, Inter text, coral accent `#ff5d73`, a spinning record in the header, tabs across the top (Start here = the panel's picks,
then one tab per expert panel with its verdict), one card per idea (Today / Change / Who does this / Uses), buttons
Build / With changes / Skip plus a note, marks saved in the page's `decisions` collection (doc id = card id; `choice` y|c|n, `note`),
"Copy my picks" bar at the bottom. Template and builder: `review/booth-2026-12-20/template.html` + `build.py` (reads `out-*.json`);
`cap.js` photographs the app with the stand-in services.
