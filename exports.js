// Notes for editors: CSV, DaVinci Resolve timeline markers (EDL), Avid Media Composer locators; and markers back in
// from a Resolve EDL or a CSV. Pure text in, text out: review.js supplies the notes and the timecodes.
//
// o (the options every writer takes):
//   frameAt(t)   seconds → frame index;  tcAt(frame) → 'HH:MM:SS:FF' with the start timecode added
//   colourOf(a)  'Red', 'Green', … (Resolve's names);  square: the source is a dome master (az/el make sense)
// Resolve and Avid layouts follow third-party converters and a parser, not official specs: round-trip them in the
// real applications before relying on them (README).

const RESOLVE_COLOURS = ['Blue', 'Cyan', 'Green', 'Yellow', 'Red', 'Pink', 'Purple', 'Fuchsia', 'Rose', 'Lavender', 'Sky', 'Mint', 'Lemon', 'Sand', 'Cocoa', 'Cream'];
const AVID = {Red: 'red', Green: 'green', Blue: 'blue', Cyan: 'cyan', Yellow: 'yellow', Pink: 'magenta', Purple: 'magenta', Fuchsia: 'magenta'};

// where on the picture a note is: the middle of its marks in frame UV, and for a dome master its azimuth (from the
// front, + to the audience's right) and elevation above the rim (README, "Mark points")
export function where(a, square) {
  const pts = a.marks.flatMap(m => m.points);
  if (!pts.length) return null;
  const u = pts.reduce((s, p) => s + p[0], 0) / pts.length, v = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  if (!square) return {u, v};
  const r = Math.hypot(u - 0.5, v - 0.5);
  return {u, v, az: Math.atan2(u - 0.5, v - 0.5) * 180 / Math.PI, el: 90 * (1 - 2 * r)};
}
export function whereWords(w) {
  if (!w || w.az == null) return '';
  const az = w.az, side = w.el > 60 ? 'zenith' : Math.abs(az) < 30 ? 'front' : Math.abs(az) > 120 ? 'behind' : az > 0 ? 'right' : 'left';
  return `[${side}, az ${az.toFixed(0)}° el ${w.el.toFixed(0)}°]`;
}
export const authorColour = (name, hashOf) => RESOLVE_COLOURS[parseInt(hashOf(name || '?'), 16) % RESOLVE_COLOURS.length];

const oneLine = s => String(s ?? '').replace(/[\r\n|]+/g, ' ').replace(/\s+/g, ' ').trim();
const csvCell = s => /[",\n\r]/.test(String(s)) ? '"' + String(s).replace(/"/g, '""') + '"' : String(s);

// ------------------------------------------------------------------ CSV: a row per note
export function toCSV(notes, o) {
  const head = ['Timecode In', 'Timecode Out', 'Frame', 'Name', 'Comment', 'Replies', 'Colour', 'Status', 'Author', 'Created', 'U', 'V', 'Azimuth', 'Elevation'];
  const rows = notes.map(a => {
    const fi = o.frameAt(a.start), fo = o.frameAt(a.end) + 1, w = where(a, o.square), text = a.comments[0]?.text || '';
    return [o.tcAt(fi), o.tcAt(fo), o.frameAt(a.time), oneLine(text).slice(0, 60), text,
      a.comments.slice(1).map(c => `${c.author}: ${c.text}`).join('\n'), o.colourOf(a), a.resolved ? 'resolved' : 'open', a.author || '', a.created || '',
      w ? w.u.toFixed(4) : '', w ? w.v.toFixed(4) : '', w?.az != null ? w.az.toFixed(1) : '', w?.el != null ? w.el.toFixed(1) : ''];
  });
  return [head, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

// ------------------------------------------------------------------ DaVinci Resolve: Timelines › Import › Timeline
// Markers from EDL. Two lines per marker: the event (record in and out one frame apart), then colour, name, duration.
export function toEDL(notes, o) {
  const lines = [`TITLE: ${oneLine(o.title).slice(0, 60)} notes`, 'FCM: NON-DROP FRAME', ''];
  notes.forEach((a, i) => {
    const fi = o.frameAt(a.start), d = Math.max(1, o.frameAt(a.end) - fi + 1), tin = o.tcAt(fi), tout = o.tcAt(fi + 1);
    const text = oneLine([whereWords(where(a, o.square)), a.comments[0]?.text || '(no comment)', a.author && `(${a.author})`].filter(Boolean).join(' '));
    lines.push(`${String(i + 1).padStart(3, '0')}  001      V     C        ${tin} ${tout} ${tin} ${tout}  `,
      ` |C:ResolveColor${o.colourOf(a)} |M:${text.slice(0, 250)} |D:${d}`, '');
  });
  return lines.join('\n');
}

// ------------------------------------------------------------------ Avid Media Composer locators: tab-separated
// user, timecode, track, colour, comment; Unix line ends
export function toAvid(notes, o) {
  return notes.map(a => [oneLine(a.author || 'review').replace(/\t/g, ' '), o.tcAt(o.frameAt(a.start)), 'V1', AVID[o.colourOf(a)] || 'red',
    oneLine([whereWords(where(a, o.square)), a.comments[0]?.text || ''].filter(Boolean).join(' ')).replace(/\t/g, ' ')].join('\t')).join('\n') + '\n';
}

// ------------------------------------------------------------------ markers back in, as notes (no marks)
// o: {tcToFrame('HH:MM:SS:FF') → frame on the timeline (start timecode taken off), fps}. Each → {frame, frames, text,
// author, colour}; review.js makes notes of them.
export function fromEDL(txt, o) {
  const out = [], lines = txt.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*\d+\s+\S+\s+\S+\s+\S+\s+(\d\d:\d\d:\d\d[:;]\d\d)\s+(\d\d:\d\d:\d\d[:;]\d\d)\s+(\d\d:\d\d:\d\d[:;]\d\d)\s+(\d\d:\d\d:\d\d[:;]\d\d)/.exec(lines[i]);
    if (!m) continue;
    const meta = lines[i + 1] || '';
    const field = k => (new RegExp('\\|' + k + ':([^|]*)').exec(meta)?.[1] || '').trim();
    // (our own EDLs end the name with "(author)": take it back)
    const name = field('M'), by = /^(.*?)\s*\(([^()]+)\)$/.exec(name);
    out.push({frame: o.tcToFrame(m[3]), frames: Math.max(1, +field('D') || 1), text: by ? by[1] : name, colour: field('C').replace(/^ResolveColor/, ''), author: by ? by[2] : ''});
  }
  return out;
}
function parseCSV(txt) {
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < txt.length; i++) {
    const ch = txt[i];
    if (q) { if (ch === '"' && txt[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && txt[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(c => c.trim()));
}
export function fromCSV(txt, o) {
  const [head, ...rows] = parseCSV(txt.replace(/^\uFEFF/, ''));
  if (!head) return [];
  const col = (...names) => head.findIndex(h => names.includes(h.trim().toLowerCase()));
  const cin = col('timecode in', 'timecode', 'record in', 'tc in', 'in'), cout = col('timecode out', 'tc out', 'out'),
    ctext = col('comment', 'notes', 'note', 'description'), cname = col('name', 'marker name'), cauth = col('author', 'user', 'commenter'), ccol = col('colour', 'color');
  if (cin < 0) return [];
  return rows.map(r => {
    const f = o.tcToFrame(r[cin] || '');
    if (f == null) return null;
    const fo = cout >= 0 ? o.tcToFrame(r[cout] || '') : null;
    return {frame: f, frames: fo != null && fo > f ? fo - f : 1, text: (ctext >= 0 && r[ctext]) || (cname >= 0 && r[cname]) || '',
      author: cauth >= 0 ? r[cauth] || '' : '', colour: ccol >= 0 ? r[ccol] || '' : ''};
  }).filter(Boolean);
}
