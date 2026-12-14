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
- New (14 Dec): the blend and loading-ahead on the phone; half-folded layout (device-posture / viewport segments, untested anywhere); the thumbs-up buzz.
- Samsung notification layout; the iPhone web version of the new features (no fades/volume/alarm there by design).

## Unreleased on `claude/next` (14 Dec)
- Seeking: dragging the progress bar jumps once on release (was a YouTube seek per finger move); the shown time holds the
  target until YouTube catches up. Test: "dragging the progress bar jumps once".
- Pinned tiles: wider on big screens (min 230px), current one marked with a thin mint ring, more room below.
- Offered David (no answer yet): a "New playlist" button; iPhone screen-off playback only possible with previews.

## Expert review backlog (David approved all 29 on 14 Dec; page: https://claude.ai/artifact/CZaxZNHe2praRFdVoWMCj4)
Tick each when done on `claude/next`. Order: playback core, then station brain, then screens, then extras.
- [x] p1 Load the next song on a second hidden YouTube player in the last 30 s (muted, paused)
- [x] a1 Real crossfade using that player; Settings: off/3/6/12 s; none within one album
- [x] a2 YouTube copy >6 s longer than Apple's length: end (or start the blend) at Apple's length
- [x] a5 Same album, next track: no fade, no blend
- [x] a3 Loudness from the preview when AcousticBrainz has none; "Same volume" on by default
- [x] a4 Quarter-second fade on pause and play
- [x] r3 Ask AcousticBrainz for the key too; nudge toward matching/neighboring keys
- [x] r4 Artist likes per station, smaller share carried to other stations
- [x] r5 Skip weight by when it happens (5 s strong, 3 min almost nothing); hearing through helps
- [x] r7 New station: seed, then the two closest known-artist fan songs, then widen
- [x] r1 Plan 6 ahead along an arc (ease in, build, peak, breather) around the seed's energy; dial moves the arc
- [x] r2 Station fingerprint (era, energy, tempo range, genre, top fan artists); score picks against it; thumbs widen it
- [x] r6 Familiar-to-Adventurous slider (Deep cuts stays a switch), "about N new artists an hour"
- [x] u1 Swipe cover for next/previous, tap cover for lyrics
- [x] u2 Half-folded Fold: cover/lyrics top, controls bottom
- [x] u3 Up next: hold to drag, swipe to remove, Undo
- [x] u4 "New playlist" button in Library, "Add to playlist" on song rows
- [x] u5 Thumbs up: burst + buzz + "More like this coming up"
- [x] u6 Start opens on "Made for you": daily mixes per taste, Fresh finds, then stations
- [ ] p2 Save each station's pool with it; refresh in the background
- [ ] p3 Lost connection: hold, "Waiting for a connection", resume by itself
- [ ] p4 Measure the next 3 songs ahead. CHANGE: on cellular too, except when the phone is in power saving
- [ ] p5 Test: tap a station -> music in under 2 s with the stand-in services
- [ ] w1 Playlists play in Cyren (in order / shuffle) + "Start a station from this". CHANGE: the "add to" button names the music app the reader chose, not always Apple Music
- [ ] w2 Save a backup / Restore (one file)
- [ ] w3 Android share menu: share a song from another app -> station
- [ ] w4 Shuffle my stations
- [ ] w5 ListenBrainz listens. CHANGE: on by default (it still needs the reader's free ListenBrainz token to send)
- [ ] w6 Search history by station and day, thumbs on each row

## Next
1. The expert review backlog above, in that order.
2. Whatever David reports from trying 3.4 on the Fold.
2. Not planned (said no): offline listening, Android Auto, accounts.

## Dead ends (don't retry)
- YouTube's player endpoint returns LOGIN_REQUIRED from a data center, so loudness comes from AcousticBrainz instead.
- Don't spoof a User-Agent toward YouTube.
- The headless test browser can't stream YouTube or play Apple's previews live; that's the test machine, not the app.
