import {sameVideo, describeVideo, RATES} from './media.js';
import {toCSV, toEDL, toAvid, fromEDL, fromCSV, where, whereWords, authorColour} from './exports.js';

// Review mode: notes on the film, frame by frame. Each annotation has a frame, the range of time its marks show
// (start to end, both draggable on the timeline), the view it was made from, marks (pen, arrow, rectangle, ellipse,
// text, pin) kept in frame UV so they stay on the picture whatever the seat, the head or the flat zoom does, and a
// comment thread. Saved in localStorage per film and version; exported and imported as JSON (the schema is in the
// README), and written out for editors (exports.js). The notes know the video they were made on (media.js) and say
// so loudly when it is not the one playing.

const SCHEMA = 2;
const COLORS = ['#ff4d4d', '#ffd23f', '#4dd0ff', '#6cff6c', '#ffffff'];
const WIDTHS = [2, 4, 8];
const TOOLS = [['look', 'look', 'Look around, or pan in flat (1)'], ['select', 'select', 'Select, move, delete a mark; Shift-drag moves the whole note (2)'], ['pen', 'pen', 'Pen (3)'],
  ['arrow', 'arrow', 'Arrow (4)'], ['rect', 'rect', 'Rectangle (5)'], ['ellipse', 'ellipse', 'Ellipse (6)'], ['text', 'text', 'Text (7)'], ['pin', 'pin', 'Pin: a note at a point, without drawing (8)']];
const MARK_TYPES = ['pen', 'arrow', 'rect', 'ellipse', 'text', 'pin'];
const VERDICTS = {approved: 'Approved', changes: 'Changes requested', commented: 'Commented'};
const $ = id => document.getElementById(id);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const q4 = v => Math.round(v * 1e4) / 1e4;   // (frame UV to 1/10000: 0.4 px on a 4096 px master)
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
// an icon from the page's sprite (index.html)
const ico = name => { const n = 'http://www.w3.org/2000/svg', s = document.createElementNS(n, 'svg'), u = document.createElementNS(n, 'use');
  s.setAttribute('aria-hidden', 'true'); s.classList.add('ico'); u.setAttribute('href', '#i-' + name); s.append(u); return s; };
const el = (tag, {dataset, ...props} = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  Object.assign(n.dataset, dataset);
  n.append(...kids.filter(k => k != null));
  return n;
};
function download(name, text, type) {
  const url = URL.createObjectURL(text instanceof Blob ? text : new Blob([text], {type}));
  const link = el('a', {href: url, download: name});
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
const safeName = s => String(s || 'notes').replace(/[^\w.-]+/g, '_').slice(0, 80);

// a short stable hash (FNV-1a) for films without a "version"
export function shortHash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, '0');
}
// each reviewer's own colour, the same on every machine
const hue = name => parseInt(shortHash(name || '?'), 16) % 360;
const personColour = name => `hsl(${hue(name)} 75% 66%)`;

// ------------------------------------------------------------------ notes in a link: the lean notes file, deflated,
// in base64url, after #notes= (the fragment never reaches a server)
async function pack(txt) {
  const z = await new Response(new Blob([txt]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer();
  let s = ''; for (const b of new Uint8Array(z)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export async function unpack(code) {
  const s = atob(code.replace(/-/g, '+').replace(/_/g, '/')), bytes = Uint8Array.from(s, c => c.charCodeAt(0));
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
}

export function initReview(api) {
  const overlay = $('marks'), ctx = overlay.getContext('2d');
  let on = false, tool = 'pen', color = COLORS[0], width = WIDTHS[1];
  let store = null, key = '', selected = null, selMark = null, draft = null, undo = [], redo = [];
  // the frame rate: viewer.js's fpsNow (the film's, the one set here, the file's, measured, 30)
  const fps = () => api.fps();
  const frameAt = t => Math.floor(t * fps() + 1e-4);
  // (times of ranges sit at frame centres, so rounding them can't tip them into the next frame)
  const snap = t => +((frameAt(Math.max(0, t)) + 0.5) / fps()).toFixed(4);
  const tc = t => api.fmt(t);
  // a note's range: start and end (old notes: their window around the frame, or held to holdUntil)
  function migrate(a) {
    if (a.start == null || a.end == null) {
      const w = a.window ?? 0.5;
      a.start = snap(a.time - w); a.end = snap(a.holdUntil != null ? Math.max(a.holdUntil, a.time) : a.time + w);
    }
    delete a.window; delete a.holdUntil; delete a.frame;
    return a;
  }

  // ---------------------------------------------------------------- storage
  function load() {
    const f = api.film();
    if (!f) return;
    key = 'dome-review:' + f.id + ':' + f.version;
    const read = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
    store = read(key);
    // (notes kept under the film's earlier version for the same file: a local file's name|size|date, before its fingerprint)
    if (!store) for (const v of f.legacyVersions || []) { const s = read('dome-review:' + f.id + ':' + v); if (s?.annotations?.length) { store = {...s, version: f.version}; break; } }
    if (!store || !Array.isArray(store.annotations)) store = {schema: SCHEMA, film: f.id, title: f.title, version: f.version, annotations: []};
    store.annotations.forEach(migrate);
    if (!store.video && api.identity()) store.video = api.identity();
    selected = selMark = null; undo = []; redo = []; dismissed = false;
    persist();
    renderList();
  }
  function persist() {
    if (!store) return;
    try { localStorage.setItem(key, JSON.stringify(store)); }
    catch { api.say('Browser storage is full: export the notes, then delete some.'); }
  }
  function save() { persist(); renderList(); }
  const checkpoint = () => { undo.push(JSON.stringify(store.annotations)); if (undo.length > 60) undo.shift(); redo = []; };
  function step(from, to) {
    if (!from.length) return;
    to.push(JSON.stringify(store.annotations));
    store.annotations = JSON.parse(from.pop());
    selected = store.annotations.find(a => a.id === selected?.id) || null; selMark = null;
    save();
  }

  // ---------------------------------------------------------------- who is reviewing: "Reviewing as …" at the top
  // of the notes, changed in place (no browser prompts anywhere). A note made before a name is set is kept; the panel
  // asks for the name and puts it on that note once given. A new name can be put on the notes signed with the old one.
  const myName = () => localStorage.getItem('dome-author') || '';
  function author() { const n = myName(); if (!n) { editingName = true; setSidebar(true); renderMe(); } return n; }
  let editingName = false, renameOffer = null;
  function renderMe() {
    const box = $('me'), name = myName();
    if (editingName || !name) {
      const input = el('input', {value: name, placeholder: 'Your name', maxLength: 60, ariaLabel: 'Your name, shown with your notes'});
      const commit = () => setName(input.value.trim());
      input.addEventListener('keydown', e => { if (e.key === 'Enter') commit(); else if (e.key === 'Escape' && name) { editingName = false; renderMe(); } });
      box.replaceChildren(el('div', {className: 'q', textContent: name ? 'Your name on new notes:' : 'Who is reviewing? Your name goes on your notes.'}),
        el('div', {className: 'edit'}, input, el('button', {textContent: 'Save', onclick: commit}), name ? el('button', {textContent: 'Cancel', onclick: () => { editingName = false; renderMe(); }}) : null));
      if (editingName) requestAnimationFrame(() => input.focus());
    } else {
      const b = el('b', {textContent: name}); b.style.color = personColour(name);
      box.replaceChildren(el('span', {textContent: 'Reviewing as '}), b,
        el('button', {className: 'icon', title: 'Change your name', ariaLabel: 'Change your name', onclick: () => { editingName = true; renderMe(); }}, ico('pen')));
    }
    if (renameOffer) {
      const {from, to, n} = renameOffer;
      box.append(el('div', {className: 'offer'}, el('span', {textContent: `Also sign the ${n} note${n === 1 ? '' : 's'} by “${from}” as “${to}”?`}),
        el('button', {textContent: 'Rename', onclick: () => {
          checkpoint();
          for (const a of store.annotations) { let hit = false; if (a.author === from) { a.author = to; hit = true; } for (const c of a.comments) if (c.author === from) { c.author = to; hit = true; } if (hit) touch(a); }
          if (store.verdicts?.[from]) { store.verdicts[to] = store.verdicts[from]; delete store.verdicts[from]; }
          renameOffer = null; save(); }}),
        el('button', {textContent: 'Keep', onclick: () => { renameOffer = null; renderMe(); }})));
    }
    $('verdict').value = store?.verdicts?.[name]?.verdict || '';
    $('verdict').disabled = !name;
  }
  function setName(n) {
    if (!n) return;
    const old = myName();
    localStorage.setItem('dome-author', n); editingName = false;
    let filled = 0;   // (notes made while the name was still being asked for)
    for (const a of store?.annotations || []) { if (!a.author) { a.author = n; filled++; } for (const c of a.comments) if (!c.author) { c.author = n; filled++; } }
    const mine = old && old !== n ? (store?.annotations || []).filter(a => a.author === old || a.comments.some(c => c.author === old)).length : 0;
    renameOffer = mine ? {from: old, to: n, n: mine} : null;
    if (filled) save(); else renderList();
  }
  // a reviewer's verdict on this version
  $('verdict').onchange = e => {
    const n = myName(); if (!n || !store) return;
    store.verdicts ||= {};
    if (e.target.value) store.verdicts[n] = {verdict: e.target.value, at: new Date().toISOString()}; else delete store.verdicts[n];
    save(); e.target.blur();
  };
  // a question in the page (a <dialog>, not the browser's confirm). choices: [[value, label, 'primary'|'danger'|''], …];
  // resolves to the value picked, or '' (Esc, Cancel)
  function choose(text, choices) {
    const d = $('ask');
    $('ask-text').textContent = text;
    const row = d.querySelector('.row');
    row.replaceChildren(el('button', {value: '', textContent: 'Cancel'}), ...choices.map(([value, label, kind]) => el('button', {value, textContent: label, className: kind || ''})));
    d.returnValue = ''; d.showModal();
    return new Promise(res => { d.onclose = () => res(d.returnValue); });
  }
  const ask = async (text, yes, danger = false) => (await choose(text, [['yes', yes, danger ? 'danger' : 'primary']])) === 'yes';

  // ---------------------------------------------------------------- annotations
  const frameNow = () => frameAt(api.player.time);
  function newAnnotation() {
    const who = author();   // ('' until the reviewer has given a name: filled in when they do)
    const now = new Date().toISOString(), t = snap(api.player.time);
    const a = {id: uid(), time: t, start: snap(t - 0.5), end: snap(t + 0.5), view: api.captureView(),
      marks: [], comments: [{id: uid(), author: who, text: '', created: now, edited: now}],
      author: who, created: now, updated: now, resolved: false, hidden: false, thumb: null};
    if (!store.video && api.identity()) store.video = api.identity();
    store.annotations.push(a);
    return a;
  }
  // marks drawn now go to the selected annotation if it is at this frame, else to a new one
  function target() {
    if (selected && frameAt(selected.time) === frameNow()) return selected;
    checkpoint();
    const a = newAnnotation();
    if (a) select(a, false);
    return a;
  }
  // marks show within their note's range; while the film plays only if "marks while playing" is on
  let marksPlaying = localStorage.getItem('dome-marks-playing') !== '0';
  $('marks-playing').checked = marksPlaying;
  $('marks-playing').onchange = e => { marksPlaying = e.target.checked; try { localStorage.setItem('dome-marks-playing', marksPlaying ? '1' : '0'); } catch {} };
  const inRange = a => { const f = frameNow(); return f >= frameAt(a.start) && f <= frameAt(a.end); };
  const visible = a => !a.hidden && inRange(a) && (marksPlaying || api.player.paused || a === selected);
  function select(a, jumpTo = true, focus = jumpTo) {
    // (an annotation left with no marks and no words is dropped)
    if (selected && selected !== a && !selected.marks.length && !selected.comments.some(c => c.text.trim())) {
      store.annotations = store.annotations.filter(x => x !== selected);
    }
    selected = a; selMark = null;
    if (a && jumpTo) jump(a);
    save();
    if (a) setSidebar(true);
    // (the comment box takes the keys only when asked for: drawing keeps the tool keys working)
    if (a && focus) requestAnimationFrame(() => document.querySelector('.card.sel textarea')?.focus({preventScroll: true}));
  }
  function jump(a) {
    api.player.pause();
    api.player.seek((frameAt(a.time) + 0.5) / fps());
    api.restoreView(a.view);
  }
  function touch(a) { a.updated = new Date().toISOString(); }
  // I and O: the selected note's range starts or ends at this frame (Shift: go there)
  function setInOut(which) {
    if (!selected) { api.say('Select a note first (its dot on the timeline, or in the list).', 2500); return; }
    checkpoint();
    const t = snap(api.player.time);
    if (which === 'in') { selected.start = t; if (selected.end < t) selected.end = t; }
    else { selected.end = t; if (selected.start > t) selected.start = t; }
    selected.time = clamp(selected.time, selected.start, selected.end);
    touch(selected); save();
    api.say((which === 'in' ? 'In ' : 'Out ') + tc(t), 1500);
  }

  // ---------------------------------------------------------------- geometry
  const dims = () => [overlay.clientWidth, overlay.clientHeight];
  const toUV = (x, y) => { const [w, h] = dims(); return api.toUV(x, y, w, h); };
  const toScreen = uv => { const [w, h] = dims(); return api.toScreen(uv, w, h); };
  // shapes are kept as points along their outline, so in the dome they bend like the picture under them
  function outline(type, a, b) {
    const pts = [];
    const along = (p, q) => { const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 6)); for (let i = 0; i < n; i++) pts.push([p[0] + (q[0] - p[0]) * i / n, p[1] + (q[1] - p[1]) * i / n]); };
    if (type === 'arrow') { along(a, b); pts.push(b); }
    else if (type === 'rect') { const c = [[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]]]; for (let i = 0; i < 4; i++) along(c[i], c[(i + 1) % 4]); pts.push(c[0]); }
    else if (type === 'ellipse') {
      const cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2, rx = Math.abs(b[0] - a[0]) / 2, ry = Math.abs(b[1] - a[1]) / 2;
      const n = Math.max(24, Math.ceil(Math.PI * (rx + ry) / 6));
      for (let i = 0; i <= n; i++) pts.push([cx + rx * Math.cos(2 * Math.PI * i / n), cy + ry * Math.sin(2 * Math.PI * i / n)]);
    }
    return pts;
  }
  // fewer points, same line: drop those within half a screen pixel of the line through their neighbours
  // (Douglas–Peucker); in the dome no straight piece longer than 24 px, so lines still bend with the picture
  function simplify(pts, maxSeg) {
    if (pts.length < 3) return pts;
    const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
    const stack = [[0, pts.length - 1]];
    while (stack.length) {
      const [i, j] = stack.pop(), a = pts[i], b = pts[j], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
      let far = -1, fd = 0.5;
      for (let k = i + 1; k < j; k++) {
        const d = L ? Math.abs(dy * (pts[k][0] - a[0]) - dx * (pts[k][1] - a[1])) / L : Math.hypot(pts[k][0] - a[0], pts[k][1] - a[1]);
        if (d > fd) { fd = d; far = k; }
      }
      if (far < 0 && L > maxSeg && j - i > 1) far = (i + j) >> 1;
      if (far >= 0) { keep[far] = 1; stack.push([i, far], [far, j]); }
    }
    return pts.filter((p, k) => keep[k]);
  }
  const projected = m => m.points.map(toScreen);
  function distToMark(m, x, y) {
    const p = projected(m);
    if (m.type === 'text') { if (!p[0]) return Infinity; const w = m.text.length * m.size * 0.6; return (x >= p[0][0] - 4 && x <= p[0][0] + w + 4 && y >= p[0][1] - m.size && y <= p[0][1] + 6) ? 0 : Infinity; }
    if (m.type === 'pin') return p[0] ? Math.max(0, Math.hypot(x - p[0][0], y - (p[0][1] - 14)) - 8) : Infinity;
    let best = Infinity;
    for (let i = 1; i < p.length; i++) {
      const a = p[i - 1], b = p[i];
      if (!a || !b) continue;
      const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l)) : 0;
      best = Math.min(best, Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy));
    }
    return best;
  }

  // ---------------------------------------------------------------- drawing (g: a 2D context; k: scale for widths)
  function stroke(pts, m, g = ctx, k = 1) {
    g.strokeStyle = m.color; g.fillStyle = m.color; g.lineWidth = m.width * k; g.lineCap = g.lineJoin = 'round';
    if (m.type === 'text') {
      if (!pts[0]) return;
      g.font = `600 ${m.size * k}px -apple-system, system-ui, sans-serif`;
      g.lineWidth = 3 * k; g.strokeStyle = 'rgba(0,0,0,.6)'; g.strokeText(m.text, pts[0][0], pts[0][1]); g.fillText(m.text, pts[0][0], pts[0][1]);
      return;
    }
    if (m.type === 'pin') {   // a map pin standing on its point
      const p = pts[0]; if (!p) return;
      const r = 7 * k;
      g.beginPath(); g.moveTo(p[0], p[1]); g.arc(p[0], p[1] - 2 * r, r, Math.PI * 0.75, Math.PI * 2.25); g.closePath();
      g.lineWidth = 2 * k; g.strokeStyle = 'rgba(0,0,0,.7)'; g.fill(); g.stroke();
      g.beginPath(); g.fillStyle = '#000'; g.arc(p[0], p[1] - 2 * r, r * 0.35, 0, Math.PI * 2); g.fill();
      return;
    }
    g.beginPath();
    let pen = false;
    for (const p of pts) { if (!p) { pen = false; continue; } if (pen) g.lineTo(p[0], p[1]); else g.moveTo(p[0], p[1]); pen = true; }
    g.stroke();
    if (m.type === 'arrow') {
      const b = pts[pts.length - 1], a = b && pts.slice(0, -1).reverse().find(p => p && Math.hypot(p[0] - b[0], p[1] - b[1]) > 4 * k);
      if (a && b) {
        const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), L = (10 + m.width * 2) * k;
        g.beginPath();
        g.moveTo(b[0] - L * Math.cos(ang - 0.45), b[1] - L * Math.sin(ang - 0.45)); g.lineTo(b[0], b[1]);
        g.lineTo(b[0] - L * Math.cos(ang + 0.45), b[1] - L * Math.sin(ang + 0.45)); g.stroke();
      }
    }
  }
  // notes on this frame whose marks are out of view: an arrow at the screen's edge points the way (on a dome most of
  // the picture is behind you or above)
  function edgeArrows(w, h) {
    const out = [];
    for (const a of store.annotations) {
      if (!visible(a) || !a.marks.length) continue;
      const c = where(a, false), p = toScreen([c.u, c.v]);
      if (p && p[0] >= 0 && p[0] <= w && p[1] >= 0 && p[1] <= h) continue;
      let dx, dy;
      if (p) { dx = p[0] - w / 2; dy = p[1] - h / 2; }
      else { const d = api.camDir?.([c.u, c.v]); if (!d) continue; dx = d[0]; dy = -d[1]; if (!dx && !dy) dy = 1; }
      out.push({a, ang: Math.atan2(dy, dx)});
    }
    for (const {a, ang} of out) {
      // (kept clear of the bars, the tools and the notes)
      const mx = 60, my = 70, cx = w / 2, cy = h / 2, ca = Math.cos(ang), sa = Math.sin(ang);
      const s = Math.min(Math.abs((cx - mx) / (ca || 1e-9)), Math.abs((cy - my) / (sa || 1e-9)));
      const x = cx + ca * s, y = cy + sa * s;
      ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
      ctx.fillStyle = a.marks[0].color; ctx.strokeStyle = 'rgba(0,0,0,.7)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(14, 0); ctx.lineTo(-8, -10); ctx.lineTo(-4, 0); ctx.lineTo(-8, 10); ctx.closePath(); ctx.stroke(); ctx.fill();
      ctx.restore();
    }
  }
  function render() {
    const [w, h] = dims(), dpr = Math.min(devicePixelRatio || 1, 2);
    if (overlay.width !== Math.round(w * dpr) || overlay.height !== Math.round(h * dpr)) { overlay.width = Math.round(w * dpr); overlay.height = Math.round(h * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (!on || !store) return;
    for (const a of store.annotations) {
      if (!visible(a)) continue;
      ctx.globalAlpha = a.resolved ? 0.45 : 1;
      for (const m of a.marks) {
        const pts = projected(m);
        stroke(pts, m);
        const ok = pts.filter(Boolean);
        if (m === selMark && ok.length) {
          const xs = ok.map(p => p[0]), ys = ok.map(p => p[1]);
          const x0 = Math.min(...xs) - 6, y0 = Math.min(...ys) - (m.type === 'text' ? m.size + 4 : m.type === 'pin' ? 24 : 6);
          const x1 = (m.type === 'text' ? xs[0] + m.text.length * m.size * 0.6 : Math.max(...xs)) + 6, y1 = Math.max(...ys) + 6;
          ctx.globalAlpha = 1; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1; ctx.setLineDash([4, 4]); ctx.strokeRect(x0, y0, x1 - x0, y1 - y0); ctx.setLineDash([]);
        }
      }
    }
    ctx.globalAlpha = 1;
    edgeArrows(w, h);
    if (draft) stroke(draft.type === 'pen' ? draft.screen : outline(draft.type, draft.a, draft.b), draft);
  }
  function thumb(a) {
    render();
    const [w, h] = dims(), c = el('canvas', {width: 160, height: Math.round(160 * h / Math.max(1, w))});
    const g = c.getContext('2d');
    try { g.drawImage(api.canvas, 0, 0, c.width, c.height); g.drawImage(overlay, 0, 0, c.width, c.height); a.thumb = c.toDataURL('image/jpeg', 0.6); } catch { a.thumb = null; }
  }

  // ---------------------------------------------------------------- pointer input on the overlay
  let down = null;
  overlay.addEventListener('pointerdown', e => {
    if (!on || tool === 'look') return;
    if (down) { draft = null; down = null; return; }  // (a second finger: give up the stroke)
    api.player.pause();
    try { overlay.setPointerCapture(e.pointerId); } catch {}
    const p = [e.offsetX, e.offsetY];
    down = {id: e.pointerId, p, last: p};
    if (tool === 'select') {
      let best = null, bestD = 10;
      for (const a of store.annotations) if (visible(a)) for (const m of a.marks) { const d = distToMark(m, ...p); if (d < bestD) { bestD = d; best = [a, m]; } }
      if (best && best[0] !== selected) select(best[0], false);
      selMark = best?.[1] || null;
      if (best) { checkpoint(); down.moved = false; down.all = e.shiftKey; }   // (Shift: the whole note's marks move)
      return;
    }
    if (tool === 'pen') draft = {type: 'pen', color, width, screen: [p]};
    else if (tool !== 'text' && tool !== 'pin') draft = {type: tool, color, width, a: p, b: p};
  });
  overlay.addEventListener('pointermove', e => {
    if (!down || e.pointerId !== down.id) return;
    const p = [e.offsetX, e.offsetY];
    if (tool === 'select' && selMark) {
      const dx = p[0] - down.last[0], dy = p[1] - down.last[1];
      const move = m => { m.points = m.points.map(uv => { const s = toScreen(uv); const q = s && toUV(s[0] + dx, s[1] + dy); return q ? [q4(q[0]), q4(q[1])] : uv; }); };
      if (down.all) selected.marks.forEach(move); else move(selMark);
      down.moved = true;
    } else if (draft?.type === 'pen') { const l = draft.screen[draft.screen.length - 1]; if (Math.hypot(p[0] - l[0], p[1] - l[1]) > 2) draft.screen.push(p); }
    else if (draft) draft.b = p;
    down.last = p;
  });
  function finish(e) {
    if (!down || e.pointerId !== down.id) return;
    const d = down; down = null;
    if (tool === 'select') { if (selMark && d.moved) { touch(selected); thumb(selected); save(); } else if (selMark) undo.pop(); return; }
    let m = null;
    if (tool === 'text') { textAt(d.p); return; }
    if (tool === 'pin') m = {type: 'pin', color, width, screen: [d.p]};
    else if (draft) {
      const pts = simplify(draft.type === 'pen' ? draft.screen : outline(draft.type, draft.a, draft.b), api.flat() ? Infinity : 24);
      const span = Math.hypot(d.last[0] - d.p[0], d.last[1] - d.p[1]);
      if (draft.type === 'pen' ? pts.length > 1 : span > 4) m = {type: draft.type, color, width, screen: pts};
    }
    draft = null;
    addMark(m, tool === 'pin');
  }
  // the text tool: type on the picture where it was clicked; Enter (or clicking away) keeps it, Esc drops it
  function textAt(p) {
    const input = el('input', {className: 'textmark', placeholder: 'Text, then Enter', ariaLabel: 'Text on the picture'});
    Object.assign(input.style, {left: p[0] + 'px', top: p[1] - (12 + width * 2) + 'px', color, fontSize: 12 + width * 2 + 'px'});
    document.body.append(input);
    requestAnimationFrame(() => input.focus());
    let done = false;
    const end = keep => {
      if (done) return;
      done = true;
      const text = input.value.trim(); input.remove();
      if (keep && text) addMark({type: 'text', color, width, size: 12 + width * 2, text, screen: [p]});
    };
    input.addEventListener('keydown', e => { if (e.key === 'Enter') end(true); else if (e.key === 'Escape') end(false); });
    input.addEventListener('blur', () => end(true));
  }
  function addMark(m, focus = false) {
    if (!m) return;
    const points = m.screen.map(p => toUV(p[0], p[1])).filter(Boolean);
    if (!points.length) return;
    const fresh = !(selected && frameAt(selected.time) === frameNow());
    const a = target();
    if (!a) return;
    if (!fresh) checkpoint();
    delete m.screen;
    a.marks.push({id: uid(), ...m, points: points.map(p => [q4(p[0]), q4(p[1])])});
    touch(a); thumb(a); save();
    if (focus) requestAnimationFrame(() => document.querySelector('.card.sel textarea')?.focus({preventScroll: true}));
  }
  overlay.addEventListener('pointerup', finish);
  overlay.addEventListener('pointercancel', e => { if (down?.id === e.pointerId) { down = null; draft = null; } });
  overlay.addEventListener('wheel', e => { e.preventDefault(); api.zoom(e.deltaY, e.clientX, e.clientY); }, {passive: false});

  // ---------------------------------------------------------------- toolbar
  const tools = $('tools');
  for (const [id, icon, title] of TOOLS) tools.append(el('button', {className: 'tool', title, onclick: () => setTool(id), dataset: {tool: id}}, ico(icon)));
  tools.append(el('hr'));
  for (const c of COLORS) { const b = el('button', {className: 'swatch', title: 'Colour', onclick: () => { color = c; paintTools(); }, dataset: {color: c}}); b.style.setProperty('--c', c); tools.append(b); }
  tools.append(el('hr'));
  for (const w of WIDTHS) { const i = el('i'); i.style.height = w + 'px'; tools.append(el('button', {className: 'width', title: 'Line width ' + w, onclick: () => { width = w; paintTools(); }, dataset: {width: w}}, i)); }
  tools.append(el('hr'),
    el('button', {className: 'tool', title: 'Undo (⌘Z)', onclick: () => step(undo, redo)}, ico('undo')),
    el('button', {className: 'tool', title: 'Redo (⇧⌘Z)', onclick: () => step(redo, undo)}, ico('redo')),
    el('button', {className: 'tool', title: 'Delete the selected mark (Delete)', onclick: deleteMark}, ico('delete')),
    el('hr'),
    el('button', {className: 'tool', title: 'A note on this frame, without marks (N)', onclick: addNote}, ico('note')),
    el('button', {className: 'tool', title: 'Notes list (Shift+L)', onclick: () => setSidebar($('notes').hidden)}, ico('list')));
  function paintTools() {
    for (const b of tools.querySelectorAll('[data-tool]')) b.classList.toggle('on', b.dataset.tool === tool);
    for (const b of tools.querySelectorAll('[data-color]')) b.classList.toggle('on', b.dataset.color === color);
    for (const b of tools.querySelectorAll('[data-width]')) b.classList.toggle('on', +b.dataset.width === width);
    overlay.classList.toggle('active', on && tool !== 'look');
  }
  function setTool(t) { tool = t; if (t !== 'select') selMark = null; paintTools(); }
  function deleteMark() {
    if (!selMark || !selected) return;
    checkpoint();
    selected.marks = selected.marks.filter(m => m !== selMark); selMark = null;
    touch(selected); thumb(selected); save();
  }
  function addNote() { checkpoint(); const a = newAnnotation(); if (a) { thumb(a); select(a, false, true); } }

  // ---------------------------------------------------------------- the notes list: filters, search, order
  const list = $('notes-list');
  function setSidebar(open) { $('notes').hidden = !open || !on; document.body.classList.toggle('notes-open', !$('notes').hidden); }
  for (const id of ['f-status', 'f-author', 'f-sort']) $(id).onchange = () => renderList();
  $('f-search').oninput = () => renderList();
  const authorsOf = () => [...new Set(store.annotations.flatMap(a => [a.author, ...a.comments.map(c => c.author)]).filter(Boolean))].sort();
  function shown() {
    const st = $('f-status').value, who = $('f-author').value, q = $('f-search').value.trim().toLowerCase();
    return store.annotations.filter(a => (st === 'all' || (st === 'open') !== !!a.resolved)
      && (!who || a.author === who || a.comments.some(c => c.author === who))
      && (!q || [a.author, ...a.comments.flatMap(c => [c.text, c.author])].some(s => (s || '').toLowerCase().includes(q))));
  }
  function renderList() {
    if (!store) return;
    $('notes-version').textContent = (store.title || store.film) + ' · ' + store.version;
    checkVideo();
    renderMe();
    renderOptions();
    const who = $('f-author').value, names = authorsOf();
    $('f-author').replaceChildren(el('option', {value: '', textContent: 'Everyone'}), ...names.map(n => el('option', {value: n, textContent: n, selected: n === who})));
    const items = shown().sort($('f-sort').value === 'new' ? (a, b) => b.created.localeCompare(a.created) : (a, b) => a.time - b.time || a.created.localeCompare(b.created));
    const open = store.annotations.filter(a => !a.resolved).length, res = store.annotations.length - open;
    const v = Object.entries(store.verdicts || {}).map(([n, x]) => `${n}: ${VERDICTS[x.verdict] || x.verdict}`).join(' · ');
    $('f-count').textContent = `${open} open · ${res} resolved` + (items.length !== store.annotations.length ? ` · ${items.length} shown` : '') + (v ? ' · ' + v : '');
    list.replaceChildren(...items.map(card));
    if (!store.annotations.length) list.append(el('p', {className: 'empty', textContent: 'No notes yet. Pick a tool and draw on the picture, drop a pin (8), or press + for a note on this frame.'}));
    else if (!items.length) list.append(el('p', {className: 'empty', textContent: 'No notes match.'}));
    ticks();
  }
  function card(a) {
    const main = a.comments[0] || {text: ''}, sel = a === selected;
    const badges = [a.marks.length ? a.marks.length + (a.marks.length > 1 ? ' marks' : ' mark') : '',
      a.comments.length > 1 ? (a.comments.length - 1) + (a.comments.length > 2 ? ' replies' : ' reply') : '',
      a.resolved ? '✓ resolved' : '', a.hidden ? 'hidden' : '',
      a.prev ? `from the previous cut${a.prev.state ? ': ' + (a.prev.state === 'fixed' ? 'fixed here' : 'still open') : ''}` : ''].filter(Boolean).join(' · ');
    const who = el('span', {textContent: a.author || 'you'}); who.style.color = personColour(a.author);
    const head = el('div', {className: 'head', onclick: () => select(sel ? null : a, !sel)},
      a.thumb?.startsWith('data:image/') ? el('img', {src: a.thumb, alt: ''}) : el('div', {className: 'nothumb'}),
      el('div', {className: 'meta'},
        el('div', {}, el('b', {textContent: tc(a.time)}), ' · ', who),
        el('div', {className: 'badges', textContent: badges}),
        el('p', {className: 'first', textContent: main.text.split('\n')[0] || '(no comment yet)'})));
    const c = el('div', {className: 'card' + (sel ? ' sel' : '') + (a.resolved ? ' resolved' : '') + (a.hidden ? ' off' : '') + (a.prev ? ' prev' : '')}, head);
    c.style.setProperty('--who', personColour(a.author));
    if (!sel) return c;
    const text = el('textarea', {value: main.text, placeholder: 'What should change here? (#tags work in the search)', rows: 3});
    // (saved as typed, without redrawing the list under the cursor; the list catches up when the box is left);
    // typing pauses the film
    text.addEventListener('focus', () => api.player.pause());
    text.addEventListener('input', () => { if (!a.comments[0]) return; a.comments[0].text = text.value; a.comments[0].edited = new Date().toISOString(); touch(a); persist(); });
    text.addEventListener('change', () => save());
    c.append(text);
    for (const r of a.comments.slice(1)) { const b = el('b', {textContent: r.author + ' '}); b.style.color = personColour(r.author); c.append(el('p', {className: 'reply'}, b, el('span', {textContent: r.text}), el('small', {textContent: ' ' + r.created.slice(0, 16).replace('T', ' ')}))); }
    const reply = el('input', {placeholder: 'Reply… (Enter)'});
    reply.addEventListener('focus', () => api.player.pause());
    reply.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || !reply.value.trim()) return;
      const who = author(); if (!who) return;   // (the panel asks for the name; the reply stays typed)
      const now = new Date().toISOString();
      a.comments.push({id: uid(), author: who, text: reply.value.trim(), created: now, edited: now}); touch(a); save();
    });
    // (presets around its frame; the bar on the timeline drags to any range, I and O set its ends)
    const W = [[0, 'this frame'], [0.5, '±0.5 s'], [2, '±2 s']], cur = W.find(([w]) => a.start === snap(a.time - w) && a.end === snap(a.time + w));
    const win = el('select', {title: 'How long its marks show around its frame (or drag its bar on the timeline; I and O)'},
      ...W.map(([v, l]) => el('option', {value: v, textContent: l, selected: cur?.[0] === v})),
      cur ? null : el('option', {value: '', textContent: tc(a.start) + '–' + tc(a.end), selected: true, disabled: true}));
    win.onchange = () => { checkpoint(); a.start = snap(a.time - +win.value); a.end = snap(a.time + +win.value); touch(a); save(); };
    const hold = el('button', {textContent: 'Hold to here', title: 'Keep the marks up from its frame to the current time (or O)', onclick: () => {
      if (api.player.time <= a.time) { api.say('Move later in the film first, then press Hold to here.', 3000); return; }
      checkpoint(); a.start = Math.min(a.start, a.time); a.end = snap(api.player.time); touch(a); save(); }});
    const carried = a.prev ? [
      el('button', {textContent: 'Fixed here', title: 'This note from the previous cut is dealt with in this one', onclick: () => { checkpoint(); a.prev.state = 'fixed'; a.resolved = true; touch(a); save(); }}),
      el('button', {textContent: 'Still open', title: 'This note from the previous cut still applies', onclick: () => { checkpoint(); a.prev.state = 'open'; a.resolved = false; touch(a); save(); }})] : [];
    c.append(reply, el('div', {className: 'actions'}, ...carried,
      el('button', {textContent: a.resolved ? 'Reopen' : 'Resolve', onclick: () => { a.resolved = !a.resolved; touch(a); save(); }}),
      el('button', {textContent: a.hidden ? 'Show' : 'Hide', onclick: () => { a.hidden = !a.hidden; touch(a); save(); }}),
      el('button', {textContent: 'Jump', onclick: () => jump(a)}),
      win, hold,
      el('button', {textContent: 'Delete', className: 'danger', onclick: async () => {
        if (!await ask('Delete this note and its marks? (⌘Z brings it back.)', 'Delete', true)) return;
        checkpoint(); store.annotations = store.annotations.filter(x => x !== a); selected = null; save(); }})));
    return c;
  }
  // the notes on the scrub bar: a dot at each note's frame and a bar over its range, in lanes above the bar where
  // ranges overlap, in its author's colour. Drag the dot or the bar to move the note (its range comes along), an end of
  // the bar to change where its marks start or stop showing; frame by frame, the picture following, ⌘Z to undo.
  function ticks() {
    const box = $('ticks'), d = api.player.duration;
    box.replaceChildren();
    if (!on || !store || !isFinite(d) || d <= 0) return;
    const lanes = [], pct = t => (100 * clamp(t, 0, d) / d).toFixed(3) + '%';
    for (const a of [...store.annotations].sort((x, y) => x.start - y.start)) {
      if (a.hidden) continue;
      let lane = lanes.findIndex(end => end < a.start);
      if (lane < 0) lane = lanes.length;
      lanes[lane] = a.end;
      const cls = (a.resolved ? ' resolved' : '') + (a === selected ? ' sel' : '') + (a.prev ? ' prev' : ''), tip = tc(a.time) + ' ' + (a.author ? a.author + ': ' : '') + (a.comments[0]?.text || '');
      const bar = el('div', {className: 'span' + cls, title: tc(a.start) + '–' + tc(a.end) + ' · ' + tip},
        el('i', {className: 'edge l', dataset: {drag: 'start'}}), el('i', {className: 'edge r', dataset: {drag: 'end'}}));
      Object.assign(bar.style, {left: pct(a.start), width: `calc(${pct(a.end)} - ${pct(a.start)})`, top: (-12 - 9 * Math.min(lane, 3)) + 'px'});
      bar.style.setProperty('--who', personColour(a.author));
      bar.addEventListener('pointerdown', e => dragNote(e, a, e.target.dataset.drag || 'move'));
      const dot = el('button', {className: 'tick' + cls, title: tip});
      dot.style.left = pct(a.time); dot.style.setProperty('--who', personColour(a.author));
      dot.addEventListener('pointerdown', e => dragNote(e, a, 'move'));
      box.append(bar, dot);
    }
    box.append(el('span', {id: 'ticktip', hidden: true}));
  }
  function dragNote(e, a, what) {
    e.preventDefault(); e.stopPropagation();
    const width = $('ticks').getBoundingClientRect().width, d = api.player.duration, x0 = e.clientX;
    const o = {time: a.time, start: a.start, end: a.end}, before = JSON.stringify(store.annotations), r = fps();
    let moved = false;
    api.player.pause();
    const onMove = ev => {
      if (!moved && Math.abs(ev.clientX - x0) < 3) return;
      moved = true;
      const k = Math.round((ev.clientX - x0) / width * d * r) / r;   // whole frames
      let at;
      if (what === 'move') { const s = clamp(k, -o.start, d - o.end); a.time = snap(o.time + s); a.start = snap(o.start + s); a.end = snap(o.end + s); at = a.time; }
      else if (what === 'start') { a.start = snap(clamp(o.start + k, 0, a.end)); at = a.start; }
      else { a.end = snap(clamp(o.end + k, a.start, d)); at = a.end; }
      if (what !== 'move') a.time = clamp(o.time, a.start, a.end);   // (its frame stays inside its range)
      ticks();
      const tip = $('ticktip');
      tip.hidden = false; tip.style.left = (100 * at / d) + '%';
      tip.textContent = what === 'move' ? tc(a.time) + '  (' + tc(a.start) + '–' + tc(a.end) + ')' : (what === 'start' ? 'from ' : 'to ') + tc(at);
      if (!api.player.active.seeking) api.player.seek(at, true);
    };
    const onUp = () => {
      removeEventListener('pointermove', onMove); removeEventListener('pointerup', onUp); removeEventListener('pointercancel', onUp);
      if (!moved) { select(a); return; }
      undo.push(before); if (undo.length > 60) undo.shift(); redo = [];
      touch(a); save();
      api.player.seek(what === 'move' ? a.time : what === 'start' ? a.start : a.end);
    };
    addEventListener('pointermove', onMove); addEventListener('pointerup', onUp); addEventListener('pointercancel', onUp);
  }

  // ---------------------------------------------------------------- the notes and the video they were made on
  // (a banner that stays while notes from another video are here; × hides it, the list keeps a red reminder; notes
  // carried over from a previous cut on purpose don't raise it, they carry their own badge)
  let dismissed = false;
  function checkVideo() {
    const cur = api.identity(), made = store?.video, other = store?.foreign?.[0];
    let msg = '';
    if (other) msg = `Some of these notes were imported from ${describeVideo(other)}${store.foreign.length > 1 ? ` and ${store.foreign.length - 1} more` : ''}; you are watching ${describeVideo(cur)}.`;
    else if (sameVideo(made, cur) === false) msg = `They were made on ${describeVideo(made)}; you are watching ${describeVideo(cur)}.`;
    if (msg) msg += ' Marks and times may not line up. You can still work with them.';
    $('mismatch-text').textContent = msg;
    $('mismatch').hidden = !msg || !on || dismissed;
    const same = sameVideo(made, cur), nv = $('notes-video'), prev = store?.annotations.filter(a => a.prev).length || 0;
    nv.textContent = msg ? '⚠ notes for another video' : (same ? (cur?.sha256 ? '✓ this video (sha ' + cur.sha256.slice(0, 8) + ')' : '✓ this video') : cur ? 'video identity: unverified' : '')
      + (prev ? ` · ${prev} from the previous cut` : '');
    nv.title = msg; nv.className = msg ? 'warn' : '';
    nv.onclick = msg ? () => { dismissed = false; checkVideo(); } : null;
  }
  $('mismatch-close').onclick = () => { dismissed = true; checkVideo(); };
  $('mismatch-open').onclick = () => $('file').click();

  // ---------------------------------------------------------------- export options (kept per film in the notes)
  const optFps = () => store?.fps || null;
  function renderOptions() {
    if (document.activeElement !== $('o-starttc')) $('o-starttc').value = api.startTC();
    const auto = `auto: ${+api.fps().toFixed(3)} (${api.fpsSource()})`;
    $('o-fps').replaceChildren(el('option', {value: '', textContent: store?.fps ? 'auto' : auto}), ...RATES.map(r => el('option', {value: r, textContent: r, selected: store?.fps === r})));
  }
  $('o-starttc').onchange = e => { if (!api.setStartTC(e.target.value)) { api.say('A start timecode looks like 01:00:00:00.', 3000); e.target.value = api.startTC(); } };
  $('o-fps').onchange = e => {
    if (!store) return;
    if (+e.target.value) store.fps = +e.target.value; else delete store.fps;
    save(); api.refresh();
  };
  // the notes an export carries: all, or the open ones
  const exported = () => store.annotations.filter(a => !$('o-open').checked || !a.resolved).sort((a, b) => a.start - b.start);
  const colourOf = a => $('o-colour').value === 'author' ? authorColour(a.author, shortHash) : a.resolved ? 'Green' : a.prev?.state === 'open' ? 'Yellow' : 'Red';
  const fmtOpts = () => ({frameAt, tcAt: f => api.fmt((f + 0.5) / fps(), 'smpte'), colourOf, square: api.isSquare(), title: store.title || store.film});
  const base = () => `${safeName(store.title || store.film)}_${store.version}`;

  // ---------------------------------------------------------------- export and import
  // what a note needs and no more: defaults left out, points as one flat [u, v, u, v, …] list, pictures only when
  // asked for; one note per line (schema 2, README)
  function lean(a, pictures) {
    const c0 = a.comments[0]?.created;
    return {id: a.id, frame: frameAt(a.time), time: a.time, start: a.start, end: a.end, view: a.view,
      marks: a.marks.map(m => ({type: m.type, color: m.color, width: m.width, ...(m.type === 'text' ? {text: m.text, size: m.size} : {}), uv: m.points.flatMap(p => [q4(p[0]), q4(p[1])])})),
      comments: a.comments.map(c => ({id: c.id, author: c.author, text: c.text, created: c.created, ...(c.edited && c.edited !== c.created ? {edited: c.edited} : {})})),
      ...(a.created !== c0 ? {created: a.created} : {}), ...(a.updated !== a.created ? {updated: a.updated} : {}),
      ...(a.resolved ? {resolved: true} : {}), ...(a.hidden ? {hidden: true} : {}), ...(a.prev ? {prev: a.prev} : {}),
      ...(pictures && a.thumb ? {thumb: a.thumb} : {})};
  }
  function exportText(pictures, notes = store.annotations) {
    const head = {schema: SCHEMA, film: store.film, title: store.title, version: store.version, fps: +fps().toFixed(3), startTC: api.startTC(),
      exported: new Date().toISOString(), video: store.video || api.identity() || undefined, ...(store.foreign?.length ? {alsoFrom: store.foreign} : {}),
      ...(store.verdicts && Object.keys(store.verdicts).length ? {verdicts: store.verdicts} : {})};
    const rows = notes.map(a => JSON.stringify(lean(a, pictures)));
    return JSON.stringify({...head, annotations: []}).slice(0, -2) + (rows.length ? '\n' + rows.join(',\n') + '\n' : '') + ']}\n';
  }
  const closeMenu = () => { $('exportmenu').open = false; };
  $('notes-export').onclick = () => { closeMenu(); const txt = exportText($('notes-thumbs').checked, exported()); download(base() + '_notes.json', txt, 'application/json'); return txt; };
  $('x-csv').onclick = () => { closeMenu(); download(base() + '_notes.csv', '\uFEFF' + toCSV(exported(), fmtOpts()), 'text/csv'); };
  $('x-edl').onclick = () => { closeMenu(); download(base() + '_markers.edl', toEDL(exported(), fmtOpts()), 'text/plain'); };
  $('x-avid').onclick = () => { closeMenu(); download(base() + '_locators.txt', toAvid(exported(), fmtOpts()), 'text/plain'); };
  $('x-print').onclick = () => { closeMenu(); printReport(); };
  $('x-link').onclick = async () => {
    closeMenu();
    const code = await pack(exportText(false, exported()));
    const local = api.film()?.local, url = location.origin + location.pathname + location.search + '#' + (local || api.film()?.id === 'url' ? '' : api.film().id) + '?notes=' + code;
    if (url.length > 8000) { api.say(`Too many notes for a link (${(url.length / 1000).toFixed(0)} KB): use Export › Notes (JSON) instead.`, 5000); return; }
    try { await navigator.clipboard.writeText(url); api.say(`Link with ${exported().length} notes copied (${(url.length / 1000).toFixed(1)} KB). ` + (local ? ' Whoever opens it is asked for the video file, then gets the notes.' : ' Whoever opens it opens the video too.'), 5000); }
    catch { api.say(url, 8000); }
  };
  // the selected note's marks alone, transparent, at the source's own size: a layer over the master in an editor
  $('x-png').onclick = () => {
    closeMenu();
    const a = selected;
    if (!a?.marks.length) { api.say('Select a note with marks first.', 2500); return; }
    const [W, H] = api.sourceSize(), k = Math.max(W, H) / 1000;
    const c = el('canvas', {width: W, height: H}), g = c.getContext('2d');
    for (const m of a.marks) stroke(m.points.map(p => [p[0] * W, p[1] * H]), m, g, k);
    c.toBlob(b => download(`${base()}_${frameAt(a.time)}_marks.png`, b), 'image/png');
  };
  // what is on screen, picture and marks
  $('x-still').onclick = () => {
    closeMenu(); render();
    const c = el('canvas', {width: api.canvas.width, height: api.canvas.height}), g = c.getContext('2d');
    g.drawImage(api.canvas, 0, 0); g.drawImage(overlay, 0, 0, c.width, c.height);
    c.toBlob(b => download(`${base()}_${frameAt(api.player.time)}.png`, b), 'image/png');
  };
  // the report: a page per few notes, to print or save as PDF (the browser's own print dialog)
  function printReport() {
    const r = $('report'), notes = exported(), id = store.video || api.identity();
    const v = Object.entries(store.verdicts || {}).map(([n, x]) => `${n}: ${VERDICTS[x.verdict] || x.verdict}`).join(' · ');
    r.replaceChildren(el('h1', {textContent: (store.title || store.film) + ' · notes'}),
      el('p', {textContent: `${describeVideo(id)} · version ${store.version} · ${+fps().toFixed(3)} fps · start ${api.startTC()} · ${notes.length} notes · ${new Date().toLocaleString()}`}),
      v ? el('p', {textContent: 'Verdicts: ' + v}) : null,
      ...notes.map(a => el('section', {},
        a.thumb ? el('img', {src: a.thumb, alt: ''}) : null,
        el('div', {},
          el('h2', {textContent: `${api.fmt(a.start, 'smpte')} – ${api.fmt(a.end, 'smpte')}  ·  ${a.author || '?'}  ·  ${a.resolved ? 'resolved' : 'open'}`}),
          el('p', {className: 'where', textContent: whereWords(where(a, api.isSquare()))}),
          ...a.comments.map((c, i) => el('p', {className: i ? 'reply' : ''}, i ? el('b', {textContent: c.author + ': '}) : null, c.text || '(no comment)'))))));
    r.hidden = false; document.body.classList.add('printing');
    const done = () => { r.hidden = true; document.body.classList.remove('printing'); removeEventListener('afterprint', done); };
    addEventListener('afterprint', done);
    setTimeout(() => print(), 50);
  }

  $('notes-import').onclick = () => $('notes-file').click();
  $('notes-file').onchange = async e => { const file = e.target.files[0]; e.target.value = ''; if (file) importText(await file.text(), file.name); };
  async function importText(txt, name = '') {
    if (!store) load();
    const t = txt.trimStart();
    if (/^TITLE:|^\d{3}\s/m.test(t) && /\|M:|\|C:/.test(t) || /\.edl$/i.test(name)) return importMarkers(fromEDL(txt, markerOpts()), 'EDL');
    if (!t.startsWith('{')) { const m = fromCSV(txt, markerOpts()); if (m.length) return importMarkers(m, 'CSV'); api.say('That file is neither notes (JSON) nor markers (EDL, CSV).', 4000); return; }
    let data;
    try { data = JSON.parse(txt); } catch { api.say('That file is not a notes file (JSON).', 4000); return; }
    if (!Array.isArray(data?.annotations)) { api.say('That file holds no notes.', 4000); return; }
    // which video: by the identity the file carries (schema 2), else by the film's id and version as before
    const theirs = data.video && typeof data.video === 'object' ? data.video : null, cur = api.identity(), same = sameVideo(theirs, cur);
    let as = 'same';
    if (same === false) {
      as = await choose(`⚠ These notes are for another video.\n\nThe notes were made on:\n${describeVideo(theirs)}\n\nYou are watching:\n${describeVideo(cur)}\n\n“Previous cut” brings them in as last round's notes, each to be marked fixed here or still open. “Import anyway” keeps a warning on screen while they are here.`,
        [['prev', 'Previous cut', 'primary'], ['anyway', 'Import anyway', '']]);
      if (!as) return;
    } else if (same === null && (data.film !== store.film || data.version !== store.version) &&
      !await ask(`These notes are for ${data.film} · ${data.version}; this is ${store.film} · ${store.version}. The file stores no video identity to check against.\n\nImport them here anyway?`, 'Import anyway')) return;
    checkpoint();
    let added = 0, merged = 0;
    for (const raw of data.annotations) {
      const a = clean(raw);
      if (!a) continue;
      if (as === 'prev') { a.prev = {from: theirs?.name || data.title || '?', ...(theirs?.sha256 ? {sha256: theirs.sha256} : {})}; a.resolved = false; }
      const have = store.annotations.find(x => x.id === a.id);
      if (!have) { store.annotations.push(a); added++; continue; }
      merged++;
      const ids = new Set(have.comments.map(c => c.id));
      const comments = [...have.comments, ...a.comments.filter(c => !ids.has(c.id))];
      if (a.updated > have.updated) Object.assign(have, a);
      have.comments = comments.sort((x, y) => x.created.localeCompare(y.created));
    }
    if (data.verdicts && typeof data.verdicts === 'object' && as === 'same') store.verdicts = {...data.verdicts, ...store.verdicts};
    if (as === 'anyway') {
      store.foreign = [...(store.foreign || []).filter(v => sameVideo(v, theirs) !== true), theirs];
      dismissed = false;
    } else if (!store.video && theirs && same !== false) store.video = theirs;
    selected = null;
    if (!on) setOn(true);
    save();
    api.say(`Imported ${added} new note${added === 1 ? '' : 's'}, merged ${merged}.` + (theirs ? '' : ' (No video identity stored in that file.)'), 5000);
  }
  // markers from an editor (Resolve EDL, CSV) as notes without marks, on this film's timeline
  const markerOpts = () => ({tcToFrame: s => { const f = api.parseTC(s); return f == null ? null : f - api.parseTC(api.startTC()); }});
  function importMarkers(ms, kind) {
    if (!ms.length) { api.say(`No markers found in that ${kind}.`, 4000); return; }
    checkpoint();
    const now = new Date().toISOString(), r = fps();
    let added = 0;
    for (const m of ms) {
      if (m.frame < 0) continue;
      const id = 'mk' + shortHash(kind + m.frame + m.text);
      if (store.annotations.some(a => a.id === id)) continue;
      const who = m.author || kind, t = (m.frame + 0.5) / r;
      store.annotations.push({id, time: snap(t), start: snap(t), end: snap((m.frame + m.frames - 1 + 0.5) / r), view: null, marks: [],
        comments: [{id: uid(), author: who, text: m.text, created: now, edited: now}], author: who, created: now, updated: now,
        resolved: /green/i.test(m.colour), hidden: false, thumb: null});
      added++;
    }
    if (!on) setOn(true);
    save();
    api.say(`${added} marker${added === 1 ? '' : 's'} from the ${kind} became notes (start timecode ${api.startTC()}).`, 5000);
  }
  // (an imported file is someone else's data: keep only the fields we know, with the types we expect)
  function clean(a) {
    if (!a || typeof a !== 'object' || typeof a.id !== 'string' || !isFinite(a.time)) return null;
    const str = v => typeof v === 'string' ? v.slice(0, 5000) : '';
    const num = (v, d = 0) => v != null && isFinite(+v) ? +v : d;
    const now = new Date().toISOString();
    const comments = (Array.isArray(a.comments) ? a.comments : []).filter(c => c && typeof c === 'object')
      .map(c => ({id: str(c.id) || uid(), author: str(c.author) || '?', text: str(c.text), created: str(c.created) || now, edited: str(c.edited) || str(c.created) || now}));
    if (!comments.length) comments.push({id: uid(), author: str(a.author) || '?', text: '', created: now, edited: now});
    // (points: schema 2's flat uv list, or schema 1's [[u, v], …])
    const pairs = m => Array.isArray(m.uv) ? m.uv.slice(0, 10000).reduce((o, x, i, l) => (i % 2 ? o : o.concat([[l[i], l[i + 1]]])), []) : Array.isArray(m.points) ? m.points : null;
    const marks = (Array.isArray(a.marks) ? a.marks : []).filter(m => m && MARK_TYPES.includes(m.type) && pairs(m))
      .map(m => ({id: str(m.id) || uid(), type: m.type, color: /^#[0-9a-f]{3,8}$/i.test(m.color) ? m.color : '#ff4d4d', width: num(m.width, 4),
        ...(m.type === 'text' ? {text: str(m.text).slice(0, 300), size: num(m.size, 20)} : {}),
        points: pairs(m).filter(p => Array.isArray(p) && isFinite(p[0]) && isFinite(p[1])).slice(0, 5000).map(p => [+p[0], +p[1]])}));
    const v = a.view && typeof a.view === 'object' ? a.view : null;
    const view = !v ? null : v.mode === 'flat' ? {mode: 'flat', zoom: clamp(num(v.zoom, 1), 1, 16), cx: num(v.cx, 0.5), cy: num(v.cy, 0.5)}
      : {yaw: num(v.yaw), pitch: num(v.pitch, 24), fov: num(v.fov, 110), lens: num(v.lens, 1) === 0.5 ? 0.5 : 1, tilt: num(v.tilt, 15),
        seat: v.seat?.centre ? {centre: true} : {row: num(v.seat?.row, 8), x: num(v.seat?.x)}};
    const created = str(a.created) || comments[0].created;
    const prev = a.prev && typeof a.prev === 'object' ? {from: str(a.prev.from), ...(a.prev.sha256 ? {sha256: str(a.prev.sha256)} : {}), ...(['fixed', 'open'].includes(a.prev.state) ? {state: a.prev.state} : {})} : null;
    return migrate({id: a.id.slice(0, 64), time: num(a.time), start: a.start == null ? null : num(a.start), end: a.end == null ? null : num(a.end),
      window: num(a.window, 0.5), holdUntil: a.holdUntil == null ? null : num(a.holdUntil), marks, comments, view,
      author: str(a.author) || comments[0].author, created, updated: str(a.updated) || created,
      resolved: !!a.resolved, hidden: !!a.hidden, thumb: str(a.thumb).startsWith('data:image/') ? a.thumb.slice(0, 60000) : null, ...(prev ? {prev} : {})});
  }
  $('notes-close').onclick = () => setSidebar(false);

  // ---------------------------------------------------------------- the mode and its keys
  function setOn(v) {
    on = v;
    $('review').setAttribute('aria-pressed', String(on));
    tools.hidden = !on;
    document.body.classList.toggle('reviewing', on);
    if (on) { api.player.pause(); if (!store) load(); setSidebar(true); }
    else { setSidebar(false); draft = null; selMark = null; down = null; }
    paintTools(); ticks(); if (store) checkVideo();
  }
  $('review').onclick = () => setOn(!on);
  addEventListener('keydown', e => {
    const t = e.target.tagName;
    if (t === 'TEXTAREA' || t === 'SELECT' || (t === 'INPUT' && e.target.type !== 'range') || document.querySelector('dialog[open]')) return;
    const k = e.key.toLowerCase(), mod = e.metaKey || e.ctrlKey;
    if (k === 'c' && !mod) { setOn(!on); e.preventDefault(); return; }
    if (!on) return;
    if (mod && k === 'z') { step(e.shiftKey ? redo : undo, e.shiftKey ? undo : redo); e.preventDefault(); }
    else if (mod && k === 'y') { step(redo, undo); e.preventDefault(); }
    else if (mod) return;
    else if (k >= '1' && k <= '8' && k.length === 1) setTool(TOOLS[+k - 1][0]);
    else if (k === 'delete' || k === 'backspace') { deleteMark(); e.preventDefault(); }
    else if (k === 'escape') { selMark = null; draft = null; }
    else if (k === 'n') addNote();
    else if (k === 'l' && e.shiftKey) setSidebar($('notes').hidden);
    else if (k === 'i' || k === 'o') {
      if (e.shiftKey) { if (selected) { api.player.pause(); api.player.seek(k === 'i' ? selected.start : selected.end); } }
      else setInOut(k === 'i' ? 'in' : 'out');
    }
  });
  paintTools();

  return {
    render,
    filmChanged() { store = null; if (on) load(); else $('mismatch').hidden = true; },
    timeline(full) { if (full && store) renderList(); else ticks(); },
    // the playing video's identity is known (hashing a local file takes a moment after it opens)
    identityReady() { if (!store) { if (on) load(); return; } if (!store.video && api.identity()) { store.video = api.identity(); persist(); } renderList(); },
    get on() { return on; },
    setOn,
    fpsSet: optFps,
    selectedRange: () => selected ? [selected.start, selected.end] : null,
    // the notes showing now, where on the master (the dome map)
    notesHere: () => on && store ? store.annotations.filter(a => visible(a) && a.marks.length).map(a => ({...where(a, false), color: a.marks[0].color})) : [],
    // notes from a link (#…?notes=): offered once the video is open
    async offerShared(txt) { await importText(txt, 'link'); },
    // (for checking from the console)
    debug: {get store() { return store; }, importText, exportText, toUV, toScreen, setOn, setTool, select: a => select(a, false)},
  };
}
