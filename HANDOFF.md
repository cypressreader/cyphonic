# Handoff

## Active state
- **HEAD-TO-TOE EXPERT REVIEW (20 Dec ~1:35 PM PT), waiting for David's marks.** Page (Listening Booth style, see CLAUDE.md): https://claude.ai/artifact/BwugukRSvMMJy2xBz2f95r , slug `58a60537-1254-4501-bbff-226b28c83ed9`; his answers: `db_list` collection `decisions` (doc id = card id; `choice` y build | c with changes | n skip; `note`). 85 proposals, 35 panel picks: L1-20 look (vs Spotify / Apple Music / YouTube Music), P1-17 song picking, F1-15 flow and hand-offs, S1-15 sound and right recording, C1-18 curation. Card ids = prefix + position in `review/booth-2026-12-20/out-{visual,engine,flow,audio,curation}.json`, whose `evidence` fields hold function names and lines for the builder. **DAVID'S PICKS (20 Dec ~1:45 PM PT): BUILD all 35 panel picks, no changes, no skips: L1-7, L9, P1-7, F1-6, S1-6, S11, C1-7.** Build order: Sound, Song picking, Flow, Curation, Look; progress lines go right under this entry. Biggest code findings: artist-seeded stations get no year/energy fingerprint (`fpOf`/`seedSound` only look up song seeds); `norm` strips "(Karaoke Version)", "(Live ...)", "(Sped Up Version)" etc. BEFORE the `YT_BAD` check, so 14 of 16 bad test titles pass; every full song starts at 0:00 and blends a fixed 6 s before the file's end (SponsorBlock `music_offtopic` verified live as a fix); the energy wave follows the queue-fill counter `st.ai`, not songs heard; moods only set energy. The panels read code; none listened to a station. When David says "review done": read his marks, build accepted ones in priority order, one at a time, tests each, then wait for "Build".
  - SOUND batch DONE (20 Dec, ~2:00 PM PT; full suite 1189 passed, 0 failed; pushed, NOT built, worker NOT deployed): S1 wrong versions named in brackets refused, S2 strict length by kind of upload, S4 clean / re-recorded copies told apart, S3 shared list of wrong and proven uploads (worker route `api/ytv`, app `ytShared`/`ytTell`; only a song key and a YouTube video id are sent; needs the worker deployed after the next Build to do anything), S5 a second search with the album and 'audio' when only a music video turned up, S6 a mid-song pause to buffer is waited out about 45 s with one nudge, S11 'Wrong version' in the song menu. Tests: '20 Dec review, sound...' and the `sv` block in 'full songs from YouTube'. No privacy page exists in Cyren, so S3's one-line note lives here until one does.
  - SONG PICKING batch DONE (20 Dec, ~2:15 PM PT; full suite 1215 passed, 0 failed on the P code; pushed, NOT built): P1 `vote()` tally per song (`c.v`, `c.nv`, replaces both 'Deezer agrees' x1.3), P2 MusicBrainz style tags (`loadTags`, `tagProf`, `tagFit`; shown in Tune), P3 artist stations get a home decade and energy (`fpOf` artist branch, `seedSound`), P4 = C3 best-known songs and deep cuts from Deezer's top 50 (`dzTop`, `rankOwn`, `c.dc`, `dcOf`; ListenBrainz's top-recordings list now needs a token, so Deezer is the source), P5 = C1 station brief (worker route `api/brief`, Haiku, kept in KV `br:`; app `briefOf`/`briefUse`, `st.br`; `briefFacts` is still an empty stub, C1 fills it), P6 rest that grows with plays (`plays30`, `ctx.pn`), P7 versions named in the title held back (`VERT`, `verTail`). Test: '20 Dec review, song picking...'. Worker needs deploying after the next Build for P4 deep cuts on Android?? no: `dz/artist/N/top` was already allowed; the brief and `dz/track/N` (F5) do need the deploy.
  - FLOW batch DONE (20 Dec, ~2:30 PM PT; full suite 1225 passed, the 2 older tests that failed were updated to the new wave and volume range): F1 `sbOf` SponsorBlock start/end (asked by hash prefix), F2 `blendFor` Auto blend (new default, 'Blend, Cyren chooses' in Settings), F3 song-to-song style thread (`ctx.psy`, `st.thr`, every 4th pick turns), F4 `SIT`/`ARC15`/`arcPos` wave by songs heard this sitting, F5 `levelOf` wider range + `dzGain` (worker now passes `dz/track/N`), F6 `calAdd`/`calFit` meter correction. Test: '20 Dec review, flow...'.
  - CURATION batch DONE (20 Dec, 2:35 PM PT; full suite on it 1236 passed, 3 failed = the nightly-listen queue test, updated: a heard song is now listed again for styles AND singing, `need:"sv"`): C1 `briefFacts` (Wikidata facts on file + Wikipedia summary), C2 `periodsOf`/`periodNow` (`st.pn`, runs of 5), C3 = P4, C4 `MOODR` recipes + `moodSongs` + nightly listen `vo`/`eg` (measure.py `voice_of`, two optional model files in sound-nightly.yml, worker queue `need` gains `v`; UNVERIFIED until a nightly run), C5 `PLAN`/`planWant` + `loadKin` roots and heirs (`c.rl`), C6 `whyText` real links, C7 `tagEra` + `tagStation(tag, era)` lineup (3 most played + 2 lesser known). Test: '20 Dec review, curation...'. `plainSt(st)` = a station started from one artist/song (sk `s|`, `a|`, `l|`). STILL OPEN from C1: the brief's sentence 'under the station name' is shown in Tune only so far; decide its place in the Look batch.
  - **COUNTRY PICTURES on claude/next, NOT BUILT (20 Dec, 5:02 PM PT; full suite 1255/0): waiting for David's 'Build' (then 9.5.1, whats-new at TOP; worker unchanged).** David's Nano Banana pictures (15 now: Canada redone as a fiddle, Ireland ADDED with a harp, new WORLD row 'ie' after 'gb') (a sign of each country's music in its flag's colors) are `www/covers/w-<cc>.webp` (480px, q82, 277 KB) and fill the 'Top songs around the world' tiles on Explore (`img.wp`; tile now square; flag + name bottom-left on a dark fade). `worldArt()` (four live covers on the tile) is gone; the station itself still shows its own covers. Prompt used is in the chat of 20 Dec; style = one symbol in fine glowing parallel lines on near-black.
  - **TRYOUT, 5:38 PM PT 20 Dec: the tiles now show COUNTRY SYMBOLS instead of instruments** (David asked whether things like the maple leaf make more sense): jm hummingbird, ar mate, ca maple leaf, tw Taipei 101, za protea, es fan, ie shamrock, in Taj Mahal, jp Fuji, ng eagle, kr palace gate, fr Eiffel Tower, br toucan, gb Big Ben, mx pyramid (245 KB). The instrument set is kept, not shipped, in `review/world-instruments/` (same file names) so any country can be swapped back. Waiting for David to choose (all symbols, all instruments, or a mix) before 'Build'.
  - **9.5 LIVE (build 200, 4:10 PM PT 20 Dec, https://github.com/cypressreader/cyphonic/releases/download/v200/cyphonic.apk) = all 35 review picks; worker deployed 4:11 PM PT (bindings kept: ANTHROPIC_API_KEY, GEMINI_API_KEY, KV CY; new routes `api/ytv`, `api/brief`, `dz/track/N`, `dz/artist/N/top`, queue `need` v; not checked live from here, this session can only reach /api/insights on that host).** Full runs before main: dark 1255/0, light 1255/0. Waiting for David's listen and look. main = f25770f; this note is on claude/next only.
  - LOOK batch DONE (20 Dec, ~3:05 PM PT; own test 12/12; pushed, NOT built): L1 the player is dark and colored in light mode too (dark tokens re-declared on `#v-playing` + `.backdrop`; `barTint()` keeps the top bar dark over the player), L2 phone Up next and Search rows have ONE quiet button, no thumbs, no 'Song' label (like / Not for me are in the hold menu and that button's menu; Search menu gained `srlike` / `srno`; a liked song shows a heart; names wrap, never cut; `#upHint` shows on the phone too; rows carry `data-ty` for tests), L3 floating mini bar, L4 Fold: no 'Playing' row, no second Lyrics button, Station + Tune centered, L5 player rises from the bar and the cover grows (`route()` -> `routeTo()` inside `document.startViewTransition`, classes `pvt up|dn` on <html>, `pvN` counts; skipped for reduce-motion and under `TEST.fast` unless `TEST.vt`), L6 pressed cards shrink a touch, L7 second cover color only when real, L9 Tune opens on gray bars and fills itself in (`.skl`, polls `tunePicks` every .7 s). C1's sentence now also sits on top of the station sheet (`stationSheet()` wraps `stationSheet0()`, `#stSay`). Tests changed because the design changed: 22 places that found a song row by its 'Song' label now use `[data-ty=song]`; 5.8 and 7.1 like through the menus; the Fold tests expect no Playing row and no Lyrics button. ONLY A PHONE CAN SHOW: how the slide-up feels and whether WebView draws it (needs Chrome 111+), the top bar color in light mode, SponsorBlock / Deezer answers live, the nightly listen's new singing measure (first run after Build).
- **9.4.2 LIVE (build 199, 11:30 AM PT 20 Dec, https://github.com/cypressreader/cyphonic/releases/download/v199/cyphonic.apk); worker deployed 11:20 AM PT (bindings kept; now serves `.webp`). Full runs 1171/0 dark AND light.** Contains: (1) per-station skips: David: "just because I don't want a rock song on a romance station doesn't mean I don't like that song everywhere unless I specify that". Skips now live per station in `st.skp` (NOT `st.sk`, which is the station kind) via `skM(st)`/`skd(st,k)`; mixes drawn from everything (`isAuto`) keep `DB.skipped` and the global artist weight. A station "Not for me" (player, Up next menu, review answers) only does `stTaste` (-.5/-.3), no `ar.w`; "Never play it" still global. Likes clear skips everywhere (`unskip`). `skMove` (once, `DB.skv2`): old DB.skipped entries go to the station of their latest history entry; artists with w<0 and no global dislike/ban go to 0. Up next "Playing less" pill: artist w<0 or this station's aw<0, never on a liked song. `WRONGREC` knows 'cover'. Tests: new '9.4.2: a skip or Not for me counts on its own station only...'; updated 'thumbs, skips, tired', 'Previous', '9.4.1'; fixed a test race in the no-preview check (title shows before the preview is found missing).
  - (2) Mix and mood covers: David's Nano Banana pictures (he picked option H, a sign for each kind) in `www/covers/*.webp` (24, 480px, q82, 332 KB). `MIXC`/`mixKey`/`mixImg` (before `symCov`) map wk->weekly, gems, forgot, fresh, mix:all->daily, mix:<genre> (incl. gospel), mood:<id>. `renderMfy` tiles and `symCov` use them; Explore's Moods shelf uses `.cov.mimg` (picture + dark fade, text at the bottom, min-height 144). Options page https://claude.ai/artifact/S1pUbx9b1K3rG7Bqo6T3s8. Next: David's look on the phone (Moods on Explore, open and folded; small covers in Library).
- **9.4.1 LIVE (build 198, 9:53 AM PT 20 Dec, https://github.com/cypressreader/cyphonic/releases/download/v198/cyphonic.apk); worker deployed 9:53 AM PT (bindings kept: ANTHROPIC_API_KEY, GEMINI_API_KEY, KV CY; live script has wrong_recording).** Next asked (waiting for David's yes): 9.4.2 = add 'cover' to WRONGREC; Up next's 'Playing less' pill (renderUpNext: any artist with DB.artists w<0, from skips on ANY station, fades after 60 days in skipFade) only when turned down on THIS station, never on a liked song (David's photo: new Silversun station showed it on Modest Mouse and Gin Blossoms songs with hearts).4.1 ON claude/next, NOT BUILT (20 Dec, 8 AM PT); waiting for David's "Build". Full runs 1167/0 dark AND light (8:25 AM PT).** Two fixes from David's 20 Dec reports: (1) Fold Library: the left column moved when the right scrolled or the section changed. Now `.lhead` (Library, Play) is moved INTO `#libNav` by `libNavR` (put back on the phone), `#libNav` spans grid rows 1-30 with `height:0` (so it never stretches the right column's rows) and `position:sticky; top:var(--lt)`, where `--lt` = the view's own top on the page, so it never moves. Test '9.4: Library...' checks the left side's top in 4 sections at scroll 0 and 600 (fails on 9.4: 94 vs -506). (2) Skip/Not for me with a reason saying it was the wrong recording (David: Substitution by Silversun Pickups played an upload with an interview over it, the reply said nothing): `au.yid` = the YouTube upload playing; `skipNow`/`aiWhy` keep it on the song (`tr.yid`), skip keeps its cost (`tr.skw`), Not for me its artist change (`tr.dwd`, `tr.dis`). `aiSend`: if Claude returns action `wrong_recording` OR the words match `WRONGREC` -> `wrongRec`: the upload goes in `DB.ytNo[k]` (synced; `ytFind` filters it, so the next best upload plays) and the skip / Not for me is taken back; the reply gets a sentence about it if Claude's didn't mention it. Claude is told `played_from` YouTube. `YT_BAD` also skips interview/commentary/podcast/documentary/reacts/explains/breakdown/episode uploads. **Worker changed (new action `wrong_recording` + prompt line): deploy AFTER the build** (the app's word match works without it). Test '9.4.1: a skip for the wrong recording...'.
- **9.4 LIVE (build 197, 12:58 AM PT 20 Dec, https://github.com/cypressreader/cyphonic/releases/download/v197/cyphonic.apk; worker unchanged; full runs dark and light 1159/0 before main). Waiting for David's look on the Fold.** Preview was the 'Preview' tab of the page below. Preview = photos of the real app on the 'Preview' tab of https://claude.ai/artifact/75WTWTh91k5j4i9QJWhc7X. David picked: player right side E 'a line through time' with press and hold (no buttons), then 'not a fan of the dots and the lines' -> no dots/line, labels 'Just played' / 'Coming up' (CSS ::before on `.tp:first-child` / `.tn+li`); Library A 'sections on the left'.
  - Player (sideWide only; phone unchanged): renderUpNext adds `li.tp` (last 2 of `pastOf`, `data-pk`, tap = `pastPlay` -> `pastGo`, shared with #prev) and `li.tn` (playing, aria-current) before the queue rows; `.side` box gone (soft right-hand shade); `.uqt`/`.unq` hidden on wide; hold-and-let-go (drag mode, |dy|<8) opens `upMenu` 60 ms later (the click from letting go otherwise lands on the backdrop and closes it: was a real bug, test caught it 4/5); contextmenu opens it too; menu gained Like / Not for me (`uplike`/`updis`); `#upHint` until `DB.uph`. Long names wrap (4.2 rule: no ellipsis). Resize re-renders Up next when sideWide flips (`upW`).
  - Library (libWide only): `#libNav` (`libNavR`, `LSECS`, `libSec`/`DB.lsec`, `libSecF` maps section -> libF), `#libSecH` heading, `data-sec` on #v-stations drives CSS; Your listening opens from the nav; History shows 30; Stations not capped. 9.3 detail panel (renderLibDet, libSel, #libDet + its CSS) removed.
  - 12:30 AM PT: David asked 'how do I like an upcoming song?' (the photo showed 'Remove like' on an already-liked song) -> menu rows got icons (`.srow.mi`, `ic()`), liked = 'Liked' filled green + 'Tap to remove the like'. 'Library side needs to look more modern' -> `.lnav` icon tiles (`.lni`, icons in LSECS[2]), soft accent fill when picked, count pills, Your listening card (0a39922). Light full run on the earlier code: 1159/0. Fresh dark+light runs started 12:28 AM PT.
  - Tests: two new '9.4:' tests; 4.2-era 'label sits under the artist' now picks queue rows. Dark full run 1158 pass + the fixed one; light run started 12:15 AM PT (check before Build). Version not bumped yet: at Build make APP_LABEL 9.4 in both files + whats-new.
- **9.3.1 LIVE (build 196, 9:29 PM PT 19 Dec, https://github.com/cypressreader/cyphonic/releases/download/v196/cyphonic.apk; worker unchanged). Waiting for David's look on the Fold.** First try (run 50583352194) failed two test races, fixed in tests only (9e37053): the Japan chart check ran before Apple was asked about the song (`playTrack` sets `st.now` before `ensureIT`, Apple's questions wait in line in `itq`; proven by holding the line 1.5 s) - now waits for `s.now.it`; Tell Cyren 6.5 now waits for Send to light before Enter and gives the reply 15 s (cause not reproduced; its failure message now names Send state, focus and box count). Full run 1143/0.
- (was) **9.3.1 built from:** From David's Fold recording of 9.3 (Library): the right side (`renderLibDet`) duplicated the small player ('Playing and up next') - now the station itself: bigger cover (200 px) beside the name, Play/Tune on one line (`.dbtn`), settings line (`.dset`), 'You liked here' (DB.liked with sid) and 'Played lately' (DB.hist with sid), never the playing song; left column title row: 'Play My Cyren' shows as 'Play' in the two-pane Library (`.lpw` hidden), columns 1fr/1fr. Test fix: 'Android is only told when something changed' counted the planned update a notification drag sends 0.3 s later (reproduced with a drag 0.15 s before the count; the test now waits 0.5 s). Full dark run before that fix: 1142/1 (that one). APP_LABEL 9.3.1 in both files, whats-new written.
- **9.3 LIVE (build 194, 4:28 PM PT 19 Dec, https://github.com/cypressreader/cyphonic/releases/download/v194/cyphonic.apk); worker deployed 4:28 PM PT right after (bindings kept: ANTHROPIC_API_KEY, GEMINI_API_KEY, KV CY; live script has the 'portrait' note schema); web marker at 2fe268f. Waiting for David's look on the Fold and phone.** First build try (run 50557545345) failed one check, the Japan chart test: a TEST bug, not the app (the app remembers found songs 60 days; if an earlier station in that test played the stand-in chart's #1, no lookup happened). Reproduced by finding those songs first; the test now clears them. Deploy recipe (scratchpad is wiped on restart): account id from GET /accounts; PUT accounts/<id>/workers/scripts/cyren multipart, metadata {main_module:'cyren-worker.js',compatibility_date:'2024-11-01',keep_bindings:['secret_text','plain_text','kv_namespace']}, file part type application/javascript+module. David's picks: Mist, Fold Library list + detail, country covers + small flag; mid-work he asked the LIGHT player for ~15% more effect (done: light wash .8, blobs .85/.75, thinner light veil). Plan page https://claude.ai/artifact/9kEWNYELwYeTthHA9ed2D4. Everything is in one `/* ===== 9.3 */` CSS layer at the end of the first `<style>`.
  - Player background: `.backdrop` holds `.blur` (now a 25% box, blur 28px, scale 4.6 = the cheap wash) + `i.b1`/`i.b2` (radial blobs in `--c1`/`--c2`, keyframes cyD1 37s / cyD2 53s) + `i.bloom` (cyBloom, `--bl` = 32 beats at the song's bpm clamped 20-40 s, else 26 s; set in `renderPlaying`, replaces `--br`/cyBreath). `--c1/--c2` are `@property` colors set by `tintSet()` (all of `artTint`'s TINT.c assignments go through it), so they cross-fade 1.4 s; the wash fades in via `.xf`. New veils: dark `rgb(0 0 0/.06)->vl/.6`, artlt stronger, light tinted by `--cv`, light+artdk lifts the top for 'Playing from'. Half-open (`.seg`): backdrop fixed full screen + flat veil.
  - Up next card (`#npPeek`) REMOVED (markup, renderUpNext, npPlace, npLow, click). Kept the phone settings line `#stSum` (David's 5.9 ask), though the plan said move it to Tune: my call, one line to undo.
  - Buttons: `.btn` pill 48 px soft, `.solid` filled, `.quiet` text; `.so` 'Your station so far' box. Tune: `tseg()` shows 1-5 in one track with `.tends` (ends + current name); radios keep aria-label = the name. Era `.chips.era` one sideways row.
  - Mist tokens on `:root[data-look=light]` (bg #f4f6f5, ink #0e1a13, soft #556259, line #dbe2de, acc #1e8a4c, `--tint` #dff3e6); light cards hairline instead of shadow. Tests updated to Mist colors.
  - Artists in Tune: `.avrow` rows of `.chip.seed.av` (picture = a candidate song's cover by that artist via `pic()`), 'Started from' songs, `#variety` ideas with +; `avAll` + `data-o=avall` See all.
  - Library: `stCov()` 2x2 collage (pads with seed tiles), `.ltiles` banner + 2 columns + one-line stats (the old inline gridRow/gridColumn are gone; `.odd` makes a lone last card full width). Fold: `#libDet` aside, `renderLibDet()`, `libWide()`, `libSel`; first tap on a row selects (wide only), tapping the selected row opens it; Tune button only for the playing station (stationSheet uses curSt).
  - Home: Describe a station pill (`.bin`, `#bGo` round arrow, `[data-bex]` idea chips fill the box), drifting glow. `#mfyTiles` one sideways row of art-filled cards (test 'Made for you' rewritten to: covers fill the card, white name near its foot). Explore: mood tiles gradient + faint icon; countries `worldArt()` 2x2 of `chart2` covers + flag, `worldLoad()` fetches charts one by one (400 ms apart) after Explore draws; 'top 50, updated daily' once (`.wsub`).
  - Release notes written (whats-new 9.3); APP_LABEL is 9.3 in both files. Mist green darkened to #187a42 (the contrast test needs 4.5:1). Full runs: light 1142/1 (the Japan chart check, once; cause: worldLoad burst in test mode; fixed by a 1.5 s start + 400 ms spacing; that test then passed 3 of 3 at SLOW=3), dark after all fixes 0 failures. Native code untouched, so no local Android build needed.
- **9.2 LIVE (build 192, 2:39 PM PT 19 Dec, https://github.com/cypressreader/cyphonic/releases/download/v192/cyphonic.apk; full runs dark 1141/0, light 1142/0). Waiting for David's look on the Fold.** (He said "Two panes like YouTube Music, then build it".) From his 9.1 recordings (cover tiny, wrong title font, slide-in panel would not close on an outside tap, Home zoomed in, lyrics small, Settings/Tune only recolored) and the comparison page https://claude.ai/artifact/4ky4V4KZZyTV4YE8jzRcyV, he picked **Option B: two panes**.
  - Fold player (>=680 wide, not `.seg`): `.np` grid 56/44; left = cover + song + buttons, `fitArt0` wide branch sizes the cover to the left pane less what is below (sets `--xg` 0, measures twice, then spreads leftover via the OLD 4.4 rule `padding-top:var(--xg)` on .info/.controls/.npbar - never add a second --xg rule, that doubled it); right = `.side` always open with tabs Up next / Lyrics / This song (`#tabLy` shown only on wide; `#lyBtn` on wide calls `tabGo('Ly'|'Up')`, big 26px lyrics in `#pLy`). 9.1's slide panel (`sideSet`, `.upon`, `#sdX`) is gone.
  - Player is full screen everywhere: `body:has(.app.playing) nav{display:none}`; `#npClose` down arrow at top left (also in `.seg`).
  - Title: Inter bold, `fitTitle()` shrinks `--tf` from 30 (wide) / 26 (phone) to 18 until two lines; artist 17px.
  - Settings (`aboutSheet`) and Tune (`stationSheet`) are full pages: `PAGEK` kinds get `.sheet.page`. Settings rows grouped (`.sgh` headings) with `.sic` icons and a `<small>` line. Tune: `tseg()` radiogroups (`#adv` ADVS 20/35/50/75/100, `#energy` 1-5, `#near` 1-5) handled by `dialSet`; sliders gone.
  - Fold Home: `#v-start.on` max 1040; `.shelf`/`.jgrid` scroll sideways at 150px tiles; My Cyren card 168px.
  - Tests: 5.1 rewritten (side open beside the cover, no nav, Lyrics tab via the button), 4.4 adds 884x820 (David's Fold with Samsung's app bar) and a long title, Tune tests click the choices, 6.5 records every toast. Dark 1141/0, light 1142/0 (one earlier light run had a 6.5 miss that would not repeat in 11 tries; the check now logs every toast, so a repeat names the cause).
- **9.1 LIVE (build 191, 1:16 PM PT 19 Dec; full runs dark 1129/0 and light 1129/0 before it): David's review of 9.0. Waiting for his eyes on the Fold.** He liked Home's look (esp. My Cyren / Your Frequency) and Explore. He disliked: rail vs bottom bar switching, busy Fold Home (two sides scrolling), busy cramped Fold player with a small cover, the icon row atop the right side, an Up next button beside a permanent Up next list, sheets that look like another app, Library's mixed icon styles, no visible 'follow effect'. He picked (asked): **big centered cover, Up next slides in**; the busy page was **Home on the Fold**.
  - Fold player: one centered column (max 640); `#side` is a fixed panel sliding from the right (`.upon` on #v-playing; `sideSet`, `sideWide`, `#sdX` close, Escape, aria-expanded on #npUp); `npPlace` keeps the icon row under the buttons everywhere; `fitArt0` wide sizes the cover down to `navTop()`; `#stSum` hidden on wide. Cover 439px at 884x904 (7.8.2 had 427), 539 at 884x1004.
  - Rail removed (bottom tab bar everywhere). Home: the phone's single column on every screen (`@media all` on #v-start, `fitHome` no longer gives each side its own scroll), centered max 640. Library: one column, icons soft gray, no dashed card.
  - Sheets: `--bg` sheet, panel cards radius 20, Fraunces title, pill buttons. Breathing: opacity .3-1 + scale, saturate 1.9; reduced motion stops it.
  - Tests changed to the new decisions: 5.1 (panel opens/closes), 4.4 (cover >=430/470, icon row centered under buttons), 5.9 (settings line hidden on wide).
- **9.0 LIVE (build 190, 11:35 AM PT 19 Dec) = the visual redesign; worker deployed 11:37 AM PT (bindings kept: ANTHROPIC_API_KEY, GEMINI_API_KEY, KV CY).** First try (run 50528842661) failed one check: the WEB sign-in page (worker) focused the username box 50 ms after opening, every time - same race as 7.9.1, password typed into the username box. Fixed: focus only if nothing is focused yet. Full run 1117/0 in dark AND light; local Android build + lint OK. Mockup page https://claude.ai/artifact/RtLhxbm57T35khYPgCGHy6 (the empty canvas was deleted). David's picks: Fraunces for headings (`--display`, `www/fonts/fraunces-*.woff2`), Inter stays; forest/paper tokens (9.0 CSS layer, before the first `</style>`); play bar dot WITHOUT its glow ('circle glow' = the halo around the dot, cut off at the bar ends; waves kept); nothing cramped, no headline over one line on a 344px phone ('What should we play?', placeholder 'Song or artist').
  - Player: labeled icon row (Lyrics/Station/Tune/Up next), Up next card `#npPeek` (phone only; `renderUpNext` fills it, `npPlace`/`npLow` place it), cover glow breathes every 8 beats (`--br` from bpm in `renderPlaying`).
  - Home: greeting `#greet` (`fitHome`), 'Your Frequency' eyebrow, 'Your Rotation', 'New Frequencies', new 'Unexpected Finds' `#finds` (rabbit hole / next door, built in `renderExplore`).
  - Wide screens (>=680): the tabs become a 76px rail on Home/Explore/Library (`.app:not(.playing)~nav`); the PLAYER keeps the bottom tab bar so the 7.8.2 sizes hold (tests: cover >=420/395, Up next >=360). `navTop()` ignores a side rail.
  - Half-open Fold: `MainActivity` listens to androidx.window (`window-java:1.3.0`, added by prepare_android.py) and calls `window.cyFold({top,bottom})`; `launchCmd` returns `fold` too; `.seg` + `--hy/--hb` CSS puts cover+title on the top half, buttons below. Checked only in Playwright (`window.cyFold({top:540,bottom:552})` at 884x1104) - NEEDS DAVID'S FOLD.
  - Kept on purpose (tests = David's earlier rules): no text cut off with '...' (Up next titles wrap), mood buttons keep 8px corners + green fill.
  - The container has no Android SDK by default: this session installed /opt/android-sdk (cmdline-tools, platform 36, build-tools 36); Maven Central rate-limits (429), retry the gradle step.
- **8.0.2 LIVE (build 188, 19 Dec; full run 1117/0 before it): the ribbons are OUT, the old waves are back.** David, 19 Dec: first 'when bar is minimized we can remove the animated play bar', then 'the ribbons don't work for the main player either... the waves we used to have before were better. Are we able to bring it back?'. `eqPaint` is byte-for-byte the function from 262ece6 (three hills, white shine), ease rate 5, `.eq` margin and `#miniBar` as before; the bar test's wording restored. My assumption: waves on the small player too, as before 8.0 (his 'remove it when minimized' was said about the ribbons); a plain small-player line is a two-line change if he wants it. **Dead end, do not retry: thin-line 'ribbon' play bars (styles 3/6/7/8/9 on the artifact) - liked on the artifact, not on the phone.**
- **Nightly listen, 19 Dec (scheduled run 50507893716, started 7:57 AM PT, 86 min, success): the styles backfill is done in one night.** 681 songs heard; KV now 711 kept, 709 with feel, 709 with the sound fingerprint (was 407 / 336 / 30). Gemini asked 373 times: 347 gemini-3.1-flash-lite, 25 gemini-3-flash-preview, 1 gemini-3.8-flash. No 1102, no Gemini 429; one Apple 429 (one clip). Tags read sensibly, but 'dreamy' is on 359 of 711 (then upbeat 185, nostalgic 166, chill 154, melancholy 139): partly David's taste, possibly flash-lite leaning on it - if a station's feel learning looks blunt, check that word first. GitHub starts this schedule 4-5 h late (3:23 AM asked, ~8 AM real).
- **8.0.1 LIVE (build 187, 12:36 AM 19 Dec PT; full run 1117/0 before it). Waiting for David's eyes on the bar.** David's screen recording of 8.0 showed the play bar's lines flatter than the artifact he liked (peaks ~12 px vs ~20: I had shrunk them for the 44 px canvas). Now the artifact's numbers (`A` 11.4/4.8, `lift` 9/4), the big bar's baseline at `hc-13` and `.eq` margin `-16px 0 -4px` for headroom. Seen clean in a screenshot. Artifact also has 7 Sway / 8 Threads / 9 Streamer (softer-motion tries; his 'Flowing ribbons' verdict: worse; no pick yet, he prefers 6 as on the artifact).
- **8.0 LIVE (build 186, 9:20 PM 18 Dec PT), worker deployed 9:22 PM after the build (bindings kept: ANTHROPIC_API_KEY, GEMINI_API_KEY, KV CY).** `/api/dz/artist/27/radio` now answers 401 without a sign-in, same as `/related` (was 404), so the route is live; not checked signed in. Next: read the nightly listen (styles backfill, up to 700 a night); David to try on the phone: the new play bar (also on a black-and-white cover and the small player), headphones pulled out mid-song, skip fade, sleep 'End of this song', a two-artist song playing in full. Scorecard with `--since=8.0` in a few days. Deploy script was rebuilt in the scratchpad (PUT workers/scripts/cyren, metadata `keep_bindings`).
- **19 Dec: David said "All, fold them into build 8". BUILT on claude/next (not on main until "Build"):** playback P1 (two-artist songs: `ytPick` `aks`), P2 (sleep "end of song": no blend/end-fade while `SLEEP.end`), P3 (`ytLive` drops a video the player refused, main and spare), P5 (stall 15 s, preview-only mark `ytx` only on the 2nd stall of a song), P6 (mid-song buffering re-arms `armStall`; `Y.mid`), P7 (`keepAlive` says playing while `wantPlay&&loadingNow`), P8 (word after the title counts against), P9 (`LV` slew .015/tick, snaps when Even volume is switched), P11 (sine blend), P12 (.25 s start fade on full songs), P13 (`skipNow` after a 170 ms `SOFT.out`; off under TEST.fast, iPhone, smooth off), P14 (YT_BAD words, 600 s cap), P4 (`PlayService` pauses on ACTION_AUDIO_BECOMING_NOISY; **unverified, needs a phone**: pull headphones out mid-song). NOT built: P10 (after a call) and P15 (iPhone after unlock) are suspicions that need a phone to see first. Visual: V1 (toast at the top line on the player), V2/V3 (Up next: 40 px thumb and buttons at every width), V4 (wide sheets centered 60 px higher, max-height clear of the bars), V5 (covers in Liked songs), V6 (artist name tap area; "See all" already had it). NOT built: V7 was my review script calling the sheet directly, the real path already says "No lyrics were found"; V3's empty band and V8 (landscape cover) come from the cover-sizing code tuned from David's Fold photos, left alone. **Play bar:** David picked style 6 on the artifact (3+5, ribbons pouring into the dot; 'That's better. I like it', and white/silver lines on a black-and-white cover after he worried about those); built into `eqPaint` (hills gone, `WAVE` kept for the lines' speeds). Needs his eyes on the phone. Small player's canvas raised to 24 px so the lines are not clipped (his ask). **Checked 18 Dec ~9:06 PM PT: full run 1117 passed, 0 failed; local Android build + lint passed with the PlayService change** (this container had no Android SDK: put cmdline-tools in /opt/android-sdk, `sdkmanager --licenses`, Gradle fetches the rest; Maven answers 429 a lot, just retry). Ready for "Build"; on Build follow the ON BUILD order below (app first, then deploy the worker).
- **18 Dec ~10:30 PM PT: two expert reviews done, NOTHING built from them; waiting for David to pick.** (Subagents for the visual review died twice on an API output-filter error; done by hand: a Playwright script photographing 22 screens x 6 sizes x 2 looks with tests/mock.js, plus a size/contrast audit. Not in the repo.)
  - **Playback review (top items checked in code):** P1 songs credited to two artists never play in full (`ytPick` needs the whole artist string in the title or channel; "Calvin Harris & Dua Lipa"); P2 "stop at the end of this song" stops ~6 s early with no fade (`blendTick` -> `songDone` sees `SLEEP.end`); P3 a blocked next video is reloaded twice a second for the rest of the song (spare player's onError clears its id, `blendTick` preps again) and stays first in the 30-day `yt` cache; P4 no ACTION_AUDIO_BECOMING_NOISY in native/ (unplugging headphones likely keeps playing on the speaker; needs a phone); P5 one weak-signal stall = up to 75 s of silence then the song is preview-only for 3 days (`armStall` 25 s x 3, `giveUp` marks `ytx`); P6 mid-song buffering never times out (stall timer not re-armed on state 3); P7 notification told "paused" between songs (`keepAlive`), may drop foreground/wake lock (needs a phone); P8 "Stay" can pick "Stay With Me Tonight" (title is a contains test; own channel allowed 40 s off); P9 volume can step mid-song when a measurement lands (`levelOf`); P10 after a call full songs may stay paused (suspicion). Improvements: P11 equal-power blend curve (linear dips ~3 dB mid-blend); P12 fresh songs fade in over 1.5 s (swallows the first hit; 0.1-0.2 s); P13 skip is a hard cut; P14 YT_BAD lacks demo / en vivo / unplugged / session, no length cap when Apple's length is unknown; P15 iPhone full songs after unlock.
  - **Visual review (seen in pictures):** V1 on the player every toast lies over the top of the album cover, and on the Fold/tablet it also hides two of the four icons; V2 Up next rows carry three buttons each, leaving ~150 px for the title on a phone and tablet so ordinary titles wrap to two lines and rows are uneven; V3 on a 768-wide tablet the same squeeze plus an empty band between cover and title; V4 on the Fold, Settings and Options open in different places, Settings lies over the small player and Options runs under the bottom bar (opened by script, not by tapping: check with real taps first); V5 Liked songs rows have no cover thumbnail, unlike every other list; V6 "See all" buttons are 72x36 and the artist name under the title is 26-30 px tall (under the 44 px touch size); V7 the Lyrics sheet shows a large empty box when there are no words; V8 on 1000x700 landscape the cover is 270 px with empty space either side. Looked fine: light mode, Settings, Options on the phone, the station sheet, the small phone (360x640), no sideways overflow anywhere. Real covers were not seen (stand-in color blocks).
- **8.0 on claude/next, NOT built (18 Dec ~9:30 PM PT; waiting for David's "Build"). David (18 Dec): "All five, scorecard first" + "thumbs up songs from one station appear in the other. I want to make sure they appear there because they belong there not just because it has a thumbs up".** 8.0 includes 7.9.1 (below).
  - **ON BUILD, IN THIS ORDER:** (1) ship main, wait for the build; (2) THEN deploy `worker/cyren-worker.js` (keep secret_text + plain_text + KV bindings). Not before: the new worker lists songs that only need styles (`need:'s'`), and the measure.py now on main would ask Gemini again for each. Until deployed, the app's Deezer radio request gets a 404 and does nothing (harmless). After deploy: check `/api/dz/artist/27/radio` answers when signed in, and the next nightly listen backfills styles (up to 700 a night; 407 songs kept, 30 have styles from trial run 50438758633).
  - **Scorecard:** `histEnd(st,e)` stamps `DB.hist[0]` with `e` (f finished / s skipped / d thumbs down), `p` seconds in, `d` length; a like sets `l:1`; new entries carry `src`, `rk`, `v` (APP_LABEL). `node scripts/scorecard.js <saved copy>` (`--since=8.0`, `--min=8`) prints finished/liked/skipped/early-skip by version, kind of pick, station. Get David's copy: `curl https://api.cloudflare.com/client/v4/accounts/<id>/storage/kv/namespaces/e997dce0d68048d9937d546dbcefb6b9/values/s:davealmaguer` into the SCRATCHPAD (never the repo; other people's copies are not ours to read). Baseline before 8.0 (estimated from the likes/skips lists, 239 plays over 4.7 days): 62% finished, 18% liked, 36% skipped, 3% thumbs down; 8% of plays were a liked song on a station other than its own. The server keeps only the newest 300 plays, so run it every few days. NEXT: after ~3 days of 8.0 listening, run it with `--since=8.0` and compare.
  - **Likes belong:** in `scoreC`, `bel` = station is automatic, or the song was liked here, or `st.aw[ak]>0`, or `relOf(st)` has the artist. Only then: the x1.2 like lift, the 40% carry-over of a positive artist weight, and counting as "known" for the clock. Old code scored a stranger's song liked elsewhere ~3x (test shows it). `basics()` uses likes made on this station.
  - **Sound (idea 1):** measure.py `styles()` keeps the 10 strongest of discogs-effnet's 400 style activations as `sy:[n,strength,...]` (the embedding itself was tried: worse; styles put Three Seed next to Lazy Eye / Only Shallow and last to Baba O'Riley). App: `es[5].sy`, `tasteOf(st)` (station's own songs + its likes twice; `N` = early skips/thumbs down), `syCos`, multiplier `clamp(1+2.5*(cos-.4*cosN-.42),.5,1.8)`. Measured on David's history (Three Seed radio, 21 likes / 29 skips, leave-one-out, clips heard in the container): closeness liked .51, played through .42, skipped .39; a liked song ranks above a skipped one 68% (70% with the skip profile). One station, 50 songs: re-check when there is more.
  - **Feel (idea 2):** `tasteOf(st).fl`: per feel word, share among likes over share among early skips, clamp .5-2, once 3 likes and 6 events have feel.
  - **Second source (idea 4):** worker `dz` allows `artist/N/radio`; `dzRadio` (7 days), `addRadio` (radio-only songs: src fans, rank 25+, `dzo`), `rt.dzR`; both name it: x1.3.
  - **Idea 5 (skip timing) was already built** (`skipWeight`: under 5 s counts 1.5, under 20 s 1, late skips little or nothing); 8.0 only adds the recording.
  - Tests: '8.0: a thumbs up from another station…', '8.0: a station leans toward songs that sound like its own…', 7.5 and 7.6 extended.
- **7.9.1 on claude/next, NOT built (18 Dec ~7:30 PM PT; waiting for David's "Build"): the sign-in test flake found, and it was a real app bug.** The failed build's log (job 155103261139) said Sam's sign-in 2 was submitted with "Type your username and password.". Cause: `acctLock` ran `setTimeout(()=>$('gateU').focus(),60)` on EVERY call; Playwright's `fill` focuses a box, then types as a second step, so when the 60 ms timer fell between the two for the password box, the password was typed into the username box. Same thing for a person: a background sign-out (a 401 on any request) while they type their password moved the cursor to the username box. Fix: the focus happens only when the sign-in screen first appears (inside the `if($('gate').hidden)` branch). Tests: both `signIn` helpers (6.5 and 6.8) wait 150 ms and re-type until both boxes hold what was typed; new check 'and leaves the cursor in the password box' fails on the old app. Not the cause, for the record: 8 copies at once at SLOW=4 fail at the "Sign out" confirm click (the page is starved for 30 s; machine load, not a bug). Two full runs before the fix: 1098/1098; full run with the fix: 1099/1099.
- **18 Dec 6:20 PM PT checks:** "Check the real services" ran clean at 11:14 AM PT, no open issues. The nightly listen has not run since the 7.8.1 fix (next: 3:23 AM PT 19 Dec) - task 1 still to do.
- **18 Dec evening PT, decided, nothing to build:** SuperMusic (a YouTube Music browser add-on) ideas reviewed (artifact "Ideas from SuperMusic for Cyren"). Blend songs (`blendLen`, Settings) and Even volume (`levelOf`, replay gain) ALREADY exist; lyric picture, listening recap picture, playlist search/sort were checked possible (mzstatic art sends CORS *, `shareFile` takes any mime) but David said no: don't propose them again. Also: David's GitHub token "CLAUDE ACTION CYPRESS ANDROID" (expires 25 Dec) is only cypress-android's `CLAUDE_CODE_PAT` for @claude comments (unused since 26 Nov); Cyren doesn't use it.
- **7.9 LIVE (build 185, 18 Dec 3:25 PM PT; ready 2:52 PM PT): send a playlist + move it to your app.** David asked to share playlists and export to Spotify/Apple/YouTube Music. Direct export is impossible while free (Apple: paid account; Spotify: approved registered business; YouTube: Google review + ~200 songs/day quota), so: (1) "Send this playlist": `plLink` = `#pl=z` + deflate-raw (CompressionStream) base64url of `{n,s:[[t,a]...]}` (max 500; `j` = plain fallback), `plParse` (async), `plOffer`/`plImport` (same songs twice = one copy), handled in `cyShare`, the search box and the opening hash. 120 songs ~2.5 KB link. (2) "Move it to <app>" (`plmove`, replaced "Copy for import tools"/plplain) copies Artist - Title lines and opens tunemymusic.com/transfer/freetext-to-{spotify|apple-music|youtube-music}. Test '7.9: send a playlist...' (13 checks). Also fixed a test race in 'library: pins' rename check. **6.5 sign-in flake still open:** failed 2 of 4 full runs today at different sign-ins (owner, then Sam's 2nd); never alone or 6 in parallel. Sam's showed "Type your username and password." with the button ready, i.e. the boxes were empty at submit. Both spots now log the fields if it happens again. Full suite: 1086/1087 (only that flake).
- **7.8.2 LIVE (build 184, 18 Dec 1:12 PM PT; ready 1:03 PM PT): bigger cover on the Fold. David confirmed on his Fold: "looks good".** David compared mockups (artifact "Bigger album art on the Fold"): he rejected the song name on the cover, the cover-alone-left layout, and a wider left column (Up next narrower). Picked "in between": `npPlace()` (called first in `fitArt1`) moves `.npbar` + `#stSum` to the top of `.side` above `#tabs` when >=680px and not `.seg`, back before `#modes` otherwise; `npLow` returns `.controls` then. Cover 391 -> 427 at 884x904 (capped by the 1.1fr column, Up next width unchanged). Test 4.4 now measures to the buttons + checks the icons sit above the tabs. Full suite 1082/1084 before that test fix (only those 2), then 4.4/fold/5.1 pass.
- **18 Dec 11 AM-12 PM PT: the nightly listen hit Cloudflare's free CPU limit (error 1102).** Trial run 50357637025 (454 songs): 246 got feel (235 by 3.1-flash-lite), 98 asks + the last save refused (1102), run crashed (lost <=50, they stay queued). GraphQL (api.cloudflare.com/client/v4/graphql, workersInvocationsAdaptive, scriptName cyren, cpuTimeP50/P99 in microseconds): feel cost 24-32 ms p50 (free plan 10). Fixes: worker `feel()` takes raw base64 body + names in query, builds Google's body as a Blob without parsing (JSON form still accepted) - DEPLOYED 11:21 AM with 7.8's `songs`; measure.py sends a 1-channel 16 kHz 32 kbps mp3 copy (ffmpeg; Apple clips ~1 MB -> ~120 KB), retries 503 after 30 s, `save()` retries puts and never crashes; trial runs hear 30. Measured: pass-through alone 12-14 ms; with the small copy ~6 ms p50, 9 ms p99, 30/30 ok. Shipped to main as **7.8.1 (build 183, 12:09 PM PT)**; labels may now have three parts (build-apk.yml notes regex). David: small fixes get x.y.z, features x.y. Next: read the 19 Dec 3:23 AM nightly (expect ~150 songs, no 1102; check GraphQL CPU).
- **7.8 LIVE (build 182, 18 Dec 11:15 AM PT): described stations fixed.** Worker `songs` deploy: Cloudflare throttled (code 971) at 11:16 AM; retrying every 4 min - check the live script contains "Songs the station grows from" (until then Claude returns no songs; the seedTag fix works without it). Older built stations drop saved 'variety' picks on open (`poolLoad`). David (18 Dec): "a station based on Three Seed by Silversun Pickups ... late night drive, thoughtful" played Baba O'Riley, Basket Case. Cause (reproduced live, real Apple + ListenBrainz, harness in the session scratchpad): `seedTag` tagged every built station's artist after the first as 'variety', and tagged candidates skip the clock, feel, arc, flow, mood, stray, era rules (430 of 700 candidates; Up next was Chop Suey!/Linkin Park/Slipknot). Fix: `seedTag` returns '' when `st.built` (applies to existing built stations too). Plus worker BUILD `songs` [{title,artist}] (named songs first, then 3-5 that fit the feel; spelling corrected) and `buildStation` puts them first as song seeds (station starts with the named song). Live after: Three Seed, Naked As We Came, Skinny Love, The Night We Met, Fake Empire, Motion Sickness, Night Shift. Test '7.8: a described station grows from the songs named…' (fails on old code: 2 of 4).
- **18 Dec ~11 AM PT: Claude vs Gemini for Describe a station (David asked).** 12 descriptions, same made-up listener, run through the real worker (temporary `/api/abtest`, gated by a KV password; REMOVED, worker redeployed byte-identical to the repo, KV `abtest` deleted). Result: about even on accuracy. Gemini clearly better on "movie scores like Hans Zimmer" (Claude put Hozier/Florence in), "jazz" (Claude mixed in Einaudi/Nils Frahm) and "Kushner but upbeat" (Gemini found new artists; Claude reused the listener's favorites). Claude clearly better on "chill beats for studying" (Gemini flash-lite gave Bon Iver/Hozier/Fleetwood Mac) and followed the ask-a-question rule for "songs to run to". Both lazily reused the listener's favorites for "dark moody indie". Speed: Claude 1.2-2.2 s every time; Gemini 1-79 s with many 429/503s (free quota shared with the nightly listen, which was running), 8 of 12 answered by 3.1-flash-lite. Cost per request: Claude Haiku ~$0.0003; Gemini 3.6-flash paid ~$0.004 (906 thinking tokens), doubles 1 Jan 2027. Recommendation given: keep Claude. The session's Gemini network secret is sent as Authorization (Google 401s); fixing it needs header x-goog-api-key, no prefix (the credential form can't show in David's app). Trial nightly listen run 50357637025 (started 10:15 AM PT, ~450 songs) was still running.
- **Gemini key:** GEMINI_API_KEY is a Secret on the cyren worker (David fixed it, verified). deploy.sh keeps secret_text + plain_text + KV. Never read the key from the container (denied).
- **7.7 LIVE (build 181, 18 Dec 3:43 AM PT; first try stopped on a real sign-in bug: a second acctLock wiped a password being typed, fixed + guard in 6.5: sign in): what Gemini hears.** Worker `feel()` tries gemini-3.6-flash -> 3.8-flash -> 3-flash-preview -> 3.1-flash-lite (on 429/500/503/404; 25 s each); a `lite` model's `version` is ignored (trials: 3.5-flash-lite called Dreams/Someone Like You/Teen Spirit covers). Returns {fl,v,d,ab,m}. App: es[5]={f,v,d,ab}; `esx`; feel (st.fe, x1.8 / x.15, x.55 if no match), lyric topics (st.tp, x1.6 / x.1), wrong version (x.03 only if the song's own title/album says so too; by ear alone live/karaoke/sped/slowed x.3, cover/remix/instrumental x.6, acoustic/demo x.8), `heardWhy` reason line (.why .hw), Tell Cyren more/less_feel + more/less_topic, aiCtx `heard`, buildStation `feel`. Lyrics sync: `lrc2` asks LRCLIB with &duration, `lyrRefit` finds a synced entry within 2 s of the playing length, else plain words (`off`). Skipped-intro detection: not possible (Apple previews start mid-song). COMPARE trial env removed from sound-nightly.yml. Tests: '7.7: what Gemini heard…' (13), '7.7: lyrics timed…' (4).
- **7.6 LIVE (build 179, 2:23 AM 19 Dec PT): the nightly listen.** First build try failed once on GitHub: '6.5: sign in' stuck on one of Sam's sign-ins (8 s); not reproduced in 9 local runs (3 at SLOW=6); the test now reports the screen's error text and button state if it sticks again. `.github/workflows/sound-nightly.yml` (3:23 AM PT daily; trial: push `scripts/sound/RUN` on a claude/ branch) runs `scripts/sound/measure.py`: Essentia (`essentia-tensorflow` pip; MusicExtractor for bpm/loudness/danceability/replay gain, KeyExtractor for key, discogs-effnet + mood_happy/sad heads, models cached) on Apple's preview (Deezer's if none; file must carry its extension). Auth: NO secret: GitHub OIDC ID token (aud `cyren-snd`), worker `ghJob()` checks GitHub's JWKS, repo and `sound-nightly.yml@refs/heads/(main|claude/*)`. Worker `/api/snd` (signed in: GET `?k=` newline-joined song keys; POST `want` {s:[{k,t,a}]}) and job-only `queue` / `put` {r:{k:obj|0}, f:[failed keys]}; 8 shards `sq:N` (waiting, `n` = failed tries, 3 at most) and `sn:N` (heard). App: `essWant` from `fillQueue` (signed in only; skips songs AcousticBrainz has both energy and mood for; asks once per 12 h, names missing once per 2 days), `essGo`, CACHE `es` = [bpm, energy, rg, camelot, mood] via shared `abSnd()`; used by `sndOf` (before the phone's own `snd2`), `keyIn`, `moodOf`, replay gain. Live-tested: Darkerside 163.8 bpm Bb minor, mood -0.06; Beautiful Things 91.7 F major -0.37. Tempo can come out doubled (Deezer clip of Darkerside said 81.3) - same as AcousticBrainz had. Gemini: David asked if it helps on the fly - answered, not built.
- **7.5 LIVE (build 177, 12:24 AM 19 Dec PT): two-source similar artists.** `dzSim(a)` (cached 30 days; signed in only: worker `/api/dz/search/artist` + `/api/dz/artist/N/related`, deployed 12:0x AM, bindings kept) and `simMix(rt)`: `rt.lbSim` (ListenBrainz) + `rt.dzSim` -> `rt.sim`, agreed artists first, then alternating. `scoreC` x1.3 for fans/sim songs by an artist Deezer names (`rt.dzK`). Test '7.5: two sources…'. Last.fm: since 1 Dec 2026 API keys need a paid Pro account (David spotted it) - not added; free rule.
- David asked (11:4x PM) about other "fans also like" sources. Offered: Deezer related artists / artist radio as backup (no key, worker already relays Deezer) as 7.5; Last.fm (free key, on the worker) later. Spotify closed it in 2024; Apple needs paid account. Awaiting his yes.
- **6.8 LIVE (build 171, 7:27 PM 18 Dec PT): stations travel with the account.** Worker `/Cyren/api/sync` (GET {at,db} / POST {base,db}, 409 on a stale base; KV `s:<name>`, moved on rename, removed on delete) - DEPLOYED. App: `syncNow`/`syncRun`/`syMerge` three-way merge against fingerprints `DB.sb`; device-only keys in `SYNCOFF`; a different person signing in on a phone (`DB.sme`) starts clean. Runs at start, sign-in, on return to the app (>1 min), every 5 min while changed, and on leaving the app. The current station is never dropped by a merge. KV free tier is 1000 writes a day: about 12 an hour per listening person. Test '6.8: stations and likes travel with the account'.
- **7.4 LIVE (build 176, 11:46 PM 18 Dec PT; includes 7.3): song stations with no fan data.** David's recording (11:14 PM 18 Dec): "Darkerside" (David Kushner) radio was 12 Kushner songs, all "Playing less". Causes, checked live: ListenBrainz similar-recordings for Darkerside (2f47fd8f…) is EMPTY; his artist weight was -0.1 from a half skip of Daylight on 15 Dec, and the pill shows for any w<0. Fix: `loadSeed` song branch, when the seed's fans give <10, runs `fans()` for the artist's top 3 Apple songs (Skin and Bones has fans); `pickOne` marks relaxed picks `rx=<pool size>` and `fillQueue` drops them (all but queue[0]) once the pool grows (cleared by upMove/upFirst/thumb insert); `startStation` on a NEW station sets a negative artist weight to 0. Test '7.4: a song with no listening history…' (mock `noFans`) fails on old code with exactly David's picture.
- **7.3 (in 7.4): sync race fixed.** `syncRun` remembers as saved (`DB.sb`) a snapshot taken when the copy is sent (`nb`), not after the send (a like during the send was counted as saved, then a later merge took the server's copy for that station once it stopped playing). Also skips a server copy older than `DB.sat` (KV lags up to a minute). David's report (11 PM 18 Dec): likes show under Everywhere but not This station. His account copy: every station's likes match its taste; the 2 newest stations had no likes; 3 likes have no station (search likes, 7.1). Asked him where he tapped like.
- **7.2 LIVE (build 175, 10:13 PM 18 Dec PT): every skip offers Say why** (`$('next')` handler: `ask()` unless the song ended).
- **7.1 LIVE (build 174, 9:54 PM 18 Dec PT).** Also: like / thumbs down / block artist from search (`srBtns`, `srThumb`, `srBan`, act `srban`; a like from search has `sid:''`).
- **7.1 (building): iPhone web full songs, a switch (`DB.ytI`, off by default).** `IYT()`; one player only (`prep` off), its box lies on `#art` (`ytPlace`, class `ytshow`, caption `.ytcap` until `au.tapped`); untapped for `TEST.ytTap||20s` → `toPreview` (not counted as a broken video); screen locked (`visibilitychange` hidden) → `toPreview`; while hidden `ytWanted` is false. Not yet seen on a real iPhone. Expert panel (chat): screen-off full songs need Apple Music + $99 developer account, or an AltStore-installed iPhone app (free Apple ID, weekly refresh, unproven for YouTube in background).
- **7.0 LIVE (build 173, 8:20 PM 18 Dec PT): iPhone web plays.** 6.9 found songs but they kept loading: on the web `ytWanted` used YouTube's player, which an iPhone browser starts only from a tap on the video. Now `ytWanted` is false on an iPhone browser (previews), and the first tap plays `ap` silently once (`wake`) so later songs may start by themselves. Not yet seen on a real iPhone.
- **6.9 LIVE (build 172, 7:50 PM 18 Dec PT): iPhone web finds songs on Deezer.** `IOSWEB`, `dzWant`/`dzGet`/`dzIt` in the itq queue: on an iPhone browser Apple's search URLs become worker `/api/dz/<search|artist/N/top|album/N>` (signed in) answered in Apple's shape; ids start 'dz' so later lookups go to Deezer on any device; preview = `https://cypressreader.com/Cyren/api/dzp/<id>` which 302s to a fresh signed dzcdn link (they last ~15 min; open, no sign-in). Deezer answers Cloudflare (checked 7:3x PM). Not yet seen on a real iPhone.
- **(was) iPhone web broken:** 6.7's relay failed: Apple refuses Cloudflare's servers (search 429, lookup 403, checked from the worker 7:08 PM). Worker `/api/it/` now just 307s to Apple; 6.8 sets `IT` back to Apple directly. Probing Apple with other browser names was refused by the auto-mode check: do not retry. Ideas for David: another song source for iPhone search (e.g. Deezer's open search), or a different approach.
- **6.7 LIVE (build 170, 7:06 PM 18 Dec PT)** - its relay did not work (above).
- **6.7 detail:** David's iPhone friend signed in on the web, then every song said "Couldn’t reach Apple’s previews". Cause: asked from an iPhone browser, Apple's search answers with a redirect to the Music app (`musics://`) or a 403, so the page gets nothing. Fix: the worker relays Apple at `/Cyren/api/it/<search|lookup|cc/rss/topsongs/...>` (needs a sign-in, plain browser name `Cyren/1.0`, cached a day at the edge) - DEPLOYED already; the app's `IT` uses it on cypressreader.com - reaches the website only with a build (the `web` branch). Test: '6.6/6.7: the web version…' runs the real worker as an iPhone.
- **6.6 LIVE (build 169, 6:11 PM 18 Dec PT); web server deployed with the sign-in page (GATE, cookie `cyt`) and the iPhone Home Screen note.** Commit 04c14c0 (worker-only: Home Screen tags + iPhone note) is deployed but only on claude/next; it reaches main with the next build. Full suite 990/990 both looks. People fix (person rows use `data-pn`; `data-n` was caught by the station sheet's save-count chips when a station was playing), new person page (rename, readable password for the owner via AES-GCM `e` + 'pwkey', − / + limit, per-device Sign out, `outall` = Sign out of all devices; the owner keeps their own phone and gets a new token), all user-facing 'Claude' to 'Cyren', the thinking logo (`THINK`, `.think`). Worker already deployed (works with 6.5 too). 6.5 tests: 40 checks pass. Live web site checked: a new visitor sees only the sign-in screen.
- **6.5 LIVE (build 168, 5:47 PM 18 Dec PT), worker deployed with the KV binding and the kept secret; no owner yet: David creates it first.** Tell Claude + sign-in + Describe a station. David's picks: Say why on skips too, changes apply at once with Undo, sign-in per person, 3 devices each. Worker `/Cyren/api/acct` (KV `cyren-people` id e997dce0d68048d9937d546dbcefb6b9, binding CY; first account = owner; PBKDF2 20k; token = HMAC over {u,d,g}; caps 40 Claude requests/person/day and $10/month in all), `/Cyren/api/ai` (needs a token; `mode:'build'` for Describe a station, at most 2 questions), `/api/yt` now needs a token. App: gate screen `#gate` (`GATE` is off in tests unless `TEST.acct`), `acctCheck` daily with a 7-day offline allowance, Settings > Account / People (owner) / Tell Claude switch (`DB.ai`), `#buildB` card on Start, `buildStation` (`st.built`, why 'Picked by Claude'). Tests: '6.5: sign in...' runs the real worker with an in-memory KV; 'Describe a station'; 'Tell Claude'. The worker was deployed right after the build passed; later deploys (README "Web version": metadata needs the KV binding and `keep_bindings:["secret_text"]`), because the new relay refuses the old web app's YouTube searches. After the build David creates the owner account at once (the first account made becomes owner). Preview page: https://claude.ai/artifact/H337pGpcqtXVDJ6PvvBVCW.
(17 Dec 2026, 12:10 PM Pacific)
- 6.3 is LIVE as build 166 (https://github.com/cypressreader/cyphonic/releases/download/v166/cyphonic.apk): all 27 of
  the expert panel's ideas (page https://claude.ai/artifact/7LJEZFKM7q3pcRLMS6PdUu). Waiting for David's feedback from
  listening. The first build try (11:00 AM) failed two tests on the build server: the era test blocked whoever played
  after Next, which the new clock made more often the station's own artist (test now skips to another artist), and
  the Range dial check depended on chance (now fixed numbers). Also made picking faster (cached per song).
- BUILT as 6.4 (build 167, 12:10 PM): (1) David's photo of a row of "Playing less" songs: the 6.3 clock counted
  skipped artists (heard 2+ times) as "known", so known-artist turns picked them; now held back in every turn (scoreC,
  `cool`). (2) "Back to basics." toast now reads "Lots of skips, so Up next goes back to <seed artist> and songs you
  liked." 951 checks, 0 failed, both looks.
- Where they live in `www/index.html`: the block "6.3: the expert panel" before `scoreC` (featsOf, baseT, bpmD, langOf,
  offKind, srcLearn, loadPop/popLevel, loadMood/moodOf, CLOCK, DIVL, TIGHTY, newAgain, the classical helpers isClass/
  mvtOf/compOf/artLine/albumOf/workKeep), `panelCtx` before `pickOne`, `dayLean` after `arcTarget`; side trips:
  `labelsOf`, `rootsOf`, `rootsGo`, `sceneGo` after `creditsOf`, `labelStation` before the kind-of-music code.
- Choices to tell David: D3 bridges and G6 subgenres use Apple's genre per song (not ListenBrainz tags); G5 language
  uses Apple's genre plus the title's alphabet (MusicBrainz country lookup skipped, its 1-request-a-second limit);
  C3 scene and M3 influences come from Wikidata. R5 (strong first song) was already how stations open. M2's "New"
  is a small dot with no words (David removed the words "New to you" on 15 Dec). M1 mood data covers songs up to 2022.
- Tests: new '6.3: the expert panel…' and '6.3: influences, a scene, and classical…', plus label/player checks in the
  side-trips test. Two old timing flakes fixed (live radio icy count, My music app song ending). 949 checks, 0 failed,
  both looks.
- 6.3 notes draft:
  6.3
  - Stations follow a radio programmer's rules: the same artist at most once every 4 songs, and no song (or a cover or live version of it) twice within 20.
  - Known songs and new ones take turns, by your Adventurous dial: on Familiar, three songs you know for every new one; on Adventurous, the other way round.
  - A song you heard on any station rests for 6 hours.
  - Every station is a little calmer late at night and a little brighter on weekday mornings, unless you set its energy yourself.
  - Smoother handoffs between songs: a song at half or double the tempo counts as the same pace, energy changes in steps, the mood (happy or sad) changes gradually, a change of style goes through a song that fits both, and two very long songs don't play back to back.
  - Each station learns which of its picks you like (the artist's own songs, artists like them, or what their fans play) and leans toward those. A skip also steers away from that song's close twins for the rest of your listen.
  - Up next is chosen as a set, with variety in decades and styles that grows with the Range dial.
  - Stations lean toward how mainstream (or not) your own listening is.
  - "You liked their…" under a song by an artist you've liked. A small dot marks an artist you haven't heard before; like their song and another of theirs comes up within a few songs.
  - Genre rules: country, soul, jazz and older music stay closer to their era; dance stations match tempo and key more closely; featured artists count as related on hip-hop and R&B stations; K-pop, Latin and other stations keep to their language; metal and punk stations stay metal and punk.
  - Classical: a symphony's movements play together, in order, and the composer is shown with the performers.
  - This song: see who played on the record and which label it came out on, and tap either for a station of their records. Other versions now starts with the original. "Their influences" and "Play their roots" walk back to who an artist grew up on, and "Their scene" plays artists from the same city and years.

## Earlier state (16 Dec 2026, 5:30 PM Pacific)
- **Live: 6.2, build 164 (https://github.com/cypressreader/cyphonic/releases/download/v164/cyphonic.apk), 7:21 PM Pacific, 916/0 both looks.** `main` = `claude/next`. David: "every station should try to stay on genre or related to its
  seed ... tied to whatever the seed is and only wander off if the user wants it to". `relOf(st)` (cached on cands size +
  sim length): seed artists, tagA, first 30 similar artists (`rt.sim`), own/seed/sim candidates' artists, fp.core, any
  artist with 2+ songs in the fans lists; also sets `st.g` from the seed artists' own songs once 2 have Apple genres.
  `stray(st,c)` = a 'fans' song (no tag) by none of those, not liked here. scoreC: strays x `STRAY[rng]`
  [-,.06,.12,.35,.7,1], off-kind x `OFFK[rng]` [-,-,.15,.3,.6,1]. Default Range is now Mostly close (`rng`: r5, else
  legacy near, else 2); the app's own mixes keep near:3 (Wander). Tried and dropped: vet removing an off-kind stray from
  Up next (it swapped a song you had already seen; broke 'Up next is the same after a restart'). Test '6.2: a station
  stays near its seed…'. Tests changed on purpose: 'a station starts Mostly close'; energy dial upbeat >= 5 (was 6: Upbeat
  now finds the liveliest songs near the seed); the Shoegaze Tune it check waits for 3 seed artists' songs.
- **Live: 6.1, build 163 (https://github.com/cypressreader/cyphonic/releases/download/v163/cyphonic.apk), 6:33 PM Pacific, 910/0 both looks.** `main` = `claude/next`. Tune it on a kind-of-music station (Shoegaze radio offered Foo
  Fighters / NIN / Billy Joel): `tagStation` keeps up to 30 artists behind the kind as `st.tagA` (cache key `tag2`);
  `tunePicks` on `sk tag:` offers only seed/tagA artists (own songs first, max 2 by seed artists), then `sim` rank<8;
  never 'fans' songs by other artists. Old genre stations have no tagA (seeds + sim only). Check in 'a kind of music…'
  (fails on 6.0). Not changed: what the station itself plays (fans songs still weigh in early; not reported).
- **Live: 6.0, build 162 (https://github.com/cypressreader/cyphonic/releases/download/v162/cyphonic.apk), 6:08 PM Pacific, 908/0 both looks, unseen on a phone.** `main` = `claude/next`. David's 5.9 photos: the settings line was cut off at the bottom of the
  phone and missing on the Fold. Fix: `npLow(v)` (the settings line when shown, else the icon row) is what `fitArt0`
  fits to; `fitArt` clears the sticky `tight` class first each time (`fitIn` guards the recursion via `fitArt1`), so
  the why line + settings line come back once there is room. Test '5.9: the station settings line…' (7 sizes, 16px
  clear on phones; both checks fail on build 161).
- **Live: 5.9, build 161 (https://github.com/cypressreader/cyphonic/releases/download/v161/cyphonic.apk), 5:31 PM Pacific, 900/0 both looks, unseen on a phone.** `main` = `claude/next`. David's 5.8 photos (Fold, light look):
  - Covers sharper: `artAt(u,n)` asks Apple for 200/300/600 px (Data Saver keeps 100) on the Liked card, My Cyren,
    Recently played, Library covers (covOf0), Made for you. Liked card: name pinned to the bottom (`.meta{flex:none}`;
    it sat on the heart).
  - My Cyren gray strip: `.mybg` is flex now (covers share the width), a failed cover removes itself.
  - Player readability: `artTint` measures the cover's lightness; `:root.artdk` (light look) / `.artlt` (dark look)
    strengthen the veil. No picture: `.backdrop .blur` takes `--cv` (the tile color) instead of #111.
  - More stations names each station's song on air: `airKick` also reads the first 10 of the live station's list while the
    player shows it; rows use `liveSub`. Test in 'saved radio stations…'.
  - Fold Home: Recently played 2 rows of 3, Made for you = weekly card on top + mixes 2 by 2, each side scrolls by itself
    (`fitHome` sets column heights down to the small player / tab bar; `.own`).
  - Up next song menu: "Don't play <artist> on this station" / "Never play <artist>" (`banArtist(a0,every)`). Test in
    'Up next editing…'.
  - Genre row (David picked "most played first + All genres"): `gTop(n)` ranks LIVEG by `DB.gp` (live radio plays by
    kind, counted in the live branch of playTrack, weight 3) + `hist[].g` (Apple genre, kept from 5.9) + stations' `past`
    genres, via `gKey`/`GMAP`; Home shows 5 + `.gall` "All genres" (opens radioSheet). Fold: two rows of three.
  - Player icon row: the speaker button (`#npOut`) is gone; `#npSet` (station settings, opens `stationSheet`) in its
    place; the speaker is "Play on a speaker or headphones" in the ⋯ menu (`playon`, app only; the top bar's `#outBtn` is
    hidden on the player). Under the row `#stSum` = "Mostly familiar • Medium • Any year" (`stSumFill`; not for
    playlists or live radio).
- **Asked, waiting on David:** he got a ChatGPT "editorial, premium" redesign brief (forest/charcoal/sage/ivory,
  serif headings, covers carry the color, fewer colored tiles, an Explore screen). My review + mock-ups of Home, Explore,
  Now playing, Library and the open Fold: https://claude.ai/artifact/NXdZPVJhUqKuQcsaGQGd4C. My take: good direction,
  no specifics; Cyren has no Explore tab (4th tab = product change); keep one accent (mint or sage); keep his choices
  (no "...", 8px chips, album-colored small player, the wave); bundle the serif font (~40 KB). Suggested order:
  type + colors, then Home, then Library and Now playing. Nothing built from it yet.
  Then David showed ChatGPT's full chat: it reversed itself (neutral charcoal #111315/#1B1E20/#282D2C, accent
  #A5CE83, sans, familiar layouts; nav Home/Explore/Library with Now playing opened from the mini player). Side-by-side
  mock-ups of today / first version / combined (my pick: charcoal + mint, serif only on My Cyren and the song title,
  one big card + small ones, its Home order, light mode): https://claude.ai/artifact/NL6DD2d4aLzXBZfavY9YuE.
  David picked the combined version + 8 moods: built as 5.5.
- **Live: 5.8, build 160 (https://github.com/cypressreader/cyphonic/releases/download/v160/cyphonic.apk), 888/0 both looks, unseen on a phone.** On top of the Fold-rules fix below: Library "Play My Cyren" in the
  header (`.lplay`, was the floating `.fab`); `symCov()` gives moods / gems / mixes / forgot their own symbol covers
  (covOf and the Library station rows); country tiles short (flag beside name); Rabbit hole card shows the seed's cover;
  `spreadArt` keeps a chart's lead artist 3 songs apart; `AIR`/`airKick` read saved radio stations' notes once a minute
  while Home/Explore is in view (liveSub "Now: a – t"); live This song = station (`liveBase`, tidy) + "On air now" with
  credits/facts/story (`abInfo`, shared with songs; TABK includes the on-air song); Up next 12 songs (fillQueue default,
  render, save slice 12, vet loop 120) with 44px thumbs per row (`upThumb`, Undo on down), drag handle hidden; Fold columns
  1.1fr/1fr (1.25/.9 left Up next too narrow).
- **(was) On claude/next, not built (next label 5.8), 875/0 both looks.** David's 5.7 Fold recording, cause found: the phone does
  not know `vertical-viewport-segments`/`device-posture`, and `not (unknown)` is false, so EVERY rule in the two
  "not segments and not folded" blocks was dropped on the device: the 5.6 + 5.7 pinned-player fixes, the 1.25/.9 columns,
  style-10 cover shadow, the phone player's glow backdrop. Now those rules hang on `:where(:root:not(.seg))` (zero weight;
  `.seg` set by the head script from matchMedia) and the blocks are `@media all` / `@media(min-width:680px)`. Guard: no
  `not (vertical-viewport-segments|device-posture` in the file. NOTE for David: the player will look different on his
  phone (wider cover column, framed-print shadow, glow) since those rules never reached it before.
  Argentina (2nd recording): Apple's search cannot find a chart's newest songs; `lookup?id=` can. Charts keep `id`
  (`chart2` cache, `tr.iid`), ensureIT tries the number first (even past a cached "not found"); with full songs on,
  playTrack asks YouTube before skipping a song Apple lacks (preview-less `it`, `prev:''`); queue prefetch no longer
  drops such songs; toast reworded. Made for you tiles: cover in the flow, rows minmax(104px,auto) (names were under
  the covers); mood names left-aligned. Expert review of the recording given in chat; open items in Next.
- **Live: 5.7, build 159 (https://github.com/cypressreader/cyphonic/releases/download/v159/cyphonic.apk), unseen on a phone.** David's 5.6 recording: the wide player still scrolled as a whole on the Fold even
  with the root's overflow hidden (the tabs, position:fixed, stayed put). Now `#v-playing.on` is position:fixed, 100dvh, and
  fitArt sizes .side from its top to the nav's top. Guard: force the page to scroll; the cover must not move (fails on 5.6).
  liveSub uses ctry() and the first tag that is a LIVEC kind. Plus all 13 expert-panel items
  (https://claude.ai/artifact/PwoVMbe9UhPoNaH45CMyym), CSS block "5.7: the expert panel": status strip body::before,
  .crl/.crn credit names (still tappable), svgPlay = .ico.pi round, `ytLooking` drives "Getting the full song…",
  liveSub shows "Now: a – t" for the playing station, History heading, "From your likes", light --soft #4f5752, .view.on fade.
  870/0 both looks.
- **Live: 5.6, build 158 (https://github.com/cypressreader/cyphonic/releases/download/v158/cyphonic.apk), unseen on a phone.** David's 5.5 Fold recording: Home panned as a whole
  (bottom bar off-screen until you scrolled, off-center) because `#mfyTiles` (a `.shelf`, overflow:visible on wide)
  ran past the right edge and Android widened the page; fixed with overflow-x:auto on #mfyTiles + `html{overflow-x:clip}`
  (body's clip alone is ignored by the WebView). Wide player: `:root:has(#app.playing){overflow-y:hidden}` so the page
  cannot move. WORLD adds ar, ca, tw, jm (Jamaica's Apple chart is real dancehall). Guards in discovery + 5.1 Fold test.
  Plus all 12 polish ideas (artifact https://claude.ai/artifact/4T18JqyFA3WRDPgFBHcCDU), CSS block "5.6: polish" before
  `</style>`: full-width mini (#miniBar on its top edge), #npSeed (station from this song) replaced #npCar; car mode moved
  to the options sheet (`carmode`). #xplTiles = David's pick D (first tile big with Start, rest list rows). 865/0 both looks.
- **Live: 5.5, build 157 (https://github.com/cypressreader/cyphonic/releases/download/v157/cyphonic.apk), unseen on a phone:**
  the combined look (colors in `:root`, CSS block "5.5: the combined look" before `</style>`), Home order via phone
  `order` CSS (#jbi 1, #mfy 2, #liveB 3, #pandoraCard 4, #likedStart 5), new `#v-explore` view (VIEWS start/explore/
  playing/stations; nav Now playing -> Explore; player opens from the small player), big Liked card (`.ltiles.big`),
  8 MOODS with optional {adv,deep} applied by `mymSet`. Fixes: weekly mix credits the favorite that did not just play;
  `requeue` keeps dropped Up next keys in `st.drop` (heardIn includes them) so Make a new one never repeats them
  (was a 1-in-6 flake under load). 858/0 dark and light.
- **Was live: 5.4, build 156 (https://github.com/cypressreader/cyphonic/releases/download/v156/cyphonic.apk), unseen on a phone:** David said "Do all of it and build" for the redesign
  (proposal https://claude.ai/artifact/Ru8cTZbGfkEKEZk3cP2joW). Done:
  - `tile()` = initials on one of 8 colors (`MONO`, `monoOf` hash); every no-picture cover uses it. No SVG gradients
    (a gradient defined in a hidden SVG renders blank in Chrome).
  - Radio: `thumbOf` gives a live station its tile (or the on-air song's cover, looked up with `itSearch` in
    `icyPoll`); player art the same, `--cv` = tile color; `eqPaint` draws one mint line when live (`eqDraw` d=0 for
    live); `#plabel.onair` red LIVE badge; tab "More stations" for live; `ctry()` shortens countries (USA, UK);
    at most 2 tags. Home `#liveB` sits under Jump back in: `radioNear()` row, `.gsh` genre cards (`LIVEC` colors,
    `radioKinds()`), `#liveMine` = `liveTile()` with CSS LIVE badge; "See all" opens `radioSheet()` (sheet kind 'radio').
  - Library: `.lhead` title + `#libFind` (reveals `#libFindRow` with #libQ) + `[data-newpl]`; chips + Radio
    (`libF==='radio'`); `.ltiles` grid = #likedAll rows (Liked songs, Liked songs radio, Your radio) + `#statsBtn`;
    `.lsort` select + `#libView` grid toggle (`DB.lgrid`, `.lgrid`); rows by `lrow()` (56px, round for artist
    stations, "Station · Artist" / "Playlist · N songs", pin icon, mint + NOWB when playing); dashed "Create your
    first playlist"; `#libFab` floating Play My Cyren; history shows 5.
  - Home: `.mycard` with `#mycBg` blurred covers + "Made for you"; mood symbols via CSS ::before on `[data-mym]`;
    Jump back in up to 6, one cover each, never repeated; Moods/World/Explore cards; `#pandoraCard` hidden at 5 likes
    or 5 added; `#recentBlock` only while #q is focused and empty (`.sfoc`).
  - Also: the mood-button fix (tap plays My Cyren in that mood); `fillQueue` excludes `st.ex` from every pick (the
    every-12th `rediscover` brought back a song after Make a new one: the flaky 'discovery' check).
  - Kept on purpose: no "..." on names (David's 4.2 rule), 8px chip corners, album-colored small player.
  - Tests updated (libFind before #libQ, USA, `[data-mine] b`, row lines); shots radio-home/sheet/playing.
  - 858 checks, 0 failed, dark and light.
- **Built in 5.3 (build 155):** (1) Fold: the player still scrolled with the right side on shorter
  inner screens: `fitArt0` wide branch guessed 12px under the controls; now measures `G` = player + page bottom
  padding, so the page never scrolls (test '5.1: on the Fold' now runs 4 sizes, This song with a long story, page <= 1px).
  (2) Wave vs Samsung side by side (David's 20:36 video): colors now full strength (`viv`), hills cover the whole
  played part and rise gently from the left, dot bigger (r 9.5) with thicker ring and a halo of the song's color.
- **Built in 5.2 (build 154), unseen on a phone:** the song bar has "Your phone's wave" (David picked it from
  https://claude.ai/artifact/9vt9XSejwcsMMUVmq5AahD): `eqDraw` + `WAVE`/`sm` - three hills in `TINT.c` (second color,
  main, pale shade of main) with white shine where they cross; size grows with the played part and swells slowly
  (`EQ.t`, `EQ.a`); flat when paused (loop runs until flat); still under reduce motion; dot = solid + white ring + glow.
  Not on live radio (no length). Test: 'the logo, and the bar that moves with the song' (hills rise / flat when paused).
  Small player: `#miniBar`, thin bar with the same wave (`eqPaint(cv,k)` draws both; `.mini` padding-bottom 13px).
- 5.0: phone player = the Fold's framed cover (square card, deep shadow, on the glow; `fitArt0` sizes it below
  "Playing from"). Radio names the song on air: native `CyPhonicPlugin.icy` reads the Icy-MetaData note and hangs up
  (SomaFM gives titles, KEXP's mp3 stream sends empty notes); `icyPoll` every 25 s; Like saves the song. Radio lists:
  400 asked, up to 120 kept, own country first, Up next shows them all. Live shows: looked up when a song starts, in
  the ⋯ menu, and an Explore block (`showsWarm`, `SHOWS0`).
- **Built in 5.1 (build 153):** Fold right side scrolls by itself (`fitArt` sizes `.side`, panels
  scroll); radio asks `countrycode=<yours>` first, world only under 20, News drops music-tagged stations, cache `live2`;
  saved live stations (`radioPl` playlist kind 'radio': Library pin/group, Explore `#liveMine`, ⋯ menu, This song);
  **Live shows removed** (David: rather none than few; the archive only has taping-friendly bands). Tests: '5.1: on
  the Fold the right side scrolls', '5.1: save live radio stations', 'live radio and facts about the artist'.
  **Make a new one** (⋯ menu on weekly discovery, Forgotten favorites, daily mixes, Hidden gems; `remix`/`remixable`):
  a fresh set with none of the songs played or lined up (`st.ex`, also skipped by `scoreC` and openStation's first
  pick); weekly also leaves out its earlier artists (`DB.wk.no`, rotates seeds by `n`). Not based on likes. Tested in
  'discovery: weekly'. Before Build: 5.1 in both files,
  whats-new at the top, full suite dark + light.
- 4.9 (build 150): live radio, live shows, Wikidata artist facts, clean-edge cover (replaced by the card in 5.0).
- Unseen on a phone: radio streams and concert recordings actually playing (tests use stand-ins), lock screen for a
  live stream (no length).
- 4.8 (build 148): back arrows on menus from menus, dislike count, gray bar for black-and-white covers, Fold style 10.
- David prefers plain artifact pages (dark, tabs on top) over the Design canvas type. An empty canvas
  "Cyren tablet player: 10 background styles" exists; delete only if he says so.

- **Asked, waiting on David (20 Dec, 11:34 PM PT 19 Dec):** other ways for the Fold's Up next side and Library, page https://claude.ai/artifact/75WTWTh91k5j4i9QJWhc7X. Up next: A smaller like/dislike (no ⋯), B next song as a card with Like / Not for me / Play now + plain numbered list (my pick), C swipe + drag, no buttons. Library: A sections list left + section on right (my pick), B one page of shelves (station opens full screen), C today tidied (lit row, tabs on the right). **David picked Library A (sections list left)** (built in 9.4, see top). Then asked for the player's right side: same page, tab 'Player right side': A/B/C in a box, plus D-H with NO box (he said the panel around the whole right side doesn't flow): D = B unboxed (my pick), E line through time (played/now/next), F lyrics first + small up-next covers, G covers + about + lyrics one scroll, H type only. Waiting for his pick. Nothing built. A stray empty-ish Design canvas 'Cyren: Up next and Library alternatives' was made first; delete only if he says.

## Next 3 tasks
0. David's look at 9.4.2 (build 199): mix/mood covers, per-station skips (new station shows no 'Playing less' from other stations), wrong-recording skips (live/cover/interview) answered. Then 9.4 (build 197): the Fold player's line through time (hold menu, no box), Library sections with icon tiles. Earlier: his look at 9.3 (build 194): the living player background (light and dark, real covers, the bloom every 20-40 s), Mist, Tune tracks, artist rows, Library list + detail on the Fold, Home/Explore tiles, the half-open Fold background. Ask once about the phone's settings line under the player (kept; plan said move it into Tune).
1. David's look at 9.2 (build 192) on the Fold (two panes, full-screen player, Settings/Tune pages, Home rows). Earlier: David's look at 9.1 (build 191) on the Fold: the centered player with Up next sliding in, one-column Home and Library, the sheets, the visible breathing glow; plus from 9.0: the new look on phone and open Fold, the rail on Home, the Up next card, the breathing cover glow, and the HALF-OPEN layout (only ever seen in Playwright). Then the 8.0.2 items: the old waves back on both bars (ask once whether the small player should be a plain line instead); headphones pulled out mid-song pauses (P4, unverified); skip fades; sleep 'End of this song' plays to the end; a two-artist song plays in full; pop-ups above the cover; Settings/Options on the Fold clear of the bottom bars. Not built, need a phone first: P10 (stays paused after a call), P15 (iPhone full songs after unlock).
2. Around 22 Dec: scorecard against the baseline (239 plays: 62% finished, 18% liked, 36% skipped; 8% were a liked song on another station): save David's copy to the scratchpad (KV `s:davealmaguer`, never commit it), `node scripts/scorecard.js <copy> --since=8.0`, tune the sound/feel strengths in `scoreC` from it. Watch 'dreamy' (on half of all songs) if feel learning looks blunt.
3. Each morning: the services check ran clean (Actions, "Check the real services"; an open `services` issue = down) and the nightly listen ran (starts ~8 AM PT, not 3:23). Older unseen items still waiting on David: 7.9 (send a playlist link, Move it to <app>), 7.7 feel stations and reason line, 6.0-6.2 station/settings, 4.7 weekly backup + restore.

## Earlier builds
- Version 4.3, build 141 — https://github.com/cypressreader/cyphonic/releases/download/v141/cyphonic.apk
  (15 Dec, 9:00 AM Pacific). `main` = `claude/next`. Full suite: 717 passed, 0 failed (dark and light).
- Before it: version 4.2, build 140 — https://github.com/cypressreader/cyphonic/releases/download/v140/cyphonic.apk
  (15 Dec, 7:56 AM Pacific). `main` = `claude/next`. Full suite: 709 passed, 0 failed.
- Before it: version 4.1, build 139 — https://github.com/cypressreader/cyphonic/releases/download/v139/cyphonic.apk
  (15 Dec, 7:34 AM Pacific). `main` = `claude/next`. Full suite: 685 passed, 0 failed.
- Before it: version 4.0, build 138 — https://github.com/cypressreader/cyphonic/releases/download/v138/cyphonic.apk
  (15 Dec, 1:15 AM Pacific). `main` = `claude/next`.
- Before it: version 3.9, build 137 — https://github.com/cypressreader/cyphonic/releases/download/v137/cyphonic.apk
  (15 Dec, 12:28 AM Pacific). `main` = `claude/next`. Full suite: 666 passed, 0 failed.
- Before it: version 3.8, build 136 — https://github.com/cypressreader/cyphonic/releases/download/v136/cyphonic.apk
  (14 Dec, 7:17 PM Pacific). `main` = `claude/next`. Full test suite: 621 passed, 0 failed. Before it: 3.7 (135), 3.6 (134).
- **3.5 added:** all 29 expert-review items (list under "In 3.5" below). First 3.5 build (132) failed the energy dial
  test; fixed (`itGot`) and rebuilt as 133.
- **3.4 added:** Library (pins up to 8, groups, sort/filter/search, rename, press-and-hold or ⋯ menu, "Playing from"
  switcher), send a station by link (`/Cyren/#st=...`), lyrics from LRCLIB, sleep timer, wake up to a station
  (Android alarm clock, ramps up over a minute), Home Screen widget, smooth song changes (on by default), same volume for
  every song (off by default, uses AcousticBrainz replay gain), "Your listening" month by month, US spellings.
- Fixed while building: a sheet closed before its opening frame could pop back open (Rename after Enter).

## Building the review (David answered 15 Dec: 59 accepted, 2 denied)

**Progress (15 Dec, late):** all 59 built on `claude/next`, built as 4.7 = v147 (3:21 PM Pacific, 15 Dec). The first try (v146 run) failed on CI: the energy-dial check read one measured song; fixed in the test, `SLOW=4 node tests/run.js` imitates CI's pace.
- Discovery (1-9): My Cyren's first chip is the time of day when history at this hour allows (`nowMood`, `mymList`; `DB.mym` undefined = follow the time); Play the album (`playAlbum`, Apple `lookup?id=<cid>&entity=song`, `it.cid`); three quick skips -> `basics(st)` "Back to basics." with Undo (`QS`; Next after Previous is not a skip); producer / writer names are chips on This song (`creditStation`, MusicBrainz `artist/<id>?inc=recording-rels+work-rels`); a kind of music in search (`TAGS`, `tagHit`, `tagStation`, ListenBrainz `/1/lb-radio/tags`); a country tile opens a sheet: Top songs now or a decade (`worldSheet`, `worldDecade`, MusicBrainz artist search by country + begin year, `st.era`); Other versions (`versionsOf`, looked up 8 s into a song so the More menu can offer it); Artist to artist (Explore tile, `tripSheet`, `tripPath`, a rabbit-hole station with `st.plan`); Forgotten favorites tile (`forgotten()`, 15 or more).
  Album / versions / credits are "side trips" (`sideTrip`): playlist-kind stations `album|versions|credit` with `st.back`; `advance()` returns to that station when they end.
- Engine: weekly automatic backup on Android (`autoBackup`, native `keepBackup` / `lastBackup` in CyPhonicPlugin.java, newest three kept in the app's files folder; Settings > Backup shows "Restore the backup from <date>"); unreadable saved data is copied to `cyphonic.v1.bad` and the backup offered (`BADSTART`, `badStart`); backups leave out `lbt`; `fullNote()` counts full songs of the last 20, sets `DB.ytBad` + `DB.ytPause` (one line on Settings, no YouTube lookups for an hour); YouTube client stamp is the current month, worked out when asked (app and worker).
- `scripts/services-check.js` + `.github/workflows/services-check.yml`: every morning 6:40 AM Pacific (7:40 in summer), opens an issue labeled `services` when a real service is down (GitHub emails it), closes it when all answer. Starts running once it is on `main`. Wikipedia and MusicBrainz are warnings only (they turn shared machines away).
- Web release: `build-apk.yml` moves a `web` branch to the commit after tests pass; `worker/cyren-worker.js` serves `web` (falls back to `main` while `web` does not exist). The worker was deployed after the 4.7 build (Cloudflare script `cyren`, PUT `accounts/<id>/workers/scripts/cyren` with `main_module` metadata, compatibility date 2024-11-01); the `web` branch exists.
- Not checkable here: the Java backup (needs a phone), MusicBrainz-backed features on a real network (stand-ins in tests; the country + decade query was tried live once and returned Elis Regina, Gal Costa, Djavan for Brazil 1970s).

Earlier: 46 of 59 (batches 6-7: Home fills the Fold `.startwide`, times in their own column, five text sizes 13/15/17/20/28, weights 400/600/700, corners 4/8/16, dark pop-up; chips kept 44px tall for tapping, car mode keeps its large type). Left: discovery 1-9, engine 2,3,4,6. Before that 41 (batch 5: one-off stations `st.tmp` + `tmpTidy`, Library shows saved stations first with Show all, moods moved to Home `renderMoods`, switcher search `#swQ` + `swList`); before that 39 (batch 4: car mode station button `#carSt`, Up next More button with Play next / Remove and a grip, two tabs, storage-full test, web asks the browser to keep data); before that 33 (wording batch done: Like / Liked songs everywhere incl. notification and widget, short pop-ups, no switch confirmations, dial names New music / Energy / Range, empty Library is one line, buttons gray until typed via `data-needs`); before that 26 (Your taste batch done too: summary cards, full lists with search/sort/Edit/Undo, `tPg`, `tasteData`, `tList`, `skipFade`) built and tested on `claude/next` (ticked in `review/DECISIONS.md`), NOT built for the phone yet - next version is 4.7 when David says Build. Full suite 728/0 in dark and light after this batch.
- Done: Settings is a short list with a page each (`setPg`, `SETP`, rows `[data-o=setp][data-pg=play|lyrics|look|app|lb|backup|about]`); station settings is the dials plus More / Save as a playlist / Your taste (`stPg`, `#stMore`); the three-dot menu is grouped (This song / This station / Cyren) and holds Sleep timer, Wake up, Settings; artist name opens "Start <artist> radio"; toasts wait for undo; history keeps 3000 and shows 150 at a time; storage-full fallback in `saveNow`.
- Half done: engine-1 (the code is in, its storage-full test is not written), look-7 (search box done; placeholder and spacing not).
- Tests: `gear(page, pg)` opens a Settings page; `openSt(page, 'save')` opens the save page and opens More.
- Next batches, in order: Your taste (taste-1,2,3,5,6,7,8), wording (words-1,2,3,4,6,7,8), flow/look/access leftovers, discovery 1-9, engine 2,3,4,6,7.
- The checklist is `review/DECISIONS.md`: tick each item when built and tested. Work in batches, commit each, full suite before a Build.

### How the review was made
- Eight reviewers (settings, taste lists, discovery ideas, getting around, look, wording, ease of use, under the hood)
  gave 61 recommendations. Raw findings with file:line evidence: `review/out-*.json` (ids on the page are
  `<tab>-<n>`, n = position in the file; `review/skip.json` lists the duplicates left off the page).
- David answers on https://claude.ai/artifact/HKVBiL7btAgmY9XLi5rbtD (Accept / Accept with changes / Deny).
  His answers are in the page's database: `db_list` slug `8426f9d1-d66c-42b6-ae11-a659bb7cceaa`, collection
  `decisions` (doc id = rec id; `choice` yes|change|no, `note`). Build only what he accepted, then wait for "Build".
- Warnings from the discovery research: ListenBrainz `/1/explore/lb-radio` now needs a token (don't use; the older
  `/1/lb-radio/tags` and `/artist` work); MusicBrainz answered 503 on about half the requests (cache, hide on failure).

## Built as 4.6 (v145, 10:44 AM Pacific)
- Sheets cleanup (David, 15 Dec: "Every menu / setting / anything that gives information should look clean, modern
  and organized"): each `.sheet section` is a soft card (`--card`; `--panel` redefined inside so buttons/chips/inputs
  fill), headings 16px/600, subs 14px; Options rows show only icon + name (`#sheet[data-k=options] .opt small` hidden,
  text kept for screen readers); most explanations cut to one line (Settings, station, taste, history, liked, blend,
  pinned, stats); history and liked rows drop the station name. Tour of every sheet: `node tests/run.js --only=tour
  --shots` (LOOK=light too), pictures `tests/shots/tour-*.png`.

## Built as 4.5 (v144, 10:26 AM Pacific)
- How far it roams: five steps (`st.r5`, helper `rng(st)`; old `st.near` 1/2/3 reads as 1/3/5; off-genre weight
  .2/.45/.75 for steps 2/3/4; share links carry `g`). The 4.5 build first failed on a test that lost its wait
  for the first-listen mark (fixed).
- The why-line under the artist is a few words and never repeats the artist (David, 15 Dec: "least writing as
  possible... Less is more"; he approved the table): Started this station, Variety you added, Since you liked X,
  You liked this, An old favorite, A fan favorite, More from them, Deep cut, For fans of X, Close to X,
  Rabbit hole · via X / · stop N, Out this week, #N in Japan, From <playlist>, How you found them. "New to you" is
  gone everywhere (the #nu badge, the Up next pill, the weekly tile); stats say "N new artists this month".

## Built as 4.4 (v142, 15 Dec 9:28 AM Pacific)
- No other music service named in the app (David, 15 Dec: "We don't need to mention Pandora at all or any other music
  player"). The Pandora card is "Start from songs you love"; its sheet, toast, "added by you" labels and the stats row
  are reworded (code names like `DB.pandora` stay). "Saving it for Apple Music" uses the reader's chosen app.
  Kept on purpose: "Open in <chosen app>" (the reader picks it) and the How it works credits (Apple's song search,
  YouTube, LRCLIB), which say where songs and data come from. Full suite 718 passed, 0 failed.
- Fold inner screen / tablet (David, 15 Dec, screenshots + video): "Playing from" clears the status bar
  (`padding-top` at >=680px); the cover may grow to 560px (was 320); room left below the widest cover is spread
  between song, buttons and icon row (`--xg` in the wide branch of `fitArt0`, as `padding-top`); Jump back in is
  4 columns only at >=1100px; long words break at word ends first (`overflow-wrap:break-word`, was `anywhere`,
  which broke names letter by letter). Test '4.4: the Fold inner screen uses its room...'.
- Progress bar takes the cover's two colors again (gradient from `TINT.c` in `eqDraw`; darkened to 40% lightness
  in light mode). It had been plain white; the old test only checked `TINT.c`, now it checks the drawn pixel.
  Dark suite 726 passed, 0 failed.

## In 4.3 (built 15 Dec, build 141, 9:00 AM Pacific) — Player A (David picked it, 15 Dec; page https://claude.ai/artifact/GXRSaqFTMx7UQmiQa2Esar)
- Phone (max-width 679): cover edge to edge from the top (`fitArt0` phone branch sets its height to what the song,
  buttons and icon row leave; spare room on tall screens goes into `--xg` gaps), `#npClose` chevron (goes to `lastV`),
  one-line `#stBtn` over the cover, bottom tabs hidden on the player (`body:has(.app.playing) nav`). Up next / Lyrics /
  About tabs wait below the screen; the `#npUp` icon scrolls to them.
- All sizes: header hidden on the player; `.npbar` icon row (`#lyBtn` lyrics, `#npCar`, `#npOut` speaker in the app,
  `#npUp`); modes moved to the Switch station sheet (`#swModes`, `modesHtml`, `pmClick`); `#nu` hidden, why-line says
  "New to you · reason"; `#openAM` hidden, "Open in <app>" and "Settings" are in the ⋯ menu (`data-o=openam|settings`).
- Lyrics: tap the cover or `#lyBtn` → `#lyv` covers exactly the cover's box (`lyOn`, `lyvRender`, `lyvSync`); tap the
  words to go back. Setting "One line of lyrics under the song" (`DB.ly1`, `#ly1`, fixed 36px). The old `#lyr` card is
  hidden for good (its code still feeds `#ly1`'s fallback text).
- Tests: `gear(page)` opens Settings from ⋯ when the gear is hidden; lyrics test rewritten; 3.9 layout test updated.
  Full suite 717 passed, 0 failed (dark and light).
- Superseded and dropped: the 4.3 lyrics-box test (the box is gone).

## In 4.2 (built 15 Dec, build 140, 7:56 AM Pacific)
- No text is cut off with "..." (David, 15 Dec, screenshot of "Your weekly di..."). Lists, tiles, lyrics, car mode:
  every ellipsis / two-line clamp now wraps (block "4.2: no text is cut off" at the end of `<style>`).
- The station name on the player: David found wrapping it to 3 lines "very cluttered". Now `fitSt` shrinks it from
  17px to 13px to stay on one line (wraps only past that, class `.fw`); the line under it drops to just the energy
  (`#stMode` `data-s`; full wording in `data-f`, which tests read via `modeLine`) since the mode bar shows the rest.
  With the speaker button, the name gets the whole gap between car and speaker (was ~150px, now ~190px at 374 wide).
- Test "4.2: no text is cut off..." (3 screens x normal and very long name, speaker shown). Full suite 709 passed, 0 failed.

## In 4.1 (built 15 Dec, build 139, 7:34 AM Pacific)
- Option A from the "Progress bar" tab: `#outBtn` (speaker) lives in the top bar beside settings (shown only on the player),
  `#openAM` beside the three dots in `.info`; the progress bar has the full row. With the speaker showing, the station
  name sits between the icons (`.playing:has(#outBtn:not([hidden])) #stBtn`).
- The small player is a child of `<nav>` (`bottom:calc(100% + 6px)`); on his phone it floated about 50px above the tabs.
- "New to you" showed twice in Your weekly discovery (badge + reason line); the reason drops the prefix when the badge shows.

## In 4.0 (built 15 Dec, build 138, 1:15 AM Pacific) — the cover-led look, light mode
David picked option B from the look options page (https://claude.ai/artifact/MP5ybMveorJjVrBsgHUb7Z), plus a light mode
with Auto / Light / Dark, button style 1 (soft rectangle) for filters and moods and style 3 (joined bar) for the player's modes.
- Colors are all variables in `:root` and `:root[data-look=light]` (`--bg --panel --line --line2 --ink --soft --acc --on
  --sheet --sw --veil --tb --cool --cv`). `--acc` is green TEXT (darker in light); `--mint` is green FILL with `--on` text.
  `--cv` is the cover's color (`setCv`, set in `artTint`; from the saved station tint at start in `renderHome`).
- The look: `lookPref` (localStorage `cyphonic.look`, absent = auto), `applyLook`, `setLook`; a one-line script in `<head>`
  sets it before first paint. Android: plugin method `look({light})` colors the window and status bar icons and returns
  `night` (the phone's dark mode), which Auto trusts over the web view's own answer.
- The override block is the last thing in `<style>` ("4.0: one look"). Font stayed Inter (the mock used Manrope; not
  bundled, to keep the app small).
- Settings sheet (was "About Cyren") opens with Appearance (`.seg3`, a radiogroup).
- Tests run in dark unless `LOOK=light node tests/run.js`. New test "4.0: the look follows the phone...".
- Not seen on a phone: Auto following the phone, status bar icons turning dark in light mode, cover colors on real covers.

## In 3.9 (built 15 Dec, build 137, 12:28 AM Pacific) — the redesign from the app study
David, 15 Dec: "Add them all in a way all the experts agree, the mini player should have a thumbs down as well. If you
swipe on the miniplayer it should skip back or forward." Study page: https://claude.ai/artifact/AZRK5txmRrMY93tsBKtHLT
- Player: one row `#down #prev #pp #next #up` (labels are `.vh`), `#opts` is the dots beside the title, `#openAM` is the
  arrow button in `.preview` (its hint is `.vh`), `.brand` hidden while `.playing`, `#stBtn` pulled up between the car
  button and the gear on phones. Mode buttons `#modes` (`renderModes`, `PMODES`: adv 20/50/80 + deep switch).
- Tabs in the aside (`#tabs`, `tabGo`, `tabOn`): `#pUp` (Up next), `#pLy` (`renderLy`, replaces the lyrics sheet; `#lyr` and
  a cover tap open it), `#pAb` (`renderAb`: album/year/genre, `#sound` chips moved here, `creditsOf` = MusicBrainz
  recording rels by `tr.r`, `wikiOf` = Wikipedia search, song first then artist; caches `cred`/`wiki`, 90 days, fetched
  only when the tab opens). `fitArt` now keeps the tab row above the nav on one column.
- Home: `renderHome` — `.warm` hides the hero once there is a station or a like; `#myc` My Cyren (the `shuffle` station
  renamed, works from 1 station, `DB.mym` + `MYM` moods set its energy, live if it is playing); `#jbi` Jump back in
  (last 4 of `libAll`, current first). The Shuffle tile left Made for you; Library's button says "Play My Cyren".
- Small player `#mini` (`renderMini`, shown off the player view): `#miniDown #miniUp #miniPP`, tap opens the player,
  pointer swipe 60px+ left = next, right = back. Its `bottom` is set from the nav's height.
- Car mode `#car` (`carOn/carOff`, `#carBtn` in the top bar while a song is on): dialog with focus trap, Escape and
  Android Back close it; screen kept on by the new plugin method `awake` (web: Wake Lock).
- Tesla (David, 15 Dec: no album art, can't drag the bar on the car's screen): `keepAlive` sends `album`; `PlayService`
  sets ALBUM, ALBUM_ARTIST and ART beside ALBUM_ART, and answers fast-forward/rewind (`cyMedia('ff'|'rw')`, 15 s).
  Honest limits: over Bluetooth a phone only sends covers with AVRCP 1.6 (Developer options on the phone), and Bluetooth
  has no "drag to a position" command, so the car's bar may stay display-only. Needs David's car to confirm.
- Asked 15 Dec, answered no for now: AirPlay (Apple gives Android apps no way in) and Google Cast (full songs play in
  YouTube's own player, which can't be handed to a Cast device; only 30-second previews could be).
- Tests: new "3.9: player layout..." (46 checks); mock answers Wikipedia and MusicBrainz. Full suite: 666 passed, 0 failed.

## In 3.8 (built 14 Dec, build 136, 7:17 PM Pacific) — discovery
David asked for discovery ideas 1-7, 9, 10 (mockups: https://claude.ai/artifact/CdQWH6V3LE93BeQMUBYaEr) "in a way all the
experts agree". Full suite 621 passed, 0 failed; new test "discovery: ..." (40 checks, steady over 4 runs). Built as 136.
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
- New in 4.7 (15 Dec): the weekly automatic backup and "Restore the backup from <date>" (Settings > Backup and reset); credits, Other versions and country decades on a real network (MusicBrainz can be slow or busy: each says so and changes nothing).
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
- Built as 4.3 (A + lyrics 1 + 2 as a setting): player cleanup (A full-bleed cover / B big square cover) and lyrics (1 tap cover = full
  words / 2 one line / 3 words on cover / 4 scroll-down card). Page: https://claude.ai/artifact/GXRSaqFTMx7UQmiQa2Esar
  (inspired by his Apple Music shot, 15 Dec). The 4.3 lyrics-box fix on claude/next is not built; the redesign replaces that box.
0. Whatever David reports from 4.3 (real covers edge to edge, the status bar over the cover, lyrics view on the phone, the ⌄ close button) and 4.2 (the station name at the top of the player, wrapped names in lists) and 4.1 (the small player sitting on the tabs, the speaker button in the top bar, Auto look following the phone, status bar icons in light, cover colors on real covers).
1. Whatever David reports from 3.9 on the Fold and in the Tesla (album art, the step buttons, car mode, the small player swipes).
2. If the Tesla still shows no cover: ask whether Spotify shows one there (if not, it is the phone's AVRCP setting).
3. Not planned (said no): offline listening, Android Auto, accounts, an iPhone screen-off mode (it could only play 30-second previews; David, 14 Dec: "no point").

## Dead ends (don't retry)
- YouTube's player endpoint returns LOGIN_REQUIRED from a data center, so loudness comes from AcousticBrainz instead.
- Don't spoof a User-Agent toward YouTube.
- The headless test browser can't stream YouTube or play Apple's previews live; that's the test machine, not the app.

