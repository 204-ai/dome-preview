# Dome preview

A small web viewer for fulldome films, seen from a seat in a Horizon 18 dome: an 18 m dome tilted 15° toward
the front, 180° coverage, ten rows on a 20° rake. It opens in row 8, centre, looking ahead with the head
tipped up 24°. Drag (or swipe) to look around, scroll or pinch to zoom, use the arrow keys to look and
W A S D to walk along the rows. **Guides** (button or G, off by default) draw the
dome's rim, rings 30° and 60° above it, the meridian through the front, the zenith, a FRONT wedge on the rim and,
under the rim, a dim room with the raked rows. With guides off the picture is exactly the seat-view projection.

**Lens** (the menu, or K): how the view is laid onto your flat screen. The dome mapping is the same in all three;
only the screen's projection changes. An eye sees about 60° sharply and about 180° in all; a flat screen shows a
slice of that and must choose between straight lines and kept shapes:

- *natural* (the default): stereographic (`drift-seat-view.py --lens 0.5`), 90° across. Shapes stay round everywhere:
  at the side edges things are drawn 1.17× larger than at the centre, equally in both directions.
- *wide*: stereographic, 140° across (as the share copies, 136°): most of the dome at once, edges 1.5× larger.
- *rectilinear*: 110° across, the earlier default: a wide-angle photo. Straight lines stay straight, but at the side
  edges things are 3× longer toward the edge and 1.7× along it, so circles become ovals and the picture softens.

**Stats** (button or I) shows the frame rates, dropped frames, the
canvas and source sizes, the segment playing and how many master pixels one screen pixel spans at the centre and
at the edge (under 1: magnified, softer), and the lens's stretch at the side edge.

**Hide UI** (the button, H or \`; `&ui=0` in a link) leaves only the picture (and the guides, if on) for showing
the film; the cursor hides when the mouse rests. H, \` or Esc, a tap, or a long press brings the controls back.

Plain static files with no build step. GitHub Pages serves them from `main`.

- `index.html`, `viewer.css`, `viewer.js`: the page, the controls and the player (a film can be several
  consecutive video files played as one timeline)
- `dome.js`: the projection, one fragment shader. Each screen pixel's ray from the eye meets the tilted dome
  shell; that point's direction from the dome's centre picks the master pixel.
- `venue.js`: the theatre's geometry and the seat presets
- `review.js`: review mode (notes, marks, the notes list, export and import)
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

## Masters

Square, equidistant (angular) fisheye, zenith in the centre, the front of the dome at the bottom of the frame
(the IMERSA convention). The web copies are 2048² HEVC Main10 (10-bit): at the size of an 8-bit H.264 copy they
keep smoother gradients and the faint detail in the dark. Chrome, Edge and Safari play them; Firefox can't, and
the page says so ("This preview needs Chrome, Edge or Safari").

## Add a film

1. From the repository root:

   ```sh
   tools/encode.sh [--h264] /path/to/master.mov <film-id> [size=2048] [video-kbit] [poster-seconds]
   ```

   This writes `films/<film-id>/<film-id>-NN.mp4` and `poster.jpg`. The film is cut into equal segments of at
   most 75 s, so each file stays under GitHub's 100 MB limit. The video is HEVC Main10 at CRF 20 with a VBV
   ceiling (`video-kbit`, default 9000: at most about 80 MB per 70 s), a keyframe every second and BT.709 tags.
   Each segment carries AAC stereo sound cut from the master at the same frame, which keeps sound in sync
   across the hand-overs. The script refuses a segment over 95 MB. The 12:50 Drift came to about 700 MB; the
   whole site must stay under 1 GB, so remove old films for long new ones. `--h264` makes the earlier copy
   instead (two-pass H.264 at `video-kbit`, default 6800), which every browser plays.
2. Paste the `duration` and `segments` it prints into a new entry in `films.json`:

   ```json
   {
     "id": "my-film",
     "title": "My film",
     "description": "One line.",
     "tiltDegrees": 15,
     "poster": "films/my-film/poster.jpg",
     "codecs": "hvc1.2.4.L150.B0",
     "duration": 70.0,
     "segments": [{"src": "films/my-film/my-film-00.mp4", "start": 0.0, "duration": 70.0}]
   }
   ```

   `"codecs"` lets the page tell browsers that can't play the copy (leave it out for `--h264` copies). A single
   file can go in `"src"` instead of `"segments"`. An optional `"seat": {"row": 8, "x": 0}` changes
   the starting seat (`x` is metres right of the centre aisle line, `"centre": true` puts the eye at the dome's
   centre).
3. Commit and push. Pages redeploys within a minute or two.

The script uses ffmpeg at `nice -n 10` with 8 threads (`THREADS=…` changes that) and decodes with
VideoToolbox, so it expects macOS.

## Review mode: notes on frames

**Review** (or C) pauses the film and opens the tools and the notes list. Draw on the picture with the pen, arrow,
rectangle, ellipse or text tool (keys 1–7: look, select, pen, arrow, rectangle, ellipse, text); each drawing
starts a note on the current frame, or adds to the selected note when it is on the same frame. **+** (N) adds a
note without marks, about whatever is in view. Every note has a comment, replies, resolve, hide, delete, how long
its marks show (this frame, ±0.5 s, ±2 s, or held up to a later time), and a thumbnail. Click a note (or its dot on
the scrub bar) to jump to its frame with its seat and view. Select (2) moves a mark; Delete removes it;
⌘Z / ⇧⌘Z undo and redo; `,` and `.` step a frame. The name asked for once is kept in the browser.

Notes are saved in the browser (localStorage) under the film's id and `version` (from `films.json`, otherwise a
hash of the film's files), so a new cut starts with an empty list. **Export** saves them as
`<film>_<version>_notes.json`; **Import** merges such files by note id (comments merge by id too), so files from
several reviewers can be collected into one list.

### The notes file (schema 1)

```js
{
  "schema": 1, "film": "the-drift", "title": "The Drift", "version": "3366e24", "fps": 30,
  "exported": "2026-12-18T16:00:00.000Z", "authors": ["…"],
  "annotations": [{
    "id": "…", "frame": 18000, "time": 600.0,          // frame = floor(time · fps)
    "window": 0.5, "holdUntil": null,                    // marks show within ±window s, or from time to holdUntil
    "view": {                                            // how the reviewer was looking when they made the note
      "yaw": 0, "pitch": 24, "fov": 110,                 // degrees; yaw 0 = the dome's front, + to the right;
                                                         // fov across the longer side of their screen
      "lens": 1,                                         // 1 flat (rectilinear), 0.5 curved (stereographic)
      "tilt": 15, "guides": true,
      "seat": {"row": 8, "x": 0},                        // or {"centre": true}; x = metres right of the centre line
      "eye": [0, -5.9, 4.112]                            // metres: x right, y forward, z up from the floor under the
    },                                                   // dome's centre
    "marks": [{
      "id": "…", "type": "pen|arrow|rect|ellipse|text", "color": "#ff4d4d", "width": 4,   // width in screen px
      "text": "…", "size": 20,                           // text only
      "points": [[u, v], …]                              // master UV (below)
    }],
    "comments": [{"id": "…", "author": "…", "text": "…", "created": "ISO time", "edited": "ISO time"}],
    "author": "…", "created": "…", "updated": "…", "resolved": false, "hidden": false,
    "thumb": "data:image/jpeg;base64,…"                  // 160 px wide snapshot of the view with the marks
  }]
}
```

**Mark points are master UV**, independent of seat and view: `u, v` in [0, 1] across the square master, `v` down,
the dome's front at the bottom; on an S² master the point is pixel `(u·S, v·S)`. Shapes are stored as points along
their outline (about every 6 screen px), an arrow as its shaft (the head is drawn at the last point), text as one
point at the left end of its baseline. In dome terms, with `r = hypot(u − ½, v − ½)`:

- elevation above the spring line `el = 90° · (1 − 2r)` (negative: below the rim, in the room, off the master)
- azimuth from the front toward the audience's right `az = atan2(u − ½, v − ½)`
- the direction from the dome's centre is `cos el · (sin az · right + cos az · front) + sin el · axis`, where for a dome
  tilted `tilt` toward the front `axis = (0, sin tilt, cos tilt)`, `front = (0, cos tilt, −sin tilt)`,
  `right = (1, 0, 0)`.

To draw a note on a dome frame, draw each mark's points at `(u·S, v·S)` on the master.
