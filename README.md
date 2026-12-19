# Dome preview

A small web viewer for fulldome films, seen from a seat in a Horizon 18 dome: an 18 m dome tilted 15° toward
the front, 180° coverage, ten rows on a 20° rake. It opens in row 8, centre, looking ahead with the head
tipped up 24°. Drag (or swipe) to look around, scroll or pinch to zoom, use the arrow keys to look and
W A S D to walk along the rows. **Guides** (button or G, off by default) draw the
dome's rim, rings 30° and 60° above it, the meridian through the front, the zenith, a FRONT wedge on the rim and,
under the rim, a dim room with the raked rows. With guides off the picture is exactly the seat-view projection.

**Lens** (the menu, or E): how the view is laid onto your flat screen. The dome mapping is the same in all three;
only the screen's projection changes. An eye sees about 60° sharply and about 180° in all; a flat screen shows a
slice of that and must choose between straight lines and kept shapes:

- *natural* (the default): stereographic (`drift-seat-view.py --lens 0.5`), 90° across. Shapes stay round everywhere:
  at the side edges things are drawn 1.17× larger than at the centre, equally in both directions.
- *wide*: stereographic, 140° across (as the share copies, 136°): most of the dome at once, edges 1.5× larger.
- *rectilinear*: 110° across, the earlier default: a wide-angle photo. Straight lines stay straight, but at the side
  edges things are 3× longer toward the edge and 1.7× along it, so circles become ovals and the picture softens.

**Stats** (button or Q) shows the frame rates, dropped frames, the
canvas and source sizes, the segment playing and how many master pixels one screen pixel spans at the centre and
at the edge (under 1: magnified, softer), and the lens's stretch at the side edge.

**Hide UI** (the button, H or \`; `&ui=0` in a link) leaves only the picture (and the guides, if on) for showing
the film; the cursor hides when the mouse rests. H, \` or Esc, a tap, or a long press brings the controls back.

**Flat** (the button, or V) turns the dome off: the video is shown as a normal player shows it, letterboxed, with
zoom (wheel, pinch, + −) and pan (drag, ↑ ↓), and every review feature works the same. A video that is not square
opens flat; a square one (a dome master) opens as a dome. `&view=flat` or `&view=dome` in a link, or the button,
overrides that for the film. In flat, G cycles frame guides: 2.39, 1.85, 16:9, 9:16, 4:5 and 1:1 masks with action
(90%) and title (80%) safe areas. In the dome, the **map** (Shift+M) shows the whole master as a disc with where you
look and the notes on the frame; click it to look there.

**Compare** opens a second version from the device (B) and keeps it in step with A (an offset in seconds if the cuts
start differently): B switches between them, **wipe** shows B right of a draggable handle, **side by side** halves
the screen. Same view, same zoom; the notes stay with A.

**?** (or the keyboard button) lists every shortcut. Playback: space, J K L shuttle (again for 2×, 4×, 8×), `,` `.`
one frame, Shift+← → ten frames (← → one frame in flat), Home/End, `\` loop (the selected note's range, else the
film), and a speed menu (0.25× to 2×).

**The clock** shows SMPTE timecode (non-drop, from the film's start timecode, set in Export), frames or seconds;
click it to switch. **Frame rate**, first found of: the catalog's `fps` or `&fps=` in a `?src=` link, the rate set in
the notes panel's Export options (kept with the notes), the file's own header (MP4/MOV: the video track's `mdhd`
timescale over its commonest `stts` sample delta, read from the file with no upload), measured while it plays
(`requestVideoFrameCallback`, snapped to 23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60), else 30. Stats shows which.

Plain static files with no build step. GitHub Pages serves them from `main`.

- `index.html`, `viewer.css`, `viewer.js`: the page, the controls and the player (a film can be several
  consecutive video files played as one timeline)
- `dome.js`: the projection, one fragment shader. Each screen pixel's ray from the eye meets the tilted dome
  shell; that point's direction from the dome's centre picks the master pixel.
- `venue.js`: the theatre's geometry and the seat presets
- `review.js`: review mode (notes, marks, the notes list, export and import)
- `media.js`: which video this is (its fingerprint, below) and its frame rate from the file's header
- `exports.js`: notes as CSV, Resolve marker EDL and Avid locators, and markers read back in
- `films.json`: the catalog
- `tools/encode.sh`: turns a dome master into the web copy

## Links

- `…/#<film-id>` opens a film from the catalog; `…/#<film-id>?t=95` starts at 1:35. The **Link** button copies
  a link to the current moment. Add `&guides=0` (or `&guides=1`) to set the guides for whoever opens the link,
  `&lens=wide` (or `natural`, `rect`) for the lens, `&ui=0` to open with the controls hidden, `&stats=1` for the stats (`&dither=0` turns off the shader's ±1-code dither,
  for comparisons).
- `…/?src=<video-url>` plays any video URL. The server must send CORS headers, otherwise WebGL can't draw it.
  Add `&tilt=<degrees>` for a dome other than 15°.
- **Open file…** (or drag a file onto the page) plays a master from your own disk. Nothing is uploaded.
- `&view=flat|dome` picks the mode. `#<film-id>?notes=…` (Export › Copy share link) carries notes, deflated, in the
  fragment, which never reaches a server; whoever opens it is offered them as an import once the video is open (for
  a file from a device: once they open it). Over 8 KB the link is refused: send the JSON instead.

## Masters

Square, equidistant (angular) fisheye, zenith in the centre, the front of the dome at the bottom of the frame
(the IMERSA convention). The web copies are 2048² HEVC Main10 (10-bit): at the size of an 8-bit H.264 copy they
keep smoother gradients and the faint detail in the dark. Chrome, Edge and Safari play them; Firefox can't, and
the page says so ("This preview needs Chrome, Edge or Safari").

## Watch a film

**Films never go in this repository.** It is public and so is its Pages site: anything committed here can be
downloaded by anyone. (The Drift's web copy was committed here on 2026-12-18 by mistake and taken out the same
day.) The viewer is public; the films are not. To watch one:

- **Open a file…** in the film menu plays a dome master (or its web copy) from the viewer's own device. Nothing
  is uploaded.
- `?src=<url>` plays a film from a URL, e.g. a private host behind a login. Add `&tilt=<degrees>` for a dome other
  than 15°.

`films.json` stays an empty list. `tools/encode.sh` still makes the web copy:

```sh
tools/encode.sh [--h264] /path/to/master.mov <film-id> [size=2048] [video-kbit] [poster-seconds]
```

It writes `films/<film-id>/<film-id>-NN.mp4` and `poster.jpg` into `films/`, which is gitignored. The film is cut
into equal segments of at most 75 s. The video is HEVC Main10 at CRF 20 with a VBV ceiling (`video-kbit`, default
9000), a keyframe every second and BT.709 tags; each segment carries AAC stereo sound cut from the master at the
same frame. `--h264` makes the earlier copy instead (two-pass H.264 at `video-kbit`, default 6800), which every
browser plays. Host the copy privately; never commit it here.

The script uses ffmpeg at `nice -n 10` with 8 threads (`THREADS=…` changes that) and decodes with
VideoToolbox, so it expects macOS.

## Review mode: notes on frames

**Review** (or C) pauses the film and opens the tools and the notes list. Tools (keys 1–8): look, select, pen, arrow,
rectangle, ellipse, text, pin. Each drawing starts a note on the current frame, or adds to the selected note when it is
on the same frame. A pin marks a point without drawing and opens the comment. **+** (N) adds a note without marks.
Select (2) moves a mark, Shift-drag moves the whole note's marks; Delete removes a mark; ⌘Z / ⇧⌘Z undo and redo.

Every note has a range: the time its marks show. On the scrub bar each note is a dot at its frame and a bar over its
range, in its author's colour. Drag the dot or the bar to move the note (the range comes along), drag either end of
the bar to change the range, frame by frame, with the time shown while dragging. I and O set the selected note's
start and end to the current frame (Shift+I / O go there); the card has presets (this frame, ±0.5 s, ±2 s) and Hold
to here. "Marks while playing" off hides them unless paused. Typing in a comment pauses the film.

**Reviewing as …** at the top of the notes is the name on your notes, kept in the browser. A first note without a
name asks for it there (the note is kept and signed once it is given); a new name offers to re-sign your earlier
notes. Each reviewer gets a colour from their name and can give a **verdict** for this version (approved, changes
requested, commented). The list filters by open/resolved and by author, searches text (#tags too), sorts by time or
newest, and counts.

Notes are saved in the browser (localStorage) under the film's id and `version`: the catalog's, else a hash of the
film's files, and for a file from the device the first 12 hex of its fingerprint (notes saved under the older
name|size|date key are found and moved). A new cut starts with an empty list.

**Import** merges notes files by note id (comments merge too), so files from several reviewers collect into one list.
It also reads a Resolve marker EDL or a marker CSV (columns "Timecode In", optional "Timecode Out", "Comment" or
"Name", "Author", "Colour"): each marker becomes a note without marks, at its timecode less the start timecode.
Notes for another video ask first, naming both videos: **Previous cut** brings them in as last round's notes, each
with Fixed here / Still open buttons and a badge; **Import anyway** keeps a red banner up while they are here.

**Export** (options: start timecode, frame rate, open notes only, Resolve colours by status or by author):

- *Notes (JSON)*: the notes file below; "pictures in JSON" adds each note's thumbnail
- *CSV*: a row per note: timecode in and out (out exclusive), frame, name, comment, replies, colour, status, author,
  created, U V of the marks' centre, and for a dome master azimuth and elevation
- *Resolve markers (EDL)*: for DaVinci Resolve's Timelines › Import › Timeline Markers from EDL; each note an event
  at its start with `|C:ResolveColor… |M:text (author) |D:frames`
- *Avid locators (TXT)*: tab-separated user, timecode, V1, colour, text
- *Print / PDF*: a report (thumbnail, range, author, status, comments) through the browser's print dialog
- *Copy share link*, *Marks as PNG* (the selected note's marks, transparent, at the source's size, to lay over the
  master), *Snapshot (PNG)* (the screen with its marks)

**Untested in the editors:** the EDL and Avid layouts follow third-party converters, not vendor specs. They round-trip
through this viewer's own importer, but have not been imported into Resolve or Media Composer yet; check there before
relying on them.

### Which video: the fingerprint

The notes keep the video they were made on: `{name, size, duration, width, height, fps, sha256, hashed}`. `sha256` is
SHA-256 over the decimal byte size and a newline, then the first 4 MiB and the last 4 MiB of the file (the whole file
when it is 8 MiB or less), read locally (a `?src=` URL: by HTTP range requests where the server allows them). It takes
milliseconds whatever the size (6.9 ms on a 4.3 GB .mov). Two videos are the same when their hashes match; without
a hash, by size, duration and resolution. When they differ a red banner says so, naming both, until dismissed; the
notes stay usable. Files from before the fingerprint import quietly ("No video identity stored in that file").

### The notes file (schema 2)

One note per line; defaults (not resolved, not hidden, no edits) are left out; points are one flat list, rounded to
1/10000 (0.4 px on a 4096 px master); outlines are simplified to within half a screen pixel. Two notes with a stroke
each are about 2 KB (schema 1: 14 KB with thumbnails, as each note carried a JPEG and every number its own line).

```js
{"schema": 2, "film": "the-drift", "title": "The Drift", "version": "3366e24", "fps": 30, "startTC": "01:00:00:00",
 "exported": "…", "video": {"name": "…", "size": 0, "duration": 0, "width": 4096, "height": 4096, "fps": 30, "sha256": "…",
   "hashed": "size + first and last 4 MiB"},
 "verdicts": {"Flo": {"verdict": "changes", "at": "…"}},           // approved | changes | commented
 "alsoFrom": [ … ],                                                // videos of notes imported anyway
 "annotations": [
{"id": "…", "frame": 18000, "time": 600.0167,                      // frame = floor(time · fps); times at frame centres
 "start": 599.5167, "end": 600.5167,                               // the range the marks show
 "view": {"yaw": 0, "pitch": 24, "fov": 90, "lens": 0.5, "tilt": 15, "seat": {"row": 8, "x": 0}},
                                                                   // or flat: {"mode": "flat", "zoom": 1, "cx": 0.5, "cy": 0.5}
 "marks": [{"type": "pen|arrow|rect|ellipse|text|pin", "color": "#ff4d4d", "width": 4, "text": "…", "size": 20,
   "uv": [u0, v0, u1, v1, …]}],
 "comments": [{"id": "…", "author": "…", "text": "…", "created": "…", "edited": "…"}],
 "created": "…", "updated": "…", "resolved": true, "hidden": true,  // only when not the defaults
 "prev": {"from": "…", "sha256": "…", "state": "fixed|open"},       // carried over from a previous cut
 "thumb": "data:image/jpeg;base64,…"}                               // only with "pictures in JSON"
]}
```

Schema 1 files (`window`/`holdUntil`, `points: [[u, v], …]`, view with `eye` and `guides`) still import.
**Mark points are frame UV**, independent of seat and view: `u, v` in [0, 1] across the frame (in flat the same,
for any aspect), `v` down,
the dome's front at the bottom; on an S² master the point is pixel `(u·S, v·S)`. Shapes are stored as points along
their outline (about every 6 screen px), an arrow as its shaft (the head is drawn at the last point), text as one
point at the left end of its baseline. In dome terms, with `r = hypot(u − ½, v − ½)`:

- elevation above the spring line `el = 90° · (1 − 2r)` (negative: below the rim, in the room, off the master)
- azimuth from the front toward the audience's right `az = atan2(u − ½, v − ½)`
- the direction from the dome's centre is `cos el · (sin az · right + cos az · front) + sin el · axis`, where for a dome
  tilted `tilt` toward the front `axis = (0, sin tilt, cos tilt)`, `front = (0, cos tilt, −sin tilt)`,
  `right = (1, 0, 0)`.

To draw a note on a dome frame, draw each mark's points at `(u·S, v·S)` on the master.
