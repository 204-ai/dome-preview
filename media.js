// What the video is: its fingerprint (which video the notes belong to) and its frame rate, read from the file's own
// bytes: a file from this device, or a URL whose server answers byte ranges. Nothing leaves the browser.

// ------------------------------------------------------------------ reading bytes
// a reader: {size, read(start, length) → ArrayBuffer}; null when the bytes can't be read piecewise
export function fileReader(file) {
  return {size: file.size, read: (a, n) => file.slice(a, Math.min(file.size, a + n)).arrayBuffer()};
}
export async function urlReader(url) {
  const get = async (a, n) => {
    const r = await fetch(url, {headers: {Range: `bytes=${a}-${a + n - 1}`}});
    if (r.status !== 206) { r.body?.cancel(); throw new Error('no byte ranges'); }
    return r;
  };
  try {
    const first = await get(0, 1);
    const size = +(first.headers.get('content-range') || '').split('/')[1];
    await first.arrayBuffer();
    if (!(size > 0)) return null;
    return {size, read: async (a, n) => (await get(a, Math.min(n, size - a))).arrayBuffer()};
  } catch { return null; }
}

// ------------------------------------------------------------------ the fingerprint
// SHA-256 over the size in bytes as decimal text and a newline, then the first 4 MiB, then the last 4 MiB (the whole
// file when it is 8 MiB or less): about 8 MiB read whatever the file's size, so a 4 GB master takes as long as a small
// one (a few ms). The same in a shell (s = the size in bytes):
//   { printf '%d\n' $s; head -c 4194304 f; tail -c +$(( (s > 8388608 ? s - 4194304 : 4194304) + 1 )) f; } | shasum -a 256
// Name, size, duration, size in pixels and frame rate are kept beside it: the fallback where the bytes can't be read
// (a server without byte ranges) or hashed (no crypto.subtle: pages not served over https or from localhost).
const SAMPLE = 4 << 20;
export async function videoIdentity(film, video, duration, reader) {
  const id = {name: film.file?.name || film.title || film.id, duration: isFinite(duration) ? +duration.toFixed(3) : null,
    width: video.videoWidth || null, height: video.videoHeight || null};
  if (!reader) return id;
  id.size = reader.size;
  const fps = await containerFps(reader).catch(() => null);
  if (fps) id.fps = fps;
  if (!globalThis.crypto?.subtle) return id;
  const parts = [new TextEncoder().encode(reader.size + '\n'), await reader.read(0, Math.min(reader.size, SAMPLE))];
  if (reader.size > SAMPLE) { const a = Math.max(SAMPLE, reader.size - SAMPLE); parts.push(await reader.read(a, reader.size - a)); }
  id.sha256 = [...new Uint8Array(await crypto.subtle.digest('SHA-256', await new Blob(parts).arrayBuffer()))]
    .map(b => b.toString(16).padStart(2, '0')).join('');
  id.hashed = 'size + first and last 4 MiB';
  return id;
}
// true: the same video; false: another one; null: can't tell
export function sameVideo(a, b) {
  if (!a || !b) return null;
  if (a.sha256 && b.sha256) return a.sha256 === b.sha256;
  if (a.size && b.size && a.size !== b.size) return false;
  if (a.width && b.width && (a.width !== b.width || a.height !== b.height)) return false;
  if (a.duration && b.duration && Math.abs(a.duration - b.duration) > 0.1) return false;
  return a.name && a.name === b.name ? true : null;
}
const mmss = t => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
export function describeVideo(v) {
  if (!v) return 'this video';
  const bits = [v.width && v.width + '×' + v.height, v.duration && mmss(v.duration), v.fps && v.fps + ' fps',
    v.size && (v.size / 1e6).toFixed(v.size < 1e8 ? 1 : 0) + ' MB', v.sha256 && 'sha ' + v.sha256.slice(0, 8)].filter(Boolean);
  return `“${v.name || '?'}”` + (bits.length ? ` (${bits.join(', ')})` : '');
}

// ------------------------------------------------------------------ the frame rate, from an MP4 / MOV file's header
// moov › trak (the one whose hdlr says 'vide') › mdia: mdhd's timescale over stts's commonest sample duration.
// Only box headers and a few small boxes are read, wherever the moov sits. null for other containers (WebM, …).
export const RATES = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, 120];
export function snapRate(r) {
  const near = RATES.reduce((a, b) => Math.abs(b - r) < Math.abs(a - r) ? b : a);
  return Math.abs(near - r) / near < 0.002 ? near : +r.toFixed(3);
}
async function* boxes(reader, start, end) {
  let at = start;
  while (at + 8 <= end) {
    const h = new DataView(await reader.read(at, 16));
    let size = h.getUint32(0), head = 8;
    const type = String.fromCharCode(h.getUint8(4), h.getUint8(5), h.getUint8(6), h.getUint8(7));
    if (size === 1) { size = Number(h.getBigUint64(8)); head = 16; } else if (size === 0) size = end - at;
    if (size < head) return;
    yield {type, start: at, body: at + head, end: at + size};
    at += size;
  }
}
async function child(reader, box, type) { for await (const b of boxes(reader, box.body, box.end)) if (b.type === type) return b; return null; }
export async function containerFps(reader) {
  let moov = null;
  for await (const b of boxes(reader, 0, reader.size)) if (b.type === 'moov') { moov = b; break; }
  if (!moov) return null;
  for await (const trak of boxes(reader, moov.body, moov.end)) {
    if (trak.type !== 'trak') continue;
    const mdia = await child(reader, trak, 'mdia');
    const hdlr = mdia && await child(reader, mdia, 'hdlr');
    if (!hdlr) continue;
    const hv = new DataView(await reader.read(hdlr.body, 12));
    if (String.fromCharCode(hv.getUint8(8), hv.getUint8(9), hv.getUint8(10), hv.getUint8(11)) !== 'vide') continue;
    const mdhd = await child(reader, mdia, 'mdhd');
    const mv = new DataView(await reader.read(mdhd.body, 24));
    const timescale = mv.getUint8(0) === 1 ? mv.getUint32(20) : mv.getUint32(12);
    const minf = await child(reader, mdia, 'minf'), stbl = minf && await child(reader, minf, 'stbl'), stts = stbl && await child(reader, stbl, 'stts');
    if (!stts || !timescale) return null;
    const sv = new DataView(await reader.read(stts.body, 8 + 8 * 64)), n = Math.min(sv.getUint32(4), 64);
    let best = 0, delta = 0;
    for (let i = 0; i < n; i++) { const c = sv.getUint32(8 + 8 * i), d = sv.getUint32(12 + 8 * i); if (c > best && d) { best = c; delta = d; } }
    return delta ? snapRate(timescale / delta) : null;
  }
  return null;
}
