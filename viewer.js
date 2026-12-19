import {createDome, project, screenToUV, focalPx} from './dome.js';
import {R, ROWS, SEATS, domeCentre, seatEye, rowHalfWidth} from './venue.js';
import {initReview, shortHash} from './review.js';

const $ = id => document.getElementById(id);
const canvas = $('view'), seek = $('seek'), status = $('status');
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const stamp = t => !isFinite(t) ? '–:––' : Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
const say = (msg, ms) => { status.textContent = msg; if (ms) setTimeout(() => status.textContent === msg && (status.textContent = ''), ms); };

let dome;
try { dome = createDome(canvas); } catch (e) { console.error(e); }
if (!dome) say('This browser cannot show the dome view (no WebGL).');

// ------------------------------------------------------------------ the head and the seat
const VIEW = {yaw: 0, pitch: 24};
// How the view is laid onto the flat screen (the dome mapping itself is fixed; see dome.js). No flat picture can be
// both straight-lined and undistorted over a wide view: an eye sees ~60° sharply and ~180° in all, a screen covers
// a fraction of that. Rectilinear (k 1) keeps lines straight but stretches the edges (at 110° wide, things at the
// screen's side are drawn 3× longer toward the edge than across: circles become ovals). The stereographic lens
// (k 0.5) keeps shapes round everywhere (equal stretch both ways) and bends long lines instead.
//   natural      stereographic, 90°: about what is in front of you; at the edges only 1.2× larger, round stays round
//   wide         stereographic, 140°: most of the dome at once (as the share copies, k 0.5 at 136°)
//   rectilinear  110°, the earlier default: a wide-angle photo, straight lines, stretched edges
// (the owner, 2026-12-18: "no stretching in places where there shouldn't be … an accurate representation of how
// this would look in an ideal dome")
const LENSES = {natural: {k: 0.5, fov: 90, label: 'natural'}, wide: {k: 0.5, fov: 140, label: 'wide'}, rect: {k: 1, fov: 110, label: 'rectilinear'}};
// (link options may sit in the query or after the film in the hash: ?stats=1#the-drift?t=60&lens=wide)
const linkQ = new URLSearchParams([location.search.slice(1), location.hash.split('?')[1] || ''].join('&'));
const lensName = n => LENSES[n] ? n : n === '1' ? 'rect' : n === '0.5' ? 'wide' : null;
let lens = lensName(linkQ.get('lens')) || lensName(localStorage.getItem('dome-lens')) || 'natural';
const view = {...VIEW, fov: LENSES[lens].fov, lens: LENSES[lens].k};
const fovMax = () => view.lens < 1 ? 170 : 140;
let seat = {...SEATS[0]};       // {row, x} or {centre: true}
let film = null;                // the catalog entry (or a local file / ?src= film) being shown
// guides: off unless the link says guides=1 or the visitor turned them on last time (off by default since
// 2026-12-18: the picture first, the rim and rows only when someone asks for them)
const linkGuides = linkQ.get('guides');
let guides = linkGuides !== null ? linkGuides !== '0' : localStorage.getItem('dome-guides') === '1';

function eyeRelative() {
  const c = domeCentre(film?.tiltDegrees ?? 15);
  const e = seat.centre ? c : seatEye(seat.row, seat.x);
  return [e[0] - c[0], e[1] - c[1], e[2] - c[2]];
}

// ------------------------------------------------------------------ the film: one timeline over consecutive segments,
// played by two <video> elements in turn (the next one loaded and waiting)
function makeVideo() {
  const v = document.createElement('video');
  v.playsInline = true;
  v.setAttribute('playsinline', '');
  v.preload = 'auto';
  v.crossOrigin = 'anonymous';
  v.addEventListener('error', () => {
    if (v === player.v[player.a] && v.getAttribute('src')) say('This video could not be played here: ' + (v.error?.message || 'unsupported or unreachable') + '.');
  });
  return v;
}
const player = {
  v: [makeVideo(), makeVideo()], a: 0, i: 0, segs: [], next: -1, fresh: true, ended: false, pending: null,
  get active() { return this.v[this.a]; },
  get standby() { return this.v[1 - this.a]; },
  get duration() {
    const last = this.segs[this.segs.length - 1];
    return last ? last.start + (isFinite(last.duration) ? last.duration : (this.segs.length === 1 ? this.active.duration : NaN)) : NaN;
  },
  get time() { return (this.segs[this.i]?.start ?? 0) + (this.pending ?? (this.active.currentTime || 0)); },
  segAt(t) { let j = 0; while (j + 1 < this.segs.length && t >= this.segs[j + 1].start) j++; return j; },
  load(segs, t) {
    this.segs = segs;
    for (const v of this.v) { v.pause(); v.removeAttribute('src'); v.load(); }
    this.next = -1; this.ended = false;
    this.show(this.segAt(t), t - segs[this.segAt(t)].start, false);
  },
  // put segment i (local time `local`) on the active element
  show(i, local, playing) {
    if (this.next === i) { this.active.pause(); this.a = 1 - this.a; this.next = -1; }
    else { this.active.src = this.segs[i].src; }
    this.i = i;
    const v = this.active;
    // (until its metadata arrives the element can't seek: the clock shows where it is going)
    const at = () => { if (v === this.active) this.pending = null; try { v.currentTime = local; } catch {} };
    if (v.readyState >= 1) at(); else { this.pending = local; v.addEventListener('loadedmetadata', at, {once: true}); }
    this.fresh = true;
    if (playing) this.play();
    // (a standby still fetching some other segment would share the bandwidth with this seek: stop it; the next
    // segment starts loading once this one shows its frame, in ready())
    if (this.next !== -1 && this.next !== i + 1) { const s = this.standby; s.pause(); s.removeAttribute('src'); s.load(); this.next = -1; }
    this.ready();
  },
  ready() { const v = this.active; if (!v.seeking && v.readyState >= 3 && this.pending == null) this.preload(); },
  preload() {
    const n = this.i + 1;
    if (n >= this.segs.length || this.next === n) return;
    const s = this.standby;
    s.src = this.segs[n].src;
    s.load();
    this.next = n;
    // (iOS loads nothing until a video plays: a muted moment of play gets the next segment buffering)
    if (s.dataset.unlocked) {
      s.muted = true;
      s.play().then(() => { if (s !== this.active) { s.pause(); s.currentTime = 0; } }).catch(() => {})
        .finally(() => { s.muted = this.muted; });
    }
  },
  play() {
    if (this.ended) { this.ended = false; this.seek(0); }
    return this.active.play().catch(e => {
      if (e.name === 'NotAllowedError') say('Tap ▶ to continue.');
      else if (e.name !== 'AbortError') say('Playback failed: ' + e.message);
      ui();
    });
  },
  pause() { this.active.pause(); },
  get paused() { return this.active.paused; },
  // fast: the nearest keyframe will do (while scrubbing, where the browser can: Safari, Firefox)
  seek(t, fast = false) {
    t = clamp(t, 0, isFinite(this.duration) ? this.duration - 0.05 : t);
    const j = this.segAt(t), playing = !this.paused, v = this.active;
    this.ended = false;
    if (j === this.i) { if (fast && v.fastSeek && v.readyState >= 1) v.fastSeek(t - this.segs[j].start); else v.currentTime = t - this.segs[j].start; this.fresh = true; }
    else this.show(j, t - this.segs[j].start, playing);
  },
  // the hand-over: a frame before the end of a segment the waiting element takes over
  tick() {
    const seg = this.segs[this.i], v = this.active;
    if (!seg) return;
    const last = this.i === this.segs.length - 1;
    if (!last && (v.ended || (isFinite(seg.duration) && v.currentTime >= seg.duration - 0.034))) {
      const playing = !v.paused || v.ended;
      this.show(this.i + 1, 0, playing);
    } else if (last && v.ended && !this.ended) { this.ended = true; ui(); }
  },
  muted: false,
  setMuted(m) { this.muted = m; for (const v of this.v) v.muted = m; },
  // iOS lets an element play with sound only after a tap started it: start both on the visitor's first tap
  unlock() {
    const s = this.standby;
    if (s.dataset.unlocked || !s.getAttribute('src')) return;
    s.dataset.unlocked = '1';
    s.play().then(() => { if (s !== this.active) { s.pause(); s.currentTime = 0; } }).catch(() => {});
  },
};

// ------------------------------------------------------------------ the catalog, local files, ?src=
let catalog = [];
const poster = new Image();
poster.crossOrigin = 'anonymous';
let posterShown = false;
poster.onload = () => { if (dome && !posterShown) { dome.upload(poster); posterShown = true; } };

function setGuides(on) {
  guides = on;
  try { localStorage.setItem('dome-guides', on ? '1' : '0'); } catch {}
  $('guides').setAttribute('aria-pressed', String(on));
}

function parseHash() {
  const [id, q] = decodeURIComponent(location.hash.slice(1)).split('?');
  const t = Number(new URLSearchParams(q || '').get('t'));
  return {id, t: isFinite(t) && t > 0 ? t : 0};
}

// a folder with an arrow out of it, drawn in the button's own colour
function fileIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('width', '22'); svg.setAttribute('height', '22'); svg.setAttribute('aria-hidden', 'true'); svg.classList.add('ico');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M3 6.5A1.5 1.5 0 0 1 4.5 5h4l2 2h9A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5zM12 16.5v-6m0 0-2.5 2.5M12 10.5l2.5 2.5');
  path.setAttribute('fill', 'none'); path.setAttribute('stroke', 'currentColor'); path.setAttribute('stroke-width', '1.8');
  path.setAttribute('stroke-linecap', 'round'); path.setAttribute('stroke-linejoin', 'round');
  svg.append(path);
  return svg;
}
let goPicks = false;     // true while no film is open: the start panel's button opens the file picker, not Play
function openFilm(f, t = 0) {
  film = {tiltDegrees: 15, ...f};
  goPicks = false;
  $('go').textContent = '▶ Play';
  // the notes belong to this version of the film: its "version", else a hash of what it plays
  film.version ||= shortHash(JSON.stringify(film.segments || film.src));
  document.title = film.title + ' · Dome preview';
  $('title').textContent = film.title;
  $('description').textContent = film.description || '';
  $('go').disabled = false;
  $('start').hidden = false;
  // (the catalog's copies are HEVC Main10, which Firefox can't play: say so rather than show a broken player)
  const unplayable = film.codecs && !document.createElement('video').canPlayType(`video/mp4; codecs="${film.codecs}"`);
  if (unplayable) {
    $('description').textContent = 'This preview needs Chrome, Edge or Safari.';
    $('go').disabled = true;
  }
  $('film').value = film.id || '';
  if (film.seat) setSeat({...film.seat});
  posterShown = false;
  if (film.poster) poster.src = film.poster; else if (dome) dome.upload(blank());
  const segs = film.segments || [{src: film.src, start: 0, duration: film.duration ?? NaN}];
  if (unplayable) { for (const v of player.v) { v.pause(); v.removeAttribute('src'); v.load(); } say('This preview needs Chrome, Edge or Safari.'); return; }
  player.load(segs, t);
  review?.filmChanged();
  if (t) say('Starts at ' + stamp(t), 3000);
  ui();
}
function blank() { const c = document.createElement('canvas'); c.width = c.height = 1; return c; }

function fromFile(file) {
  if (!file) return;
  if (film?.local) URL.revokeObjectURL(film.src);
  history.replaceState(null, '', location.pathname);
  addLocalOption(file.name);
  openFilm({id: 'local', local: true, title: file.name, src: URL.createObjectURL(file), version: shortHash([file.name, file.size, file.lastModified].join('|')),
    description: 'From this device: nothing is uploaded.'});
}
function addLocalOption(name) {
  let o = $('film').querySelector('option[value="local"]');
  if (!o) { o = new Option('', 'local'); $('film').append(o); }
  o.textContent = name;
}

async function init() {
  for (const s of SEATS) $('seat').append(new Option(s.label, s.id));
  $('seat').append(new Option('Walking…', 'walk'));
  $('seat').querySelector('option[value="walk"]').hidden = true;
  try {
    const r = await fetch('films.json', {cache: 'no-cache'});
    catalog = await r.json();
  } catch { say('The film list could not load. Use “Open file…” or reload.'); }
  for (const f of catalog) $('film').append(new Option(f.title, f.id));
  $('film').append(new Option('Open a file…', 'open'));
  const src = new URLSearchParams(location.search).get('src');
  if (src) {
    const name = decodeURIComponent(src.split(/[?#]/)[0].split('/').pop() || 'video');
    $('film').prepend(new Option(name, 'url'));
    const tilt = Number(new URLSearchParams(location.search).get('tilt'));
    openFilm({id: 'url', title: name, src, tiltDegrees: isFinite(tilt) && tilt ? tilt : 15}, parseHash().t);
  } else {
    const {id, t} = parseHash();
    const f = catalog.find(c => c.id === id) || catalog[0];
    if (f) openFilm(f, f.id === id ? t : 0);
    else {
      // no film in the catalog (films never go in this public site): the start panel's button picks a file instead
      $('title').textContent = 'Dome preview';
      $('description').textContent = 'Watch a dome master from a seat. Nothing is uploaded.';
      goPicks = true;
      $('go').replaceChildren(fileIcon(), document.createTextNode('Open film'));
      $('go').disabled = false;
    }
  }
}
window.addEventListener('hashchange', () => {
  const {id, t} = parseHash();
  const f = catalog.find(c => c.id === id);
  if (!f) return;
  if (f.id === film?.id) { player.seek(t); ui(); } else openFilm(f, t);
});

$('film').onchange = e => {
  const id = e.target.value;
  if (id === 'open') { e.target.value = film?.id || ''; $('file').click(); return; }
  if (id === 'local' || id === 'url') return;
  location.hash = id;
};
$('open').onclick = () => $('file').click();
$('file').onchange = e => { fromFile(e.target.files[0]); e.target.value = ''; };
let dragDepth = 0;
addEventListener('dragenter', e => { if (e.dataTransfer?.types.includes('Files')) { dragDepth++; $('drop').hidden = false; e.preventDefault(); } });
addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('drop').hidden = true; } });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); dragDepth = 0; $('drop').hidden = true; fromFile(e.dataTransfer.files[0]); });

// ------------------------------------------------------------------ seats
function setSeat(s) {
  seat = s;
  const preset = SEATS.find(p => p.centre ? s.centre : !s.centre && p.row === s.row && p.x === s.x);
  $('seat').value = preset ? preset.id : 'walk';
}
$('seat').onchange = e => { const s = SEATS.find(x => x.id === e.target.value); if (s) setSeat({...s}); };
function resetView() { Object.assign(view, VIEW, {fov: LENSES[lens].fov, lens: LENSES[lens].k}); }
// a preset sets the lens and the width; zooming changes the width from there
function setLens(name) {
  lens = name;
  Object.assign(view, {fov: LENSES[name].fov, lens: LENSES[name].k});
  try { localStorage.setItem('dome-lens', name); } catch {}
  $('lens').value = name;
}
// (a note restores the lens k it was made with, then its own width; the menu shows the preset nearest to it)
const setLensK = (k, fov) => setLens(k === 1 ? 'rect' : fov < 115 ? 'natural' : 'wide');
for (const [name, l] of Object.entries(LENSES)) $('lens').append(new Option('Lens: ' + l.label, name));
$('lens').onchange = e => { setLens(e.target.value); e.target.blur(); };
setLens(lens);
$('reset').onclick = resetView;
$('guides').onclick = () => setGuides(!guides);
$('guides').setAttribute('aria-pressed', String(guides));

// ------------------------------------------------------------------ transport
function togglePlay() {
  if (player.paused || player.ended) { $('start').hidden = true; player.play(); player.unlock(); say(''); }
  else player.pause();
  ui();
}
$('go').onclick = () => {
  if (goPicks) { $('file').click(); return; }
  $('start').hidden = true; togglePlay(); canvas.focus();
};
$('play').onclick = togglePlay;
$('mute').onclick = () => { player.setMuted(!player.muted); ui(); };
// scrubbing shows the frames as the thumb moves: one seek at a time, the newest position next (a seek per input
// event would cancel each other and show nothing until the thumb stops)
let scrubbing = false, scrubTo = null;
function scrubStep() {
  if (scrubTo == null || player.active.seeking || player.pending != null) return;
  const t = scrubTo; scrubTo = null;
  player.seek(t, true);
}
seek.addEventListener('input', () => { scrubbing = true; $('now').textContent = stamp(+seek.value); scrubTo = +seek.value; scrubStep(); });
seek.addEventListener('change', () => { scrubTo = null; player.seek(+seek.value); scrubbing = false; player.unlock(); });
$('link').onclick = async () => {
  if (!film || film.local || film.id === 'url') { say('Links work for films in the list.', 2500); return; }
  const url = location.origin + location.pathname + location.search + '#' + film.id + '?t=' + Math.floor(player.time) + (guides ? '' : '&guides=0') + (lens === 'natural' ? '' : '&lens=' + lens);
  history.replaceState(null, '', url);
  try { await navigator.clipboard.writeText(url); say('Link to ' + stamp(player.time) + ' copied.', 2500); }
  catch { say(url, 6000); }
};
const fsEl = document.documentElement;
const canFull = fsEl.requestFullscreen || fsEl.webkitRequestFullscreen;
if (!canFull) $('full').hidden = true;
function toggleFull() {
  if (document.fullscreenElement || document.webkitFullscreenElement) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
  else canFull?.call(fsEl);
}
$('full').onclick = toggleFull;

function ui() {
  const p = player.paused || player.ended;
  $('play').textContent = p ? '▶' : '❚❚';
  $('play').setAttribute('aria-label', p ? 'Play' : 'Pause');
  $('mute').textContent = player.muted ? '🔇' : '🔊';
  const d = player.duration;
  if (isFinite(d)) { if (+seek.max !== d) { seek.max = d; review?.timeline(); } $('dur').textContent = stamp(d); }
  if (!scrubbing) { seek.value = player.time; $('now').textContent = stamp(player.time); }
  if (p) wake();
}
for (const v of player.v) for (const ev of ['play', 'pause', 'loadedmetadata', 'durationchange', 'seeked']) v.addEventListener(ev, ui);
for (const v of player.v) v.addEventListener('seeked', () => { if (v === player.active) { player.fresh = true; scrubStep(); } });
for (const v of player.v) for (const ev of ['canplay', 'seeked', 'playing']) v.addEventListener(ev, () => { if (v === player.active) player.ready(); });
// (the frame loop does the hand-over; this covers a hidden tab, where the loop sleeps but the sound plays on)
for (const v of player.v) v.addEventListener('ended', () => { if (v === player.active) player.tick(); });

// controls fade while the film plays and nothing moves
let idleTimer;
function wake() {
  document.body.classList.remove('idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => { if (!player.paused && $('start').hidden) document.body.classList.add('idle'); }, 3000);
}
addEventListener('pointermove', e => { if (e.pointerType === 'mouse') wake(); });
for (const el of [$('top'), $('bottom')]) el.addEventListener('pointerdown', wake);

// ------------------------------------------------------------------ Hide UI (H or `, the button, &ui=0): only the
// picture, for showing the film (the owner, 2026-12-18). H, ` or Esc, a tap (touch) or a long press brings the
// controls back; the guides keep their own switch. The first time, a hint says how to get them back.
let ui0 = true, stillTimer;
function setUI(on) {
  ui0 = on;
  document.body.classList.toggle('noui', !on);
  $('uihint').hidden = true;
  if (!on && !localStorage.getItem('dome-uihint')) {
    $('uihint').hidden = false;   // (restarts its fade)
    try { localStorage.setItem('dome-uihint', '1'); } catch {}
  }
  if (on) wake(); else still();
}
function still() { clearTimeout(stillTimer); document.body.classList.remove('still'); stillTimer = setTimeout(() => document.body.classList.add('still'), 1500); }
addEventListener('pointermove', () => { if (!ui0) still(); });
$('hideui').onclick = () => setUI(false);
if (linkQ.get('ui') === '0') setUI(false);

// ------------------------------------------------------------------ looking around: drag, pinch, wheel, keys
const pointers = new Map();
let pinch = null, moved = 0, downAt = 0;
canvas.addEventListener('pointerdown', e => {
  try { canvas.setPointerCapture(e.pointerId); } catch {}
  pointers.set(e.pointerId, {x: e.clientX, y: e.clientY});
  moved = 0; downAt = performance.now();
  canvas.classList.add('dragging');
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    pinch = {d: Math.hypot(a.x - b.x, a.y - b.y), fov: view.fov};
  }
});
canvas.addEventListener('pointermove', e => {
  const p = pointers.get(e.pointerId);
  if (!p) return;
  const dx = e.clientX - p.x, dy = e.clientY - p.y;
  p.x = e.clientX; p.y = e.clientY;
  moved += Math.abs(dx) + Math.abs(dy);
  if (pointers.size === 1) {
    // the picture follows the finger: degrees per pixel at the screen's centre
    const k = 180 / Math.PI / focalPx(view, Math.max(innerWidth, innerHeight));
    view.yaw -= dx * k;
    view.pitch = clamp(view.pitch + dy * k, -85, 89);
  } else if (pointers.size === 2 && pinch) {
    const [a, b] = [...pointers.values()];
    view.fov = clamp(pinch.fov * pinch.d / Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), 30, fovMax());
  }
});
const up = e => {
  if (!pointers.delete(e.pointerId)) return;
  if (pointers.size < 2) pinch = null;
  if (!pointers.size) {
    canvas.classList.remove('dragging');
    const held = performance.now() - downAt > 600;
    if (!ui0) { if (moved < 6 && (held || e.pointerType !== 'mouse')) setUI(true); else if (moved < 6) togglePlay(); }
    else if (moved < 6 && !held) { if (document.body.classList.contains('idle') || e.pointerType !== 'mouse') wake(); else togglePlay(); }
  }
};
canvas.addEventListener('pointerup', up);
canvas.addEventListener('pointercancel', up);
const zoom = dy => { view.fov = clamp(view.fov * Math.exp(dy * 0.0015), 30, fovMax()); };
canvas.addEventListener('wheel', e => { e.preventDefault(); zoom(e.deltaY); }, {passive: false});
// (Safari's trackpad pinch; on touch screens the two pointers above do it)
let gestureFov = 0;
addEventListener('gesturestart', e => { e.preventDefault(); gestureFov = view.fov; });
addEventListener('gesturechange', e => { e.preventDefault(); if (pointers.size < 2 && gestureFov) view.fov = clamp(gestureFov / e.scale, 30, fovMax()); });

const keys = new Set();
addEventListener('keydown', e => {
  if (e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT' && e.target.type !== 'range' || e.metaKey || e.ctrlKey) return;
  const k = e.key.toLowerCase();
  if (k === ' ' && e.target.tagName !== 'BUTTON') { e.preventDefault(); togglePlay(); }
  else if (k === 'f') toggleFull();
  else if (k === 'h' || k === '`') setUI(!ui0);
  else if (k === 'escape' && !ui0) setUI(true);
  else if (k === 'r' || k === 'home') resetView();
  else if (k === 'm') $('mute').click();
  else if (k === 'g') setGuides(!guides);
  else if (k === 'k') { const n = Object.keys(LENSES); setLens(n[(n.indexOf(lens) + 1) % n.length]); }
  else if (k === 'i') setStats(!stats);
  else if (k === '+' || k === '=') view.fov = clamp(view.fov / 1.1, 30, fovMax());
  else if (k === '-') view.fov = clamp(view.fov * 1.1, 30, fovMax());
  else if (k.startsWith('arrow') || 'wasd'.includes(k) && k.length === 1) {
    if (e.target.type === 'range' && k.startsWith('arrow')) return;
    keys.add(k); e.preventDefault();
  } else return;
  wake();
});
addEventListener('keyup', e => keys.delete(e.key.toLowerCase()));
addEventListener('blur', () => keys.clear());

function step(dt) {
  const turn = 70 * dt;  // degrees per second
  if (keys.has('arrowleft')) view.yaw -= turn;
  if (keys.has('arrowright')) view.yaw += turn;
  if (keys.has('arrowup')) view.pitch = clamp(view.pitch + turn, -85, 89);
  if (keys.has('arrowdown')) view.pitch = clamp(view.pitch - turn, -85, 89);
  // walking: along the rows (forward/back) and across them, within the seating area; the eye rides the rake
  let f = (keys.has('w') ? 1 : 0) - (keys.has('s') ? 1 : 0), r = (keys.has('d') ? 1 : 0) - (keys.has('a') ? 1 : 0);
  if ((f || r) && !seat.centre) {
    const y = view.yaw * Math.PI / 180, v = 1.4 * dt;  // m/s
    const dx = (Math.sin(y) * f + Math.cos(y) * r) * v, dy = (Math.cos(y) * f - Math.sin(y) * r) * v;
    const row = clamp(seat.row - dy, 0, ROWS - 1);   // forward = toward row 0
    const half = rowHalfWidth(row);
    setSeat({row, x: clamp(seat.x + dx, -half, half)});
  }
}

// the FRONT and ZENITH words next to their marks (points on the dome, relative to the eye)
function placeLabels(eye, tilt) {
  const t = tilt * Math.PI / 180;
  const marks = [['label-front', [0, Math.cos(t), -Math.sin(t)], 14], ['label-zenith', [0, Math.sin(t), Math.cos(t)], 12]];
  for (const [id, dir, dy] of marks) {
    const el = $(id), at = guides && project(dir.map((c, i) => c * R - eye[i]), view, innerWidth, innerHeight);
    el.hidden = !at || at[0] < -50 || at[0] > innerWidth + 50 || at[1] < -50 || at[1] > innerHeight + 50;
    if (!el.hidden) el.style.transform = `translate(${at[0].toFixed(1)}px, ${(at[1] + dy).toFixed(1)}px) translate(-50%, 0)`;
  }
}

// ------------------------------------------------------------------ the stats overlay (I, or &stats=1 in the link):
// is it smooth, is it sharp. "master px per screen px": how many of the master's pixels one screen pixel spans
// (across the screen, at its centre and at its right edge); under 1 the master is magnified there, so softer.
let stats = linkQ.get('stats') === '1', frames = 0, statT = 0, statQ = null;
const dither = linkQ.get('dither') !== '0';   // (&dither=0: the A/B without it)
// how much larger the screen draws a small thing at the screen's side edge than at its centre, radially (toward the
// edge) and tangentially (along it): r = f·tan(kθ)/k, so dr/dθ = f·sec²(kθ) and r/sin θ = f·tan(kθ)/(k·sin θ).
// Equal: shapes kept (the stereographic lens); unequal: circles drawn as ovals.
function edgeStretch() {
  const k = view.lens, th = Math.atan(k * (innerWidth / 2) / focalPx(view, Math.max(innerWidth, innerHeight))) / k;
  return [1 / Math.cos(k * th) ** 2, th > 0 ? Math.tan(k * th) / (k * Math.sin(th)) : 1];
}
function setStats(on) {
  stats = on;
  $('stats').setAttribute('aria-pressed', String(on));
  $('statsbox').hidden = !on;
  statQ = null;
}
$('stats').onclick = () => setStats(!stats);
setStats(stats);
function sharpness(x, y, S) {
  const d = {eye: eyeRelative(), radius: R, tilt: film?.tiltDegrees ?? 15}, h = 0.5;
  const a = screenToUV(x - h, y, view, d, innerWidth, innerHeight), b = screenToUV(x + h, y, view, d, innerWidth, innerHeight);
  return a && b ? Math.hypot(b[0] - a[0], b[1] - a[1]) * S / (2 * h * Math.min(devicePixelRatio || 1, 2)) : NaN;
}
function showStats(now) {
  frames++;
  if (now - statT < 500) return;
  const v = player.active, q = v.getVideoPlaybackQuality?.();
  const vt = q ? {n: q.totalVideoFrames, d: q.droppedVideoFrames, t: now, v} : null;
  let vfps = '–';
  if (vt && statQ && statQ.v === v && !v.paused) vfps = ((vt.n - statQ.n) / ((now - statQ.t) / 1000)).toFixed(1);
  const fps = frames / ((now - statT) / 1000);
  frames = 0; statT = now; statQ = vt;
  const S = v.videoWidth || 0, f2 = n => isFinite(n) ? n.toFixed(2) : '–';
  const seg = player.segs[player.i];
  $('statsbox').style.top = $('top').getBoundingClientRect().bottom + 8 + 'px';   // (under the top bar, however it wraps)
  $('statsbox').textContent = [
    `render   ${fps.toFixed(0)} fps`,
    `video    ${vfps} fps${q ? `  ·  dropped ${q.droppedVideoFrames} of ${q.totalVideoFrames}` : ''}`,
    `canvas   ${canvas.width}×${canvas.height} px  (dpr ${Math.min(devicePixelRatio || 1, 2)})`,
    `source   ${S ? S + '×' + v.videoHeight : '–'} px  ·  segment ${player.i + 1}/${player.segs.length}${seg?.src ? '  ' + seg.src.split('/').pop().split('?')[0] : ''}`,
    `view     ${LENSES[lens].label}: lens k ${view.lens}, ${view.fov.toFixed(0)}° across${dither ? '' : '  ·  no dither'}`,
    `stretch  at the side edge vs the centre: ×${edgeStretch()[0].toFixed(2)} toward the edge, ×${edgeStretch()[1].toFixed(2)} along it`,
    `master px per screen px  centre ${f2(sharpness(innerWidth / 2, innerHeight / 2, S))}  ·  edge ${f2(sharpness(innerWidth - 2, innerHeight / 2, S))}`,
  ].join('\n');
}

// ------------------------------------------------------------------ the frame loop
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  scrubStep();
  if (stats) showStats(now);
  step(dt);
  player.tick();
  const v = player.active;
  if (dome) {
    if (v.readyState >= 2 && (!v.paused || player.fresh)) {
      try { dome.upload(v); player.fresh = false; posterShown = true; }
      catch (e) { say('This video cannot be drawn (' + e.message + '). A ?src= link needs CORS headers.'); }
    }
    const tilt = film?.tiltDegrees ?? 15, eye = eyeRelative();
    dome.draw(view, {eye, radius: R, tilt, centreZ: domeCentre(tilt)[2], guides, dither});
    placeLabels(eye, tilt);
  }
  review?.render();
  if (!v.paused && !scrubbing) { seek.value = player.time; $('now').textContent = stamp(player.time); }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
// ------------------------------------------------------------------ review mode (review.js)
var review = initReview({
  film: () => film, player, view, canvas, say, zoom, setSeat, setLens: setLensK,
  seat: () => seat, guides: () => guides,
  dome: () => { const tilt = film?.tiltDegrees ?? 15; return {eye: eyeRelative(), radius: R, tilt}; },
  eyeWorld: () => { const c = domeCentre(film?.tiltDegrees ?? 15), e = eyeRelative(); return e.map((v, i) => v + c[i]); },
});
window.dome = {view, player, review, get seat() { return seat; }, setSeat, get guides() { return guides; }, setGuides, get film() { return film; }, openFilm};  // for checking from the console
init();
