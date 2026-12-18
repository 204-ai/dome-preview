# Dome preview

A small web viewer for fulldome films, seen from a seat in a Horizon 18 dome: an 18 m dome tilted 15° toward
the front, 180° coverage, ten rows on a 20° rake. It opens in row 8, centre, looking ahead with the head
tipped up 24°. Drag (or swipe) to look around, scroll or pinch to zoom, use the arrow keys to look and
W A S D to walk along the rows. **Guides** (button or G, on by default) draw the
dome's rim, rings 30° and 60° above it, the meridian through the front, the zenith, a FRONT wedge on the rim and,
under the rim, a dim room with the raked rows. With guides off the picture is exactly the seat-view projection.

Plain static files with no build step. GitHub Pages serves them from `main`.

- `index.html`, `viewer.css`, `viewer.js`: the page, the controls and the player (a film can be several
  consecutive video files played as one timeline)
- `dome.js`: the projection, one fragment shader. Each screen pixel's ray from the eye meets the tilted dome
  shell; that point's direction from the dome's centre picks the master pixel.
- `venue.js`: the theatre's geometry and the seat presets
- `films.json`: the catalog
- `tools/encode.sh`: turns a dome master into the web copy

## Links

- `…/#<film-id>` opens a film from the catalog; `…/#<film-id>?t=95` starts at 1:35. The **Link** button copies
  a link to the current moment. Add `&guides=0` (or `&guides=1`) to set the guides for whoever opens the link.
- `…/?src=<video-url>` plays any video URL. The server must send CORS headers, otherwise WebGL can't draw it.
  Add `&tilt=<degrees>` for a dome other than 15°.
- **Open file…** (or drag a file onto the page) plays a master from your own disk. Nothing is uploaded.

## Masters

Square, equidistant (angular) fisheye, zenith in the centre, the front of the dome at the bottom of the frame
(the IMERSA convention). Browsers seldom decode 4096² H.264, so the web copies are 2048².

## Add a film

1. From the repository root:

   ```sh
   tools/encode.sh /path/to/master.mov <film-id> [size=2048] [video-kbit=6800] [poster-seconds]
   ```

   This writes `films/<film-id>/<film-id>-NN.mp4` and `poster.jpg`. The film is cut into equal segments of at
   most 75 s, so each file stays under GitHub's 100 MB limit. The video is two-pass H.264 High at 5.1 with
   BT.709 tags. Each segment carries AAC stereo sound cut from the master at the same frame, which keeps sound
   in sync across the hand-overs. The script refuses a segment over 95 MB. At 6800 kbit/s a minute costs about
   52 MB, and the whole site must stay under 1 GB, so lower the bitrate for long films or remove old ones.
2. Paste the `duration` and `segments` it prints into a new entry in `films.json`:

   ```json
   {
     "id": "my-film",
     "title": "My film",
     "description": "One line.",
     "tiltDegrees": 15,
     "poster": "films/my-film/poster.jpg",
     "duration": 70.0,
     "segments": [{"src": "films/my-film/my-film-00.mp4", "start": 0.0, "duration": 70.0}]
   }
   ```

   A single file can go in `"src"` instead of `"segments"`. An optional `"seat": {"row": 8, "x": 0}` changes
   the starting seat (`x` is metres right of the centre aisle line, `"centre": true` puts the eye at the dome's
   centre).
3. Commit and push. Pages redeploys within a minute or two.

The script uses ffmpeg at `nice -n 10` with 8 threads (`THREADS=…` changes that) and decodes with
VideoToolbox, so it expects macOS.
