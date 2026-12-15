# Handoff

## Active state (14 Dec 2026, 4:06 PM Pacific)
- **Live:** version 3.7, build 135 — https://github.com/cypressreader/cyphonic/releases/download/v135/cyphonic.apk
  (14 Dec, 5:40 PM Pacific). `main` = `claude/next`. Full test suite: 582 passed, 0 failed. Before it: 3.6 (134), 3.5 (133).
- **3.5 added:** all 29 expert-review items (list under "In 3.5" below). First 3.5 build (132) failed the energy dial
  test; fixed (`itGot`) and rebuilt as 133.
- **3.4 added:** Library (pins up to 8, groups, sort/filter/search, rename, press-and-hold or ⋯ menu, "Playing from"
  switcher), send a station by link (`/Cyren/#st=...`), lyrics from LRCLIB, sleep timer, wake up to a station
  (Android alarm clock, ramps up over a minute), Home Screen widget, smooth song changes (on by default), same volume for
  every song (off by default, uses AcousticBrainz replay gain), "Your listening" month by month, US spellings.
- Fixed while building: a sheet closed before its opening frame could pop back open (Rename after Enter).

## 3.8 on `claude/next`, NOT built yet (14 Dec, 7:06 PM Pacific) — discovery
David asked for discovery ideas 1-7, 9, 10 (mockups: https://claude.ai/artifact/CdQWH6V3LE93BeQMUBYaEr) "in a way all the
experts agree". Full suite 621 passed, 0 failed; new test "discovery: ..." (40 checks, steady over 4 runs). Waiting for "Build".
- Weekly discovery (`loadWeekly`, `DB.wk`, Monday key): up to 30 songs, artists never played (`isNewA`), from fans of
  liked songs and warm artists' top songs; an artist several favorites point to ranks first; one per artist; favorites take turns.
- ListenBrainz playlists (`loadLbPl`, `DB.lbpl`, needs `DB.lbu`): newest Weekly Exploration / Weekly Jams / Daily Jams /
  Top Discoveries; songs fetched on tap (`lbTracks`, cache `lbpl`).
- Rabbit hole (`rabbitStart/Step/Go`, `st.trail`, `HOP`=4): steps to one of the top 3 similar artists of the current stop;
  `#trail` on the player; tapping a stop goes back. Options → "Start a rabbit hole from this song".
- Hidden gems (`gemsStation`, sk `gems`, deep). Next door (`nextDoor`, `NEXT`, Apple genre chart `genreTop`; 2 of yours + 2 of theirs).
- Rising artists (`loadRising`, `DB.rise`, weekly, low-priority Apple lookups): first song within 2 years.
- Around the world (`WORLD`, `chartOf`): Apple's newer most-played chart (works in the Android app; it sends no CORS header,
  so the iPhone web version falls back to the older iTunes top-songs feed). Songs are looked up in that country's store (`tr.cc`).
- Blend (`#bl=` links, `blParse/blOffer/blMake`, `st.blend`): seeds alternate; `bSide` makes the two sides take turns in
  scoring; `sideOf` labels Up next. Share intake (`cyShare`) now also opens station and blend links.
- Discoveries: `tr.nu` on an artist's first play, `#nu` under the artist, `M.d` per month in stats, "Play my discoveries".
- Mixes play through `playMix` (Fresh finds too); `st.sub` is the player's line under the station name.
- Also fixed: the "Deep cut" why-line never showed for the Deep cuts switch (it checked `st.mode`, not `modeOf`).
- To see on the phone: all of the above, especially charts in the app (newer feed) and the trail on the cover screen.

## In 3.7 (built 14 Dec) — the cohesion pass
- Pinned tiles redone Pandora-style (David: "looks unprofessional"): square cover, name under it, subtitle
  (Station / Playlist · N songs / Now playing in mint), sound-bars badge on the playing one (still when paused, none
  with reduced motion), no ring. Phone: a sideways-swipe shelf of 136px tiles; 680px+: a grid of 150px+ tiles.
- Saved stations: the green "Playing" pill is now the same sound bars (with hidden text "Playing" for screen readers).
- Made for you, the switcher (`.stile`) and mood stations (`MOODC` colors + icons) are square tiles like the pins
  (`.shelf` = the pins' phone shelf). Empty Fresh finds / Liked songs / New from your artists / "Start from something
  you liked" are hidden; the cold mood line says what will fill them. `.empty` aligned (padding 0).
- Playlist sheet: summary + Play/Shuffle, then an `.opt` icon list (station, add to app, share, copy, save, reorder,
  remove), songs, rename. Settings checkboxes are `role=switch` toggles (group picker stays a checkbox).
- History and Liked-songs taps start a station from the song (`data-play`); an arrow button opens the music app; Add is
  a + icon.

## In 3.6 (built 14 Dec)
- Up next: the green label (From your thumbs up / Added variety / Cooled) sits under the artist, so names get the row.
- Player fits one screen: `fitArt` shrinks the cover (320 down to 140px) until the buttons clear the tab bar; on very
  short screens `.tight` hides the why-line and chips. A ResizeObserver on the player column re-fits. Test:
  "player fits one screen" (short phone, phone, Fold cover, Fold inner). David's report, 14 Dec, from 3.5 screenshots.
- Up next labels are plain text now (♥ thumbs up / ✦ variety in mint, ❄ Cooled in blue), not pills: David found they read as buttons.

## Waiting on David's phone (implemented, not yet seen on a device)
- The widget: looks, buttons while playing, Play when Cyren is closed.
- The wake-up alarm: screen lights, plays over the lock screen, quiet start; set again after a phone restart.
- New (14 Dec): the blend and loading-ahead on the phone; half-folded layout (device-posture / viewport segments, untested anywhere); the thumbs-up buzz.
- Samsung notification layout; the iPhone web version of the new features (no fades/volume/alarm there by design).

## In 3.5 (built 14 Dec, build 133) — all 29 expert-review items
- First: seeking jumps once on release; pinned tiles wider on the Fold with a mint ring on the playing one.
- Playback: next song loaded ahead in a second hidden player; "Blend songs" (Off/3/6/12 s, default 6; album tracks play
  straight through); long YouTube uploads end where Apple's length says; soft pause/play; "Same volume" now ON by default
  and measures loudness itself when AcousticBrainz has none.
- Station brain: DJ arc over each hour, seed fingerprint (years, energy, core artists), Camelot key matching,
  per-station thumbs (`st.aw`), skips weighed by when they come, a Familiar↔Discovery slider plus "Deep cuts".
- Screens: swipe the cover, Up next reorder/swipe away, New playlist, Made for you (daily mixes), half-fold layout, buzz.
- Speed: a station's song pool survives a restart; offline holds the song instead of skipping; measuring 3 songs ahead
  (also on cellular, not in power saving).
- Power user: playlists play inside Cyren (Play / Shuffle / Start a station from it); Shuffle my stations; history search
  by words and station, grouped by day; Android share menu → station; ListenBrainz listens (on by default once a token
  is entered in Settings; 4 min or half a full song; queued offline). Backup/restore already existed.
- Fixed on the way: a skip before a song started counted as nothing (my station-brain rewrite); back to a plain skip.
- Fixed on the way: the energy dial off center let a song in before it was measured; once measured far off (4+), Cyren
  swaps it once (`dialVet`), including when the estimate comes from the genre the moment Apple's details arrive (`itGot`).
  Found as a 1-in-5 test failure; it also failed the first 3.5 build. Guard proven to fail without the fix.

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
- [x] p2 Save each station's pool with it; refresh in the background
- [x] p3 Lost connection: hold, "Waiting for a connection", resume by itself
- [x] p4 Measure the next 3 songs ahead. CHANGE: on cellular too, except when the phone is in power saving
- [x] p5 Test: tap a station -> music in under 2 s with the stand-in services
- [x] w1 Playlists play in Cyren (in order / shuffle) + "Start a station from this". CHANGE: the "add to" button names the music app the reader chose, not always Apple Music
- [x] w2 Save a backup / Restore (one file) (already existed: Settings, "Save a backup file")
- [x] w3 Android share menu: share a song from another app -> station
- [x] w4 Shuffle my stations
- [x] w5 ListenBrainz listens. CHANGE: on by default (it still needs the reader's free ListenBrainz token to send)
- [x] w6 Search history by station and day, thumbs on each row

## Next
1. Build 3.8 when David says "Build". Then whatever he reports from the phone (see the waiting-on-phone list).
2. Not planned (said no): offline listening, Android Auto, accounts, an iPhone screen-off mode (it could only play 30-second previews; David, 14 Dec: "no point").

## Dead ends (don't retry)
- YouTube's player endpoint returns LOGIN_REQUIRED from a data center, so loudness comes from AcousticBrainz instead.
- Don't spoof a User-Agent toward YouTube.
- The headless test browser can't stream YouTube or play Apple's previews live; that's the test machine, not the app.
