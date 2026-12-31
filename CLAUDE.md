# Cyren — read this first, every session

**Before anything else, read `HANDOFF.md`** (what's live, what's next, what needs a phone).
If David types `Continue`, pick up from its "Next" list without asking him to repeat anything.

## Handing off to a new chat
When he says "hand off" / "wrap up" / "new chat": commit and push `HANDOFF.md` to `claude/next`, then **open the next chat yourself**
(David, 30 Dec 2026: 'whenever I say hand off no matter the chat it makes a new appropriate chat name'):
  - **Name:** `Cyren <M/D/YY>`, today's Pacific date (`TZ=America/Los_Angeles date +%-m/%-d/%y`), e.g. `Cyren 12/31/26`. Look at
    `list_sessions` first: a second one on the same date is `Cyren 2 12/31/26`, then `Cyren 3 ...`. (All three apps do this: Cypress, Cyren, SS.)
  - **How:** `create_session` with that `title`, `source_url` this repo, `source_revision` and `outcome_branch` `claude/next`, and a `prompt` that
    starts with the line below, then the current "Active state" in brief and the "Next 3 tasks". Say in it whether to start working or wait for
    David. Not while this chat has unpushed work or a check running; once it exists, stop editing here: two chats on one branch collide.
  - **Tell David** the new chat's name. If it could not be opened, give him the line in a code fence to paste instead.

`Cyren, the music app (repo cypressreader/cyphonic, NOT CyPress): add that repo if it isn't attached, checkout its branch claude/next, read its CLAUDE.md and HANDOFF.md, and Continue.`

The line names the project and the repo because a bare "Checkout branch claude/next" was once picked up as CyPress work (21 Dec 2026).
A Cyren chat's title always starts with `Cyren`: on its first turn a new chat checks its own title and, only if it doesn't, sets it with
`set_session_title` to the name above. (The date replaces the bare `Cyren` title he asked for earlier.)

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
