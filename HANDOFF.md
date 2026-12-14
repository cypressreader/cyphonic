# Handoff

## Active state (14 Dec 2026, 3:05 PM Pacific)
- **Live:** version 3.4, build 131 — https://github.com/cypressreader/cyphonic/releases/download/v131/cyphonic.apk
  `main` = `claude/next` (nothing unreleased). Full test suite: 509 passed, 0 failed.
- **3.4 added:** Library (pins up to 8, groups, sort/filter/search, rename, press-and-hold or ⋯ menu, "Playing from"
  switcher), send a station by link (`/Cyren/#st=...`), lyrics from LRCLIB, sleep timer, wake up to a station
  (Android alarm clock, ramps up over a minute), Home Screen widget, smooth song changes (on by default), same volume for
  every song (off by default, uses AcousticBrainz replay gain), "Your listening" month by month, US spellings.
- Fixed while building: a sheet closed before its opening frame could pop back open (Rename after Enter).

## Waiting on David's phone (implemented, not yet seen on a device)
- The widget: looks, buttons while playing, Play when Cyren is closed.
- The wake-up alarm: screen lights, plays over the lock screen, quiet start; set again after a phone restart.
- Samsung notification layout; the iPhone web version of the new features (no fades/volume/alarm there by design).

## Unreleased on `claude/next` (14 Dec)
- Seeking: dragging the progress bar jumps once on release (was a YouTube seek per finger move); the shown time holds the
  target until YouTube catches up. Test: "dragging the progress bar jumps once".
- Pinned tiles: wider on big screens (min 230px), current one marked with a thin mint ring, more room below.
- Offered David (no answer yet): a "New playlist" button; iPhone screen-off playback only possible with previews.

## Next
1. Whatever David reports from trying 3.4 on the Fold.
2. Not planned (said no): offline listening, Android Auto, accounts.

## Dead ends (don't retry)
- YouTube's player endpoint returns LOGIN_REQUIRED from a data center, so loudness comes from AcousticBrainz instead.
- Don't spoof a User-Agent toward YouTube.
- The headless test browser can't stream YouTube or play Apple's previews live; that's the test machine, not the app.
