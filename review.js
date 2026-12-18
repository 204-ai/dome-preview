// Review mode: notes on the film, frame by frame, anchored to the dome. Each annotation has a frame, the view it was
// made from, marks (pen, arrow, rectangle, ellipse, text) kept in master UV so they stay on the picture whatever the
// seat or the head does, and a comment thread. Saved in localStorage per film and version; exported and imported as
// JSON (the schema is in the README).
import {screenToUV, uvToScreen} from './dome.js';

const FPS = 30, SCHEMA = 1;
const COLORS = ['#ff4d4d', '#ffd23f', '#4dd0ff', '#6cff6c', '#ffffff'];
const WIDTHS = [2, 4, 8];
const TOOLS = [['look', '✋', 'Look around (1)'], ['select', '⬚', 'Select, move, delete a mark (2)'], ['pen', '✎', 'Pen (3)'],
  ['arrow', '↗', 'Arrow (4)'], ['rect', '▭', 'Rectangle (5)'], ['ellipse', '◯', 'Ellipse (6)'], ['text', 'T', 'Text (7)']];
const $ = id => document.getElementById(id);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const tc = t => { const f = Math.floor(t * FPS + 1e-4); return Math.floor(f / FPS / 60) + ':' + String(Math.floor(f / FPS) % 60).padStart(2, '0') + ':' + String(f % FPS).padStart(2, '0'); };
const el = (tag, {dataset, ...props} = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  Object.assign(n.dataset, dataset);
  n.append(...kids.filter(k => k != null));
  return n;
};

// a short stable hash (FNV-1a) for films without a "version"
export function shortHash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export function initReview(api) {
  const overlay = $('marks'), ctx = overlay.getContext('2d');
  let on = false, tool = 'pen', color = COLORS[0], width = WIDTHS[1];
  let store = null, key = '', selected = null, selMark = null, draft = null, undo = [], redo = [];

  // ---------------------------------------------------------------- storage
  function load() {
    const f = api.film();
    if (!f) return;
    key = 'dome-review:' + f.id + ':' + f.version;
    try { store = JSON.parse(localStorage.getItem(key)); } catch { store = null; }
    if (!store || !Array.isArray(store.annotations)) store = {schema: SCHEMA, film: f.id, title: f.title, version: f.version, annotations: []};
    selected = selMark = null; undo = []; redo = [];
    renderList();
  }
  function persist() {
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
  function author() {
    let name = localStorage.getItem('dome-author');
    while (!name) {
      name = (prompt('Your name, shown with your notes:') || '').trim();
      if (!name) return null;
      localStorage.setItem('dome-author', name);
    }
    return name;
  }

  // ---------------------------------------------------------------- annotations
  const frameNow = () => Math.floor(api.player.time * FPS + 1e-4);
  function newAnnotation() {
    const who = author();
    if (!who) return null;
    const v = api.view, s = api.seat(), now = new Date().toISOString(), frame = frameNow();
    const a = {id: uid(), frame, time: +(api.player.time).toFixed(3), window: 0.5, holdUntil: null,
      view: {yaw: +v.yaw.toFixed(2), pitch: +v.pitch.toFixed(2), fov: +v.fov.toFixed(2), lens: v.lens ?? 1, tilt: api.dome().tilt, guides: api.guides(),
        seat: s.centre ? {centre: true} : {row: +s.row.toFixed(3), x: +s.x.toFixed(3)}, eye: api.eyeWorld().map(c => +c.toFixed(3))},
      marks: [], comments: [{id: uid(), author: who, text: '', created: now, edited: now}],
      author: who, created: now, updated: now, resolved: false, hidden: false, thumb: null};
    store.annotations.push(a);
    return a;
  }
  // marks drawn now go to the selected annotation if it is at this frame, else to a new one
  function target() {
    if (selected && selected.frame === frameNow()) return selected;
    checkpoint();
    const a = newAnnotation();
    if (a) select(a, false);
    return a;
  }
  const visible = a => !a.hidden && (Math.abs(api.player.time - a.time) <= (a.window ?? 0.5) + 1e-3 ||
    (a.holdUntil != null && api.player.time >= a.time - 1e-3 && api.player.time <= a.holdUntil + 1e-3));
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
    api.player.seek((a.frame + 0.5) / FPS);
    const v = a.view;
    if (v) { api.setLens(v.lens ?? 1, v.fov); Object.assign(api.view, {yaw: v.yaw, pitch: v.pitch, fov: v.fov}); if (v.seat) api.setSeat({...v.seat}); }
  }
  function touch(a) { a.updated = new Date().toISOString(); }

  // ---------------------------------------------------------------- geometry
  const dims = () => [overlay.clientWidth, overlay.clientHeight];
  const toUV = (x, y) => { const [w, h] = dims(); return screenToUV(x, y, api.view, api.dome(), w, h); };
  const toScreen = uv => { const [w, h] = dims(); return uvToScreen(uv, api.view, api.dome(), w, h); };
  // shapes are kept as points along their outline, so they bend with the dome like the picture under them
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
  const projected = m => m.points.map(toScreen);
  function distToMark(m, x, y) {
    const p = projected(m);
    if (m.type === 'text') { if (!p[0]) return Infinity; const w = m.text.length * m.size * 0.6; return (x >= p[0][0] - 4 && x <= p[0][0] + w + 4 && y >= p[0][1] - m.size && y <= p[0][1] + 6) ? 0 : Infinity; }
    let best = Infinity;
    for (let i = 1; i < p.length; i++) {
      const a = p[i - 1], b = p[i];
      if (!a || !b) continue;
      const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l)) : 0;
      best = Math.min(best, Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy));
    }
    return best;
  }

  // ---------------------------------------------------------------- drawing
  function stroke(pts, m) {
    ctx.strokeStyle = m.color; ctx.fillStyle = m.color; ctx.lineWidth = m.width; ctx.lineCap = ctx.lineJoin = 'round';
    if (m.type === 'text') {
      if (!pts[0]) return;
      ctx.font = `600 ${m.size}px -apple-system, system-ui, sans-serif`;
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.strokeText(m.text, pts[0][0], pts[0][1]); ctx.fillText(m.text, pts[0][0], pts[0][1]);
      return;
    }
    ctx.beginPath();
    let pen = false;
    for (const p of pts) { if (!p) { pen = false; continue; } if (pen) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); pen = true; }
    ctx.stroke();
    if (m.type === 'arrow') {
      const b = pts[pts.length - 1], a = b && pts.slice(0, -1).reverse().find(p => p && Math.hypot(p[0] - b[0], p[1] - b[1]) > 4);
      if (a && b) {
        const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), L = 10 + m.width * 2;
        ctx.beginPath();
        ctx.moveTo(b[0] - L * Math.cos(ang - 0.45), b[1] - L * Math.sin(ang - 0.45)); ctx.lineTo(b[0], b[1]);
        ctx.lineTo(b[0] - L * Math.cos(ang + 0.45), b[1] - L * Math.sin(ang + 0.45)); ctx.stroke();
      }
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
          const x0 = Math.min(...xs) - 6, y0 = Math.min(...ys) - (m.type === 'text' ? m.size + 4 : 6);
          const x1 = (m.type === 'text' ? xs[0] + m.text.length * m.size * 0.6 : Math.max(...xs)) + 6, y1 = Math.max(...ys) + 6;
          ctx.globalAlpha = 1; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1; ctx.setLineDash([4, 4]); ctx.strokeRect(x0, y0, x1 - x0, y1 - y0); ctx.setLineDash([]);
        }
      }
    }
    ctx.globalAlpha = 1;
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
      if (best) { checkpoint(); down.moved = false; }
      return;
    }
    if (tool === 'pen') draft = {type: 'pen', color, width, screen: [p]};
    else if (tool !== 'text') draft = {type: tool, color, width, a: p, b: p};
  });
  overlay.addEventListener('pointermove', e => {
    if (!down || e.pointerId !== down.id) return;
    const p = [e.offsetX, e.offsetY];
    if (tool === 'select' && selMark) {
      const dx = p[0] - down.last[0], dy = p[1] - down.last[1];
      selMark.points = selMark.points.map(uv => { const s = toScreen(uv); return s ? (toUV(s[0] + dx, s[1] + dy) || uv) : uv; });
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
    if (tool === 'text') {
      const text = (prompt('Text on the picture:') || '').trim();
      if (text) m = {type: 'text', color, width, size: 12 + width * 2, text, screen: [d.p]};
    } else if (draft) {
      const pts = draft.type === 'pen' ? draft.screen : outline(draft.type, draft.a, draft.b);
      const span = Math.hypot(d.last[0] - d.p[0], d.last[1] - d.p[1]);
      if (draft.type === 'pen' ? pts.length > 1 : span > 4) m = {type: draft.type, color, width, screen: pts};
    }
    draft = null;
    if (!m) return;
    const points = m.screen.map(p => toUV(p[0], p[1])).filter(Boolean);
    if (!points.length) return;
    const fresh = !(selected && selected.frame === frameNow());
    const a = target();
    if (!a) return;
    if (!fresh) checkpoint();
    delete m.screen;
    a.marks.push({id: uid(), ...m, points: points.map(p => [+p[0].toFixed(6), +p[1].toFixed(6)])});
    touch(a); thumb(a); save();
  }
  overlay.addEventListener('pointerup', finish);
  overlay.addEventListener('pointercancel', e => { if (down?.id === e.pointerId) { down = null; draft = null; } });
  overlay.addEventListener('wheel', e => { e.preventDefault(); api.zoom(e.deltaY); }, {passive: false});

  // ---------------------------------------------------------------- toolbar
  const tools = $('tools');
  for (const [id, icon, title] of TOOLS) tools.append(el('button', {className: 'tool', title, textContent: icon, onclick: () => setTool(id), dataset: {tool: id}}));
  tools.append(el('hr'));
  for (const c of COLORS) { const b = el('button', {className: 'swatch', title: 'Colour', onclick: () => { color = c; paintTools(); }, dataset: {color: c}}); b.style.setProperty('--c', c); tools.append(b); }
  tools.append(el('hr'));
  for (const w of WIDTHS) { const i = el('i'); i.style.height = w + 'px'; tools.append(el('button', {className: 'width', title: 'Line width ' + w, onclick: () => { width = w; paintTools(); }, dataset: {width: w}}, i)); }
  tools.append(el('hr'),
    el('button', {className: 'tool', title: 'Undo (⌘Z)', textContent: '↶', onclick: () => step(undo, redo)}),
    el('button', {className: 'tool', title: 'Redo (⇧⌘Z)', textContent: '↷', onclick: () => step(redo, undo)}),
    el('button', {className: 'tool', title: 'Delete the selected mark (Delete)', textContent: '⌫', onclick: deleteMark}),
    el('hr'),
    el('button', {className: 'tool', title: 'A note on this frame, without marks (N)', textContent: '+', onclick: addNote}),
    el('button', {className: 'tool', title: 'Notes list (L)', textContent: '☰', onclick: () => setSidebar($('notes').hidden)}));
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

  // ---------------------------------------------------------------- the notes list
  const list = $('notes-list');
  function setSidebar(open) { $('notes').hidden = !open || !on; document.body.classList.toggle('notes-open', !$('notes').hidden); }
  function renderList() {
    if (!store) return;
    $('notes-version').textContent = (store.title || store.film) + ' · ' + store.version;
    $('notes-name').textContent = localStorage.getItem('dome-author') || 'Set your name';
    const items = [...store.annotations].sort((a, b) => a.time - b.time || a.created.localeCompare(b.created));
    list.replaceChildren(...items.map(card));
    if (!items.length) list.append(el('p', {className: 'empty', textContent: 'No notes yet. Pick a tool and draw on the picture, or press + for a note on this frame.'}));
    ticks();
  }
  function card(a) {
    const main = a.comments[0] || {text: ''}, sel = a === selected;
    const badges = [a.marks.length ? a.marks.length + (a.marks.length > 1 ? ' marks' : ' mark') : '',
      a.comments.length > 1 ? (a.comments.length - 1) + (a.comments.length > 2 ? ' replies' : ' reply') : '',
      a.resolved ? '✓ resolved' : '', a.hidden ? 'hidden' : ''].filter(Boolean).join(' · ');
    const head = el('div', {className: 'head', onclick: () => select(sel ? null : a, !sel)},
      a.thumb?.startsWith('data:image/') ? el('img', {src: a.thumb, alt: ''}) : el('div', {className: 'nothumb'}),
      el('div', {className: 'meta'},
        el('div', {}, el('b', {textContent: tc(a.time)}), ' · ', el('span', {textContent: a.author})),
        el('div', {className: 'badges', textContent: badges}),
        el('p', {className: 'first', textContent: main.text.split('\n')[0] || '(no comment yet)'})));
    const c = el('div', {className: 'card' + (sel ? ' sel' : '') + (a.resolved ? ' resolved' : '') + (a.hidden ? ' off' : '')}, head);
    if (!sel) return c;
    const text = el('textarea', {value: main.text, placeholder: 'What should change here?', rows: 3});
    // (saved as typed, without redrawing the list under the cursor; the list catches up when the box is left)
    text.addEventListener('input', () => { if (!a.comments[0]) return; a.comments[0].text = text.value; a.comments[0].edited = new Date().toISOString(); touch(a); persist(); });
    text.addEventListener('change', () => save());
    c.append(text);
    for (const r of a.comments.slice(1)) c.append(el('p', {className: 'reply'}, el('b', {textContent: r.author + ' '}), el('span', {textContent: r.text}), el('small', {textContent: ' ' + r.created.slice(0, 16).replace('T', ' ')})));
    const reply = el('input', {placeholder: 'Reply… (Enter)'});
    reply.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || !reply.value.trim()) return;
      const who = author(); if (!who) return;
      const now = new Date().toISOString();
      a.comments.push({id: uid(), author: who, text: reply.value.trim(), created: now, edited: now}); touch(a); save();
    });
    const win = el('select', {title: 'How long its marks show around its frame'},
      ...[[0, 'this frame'], [0.5, '±0.5 s'], [2, '±2 s']].map(([v, l]) => el('option', {value: v, textContent: l, selected: (a.window ?? 0.5) === v})));
    win.onchange = () => { a.window = +win.value; touch(a); save(); };
    const hold = a.holdUntil != null
      ? el('button', {textContent: 'Held to ' + tc(a.holdUntil) + ' ✕', title: 'Stop holding the marks', onclick: () => { a.holdUntil = null; touch(a); save(); }})
      : el('button', {textContent: 'Hold to here', title: 'Keep the marks up from its frame to the current time', onclick: () => {
        if (api.player.time <= a.time) { api.say('Move later in the film first, then press Hold to here.', 3000); return; }
        a.holdUntil = +api.player.time.toFixed(3); touch(a); save(); }});
    c.append(reply, el('div', {className: 'actions'},
      el('button', {textContent: a.resolved ? 'Reopen' : 'Resolve', onclick: () => { a.resolved = !a.resolved; touch(a); save(); }}),
      el('button', {textContent: a.hidden ? 'Show' : 'Hide', onclick: () => { a.hidden = !a.hidden; touch(a); save(); }}),
      el('button', {textContent: 'Jump', onclick: () => jump(a)}),
      win, hold,
      el('button', {textContent: 'Delete', className: 'danger', onclick: () => {
        if (!confirm('Delete this note and its marks?')) return;
        checkpoint(); store.annotations = store.annotations.filter(x => x !== a); selected = null; save(); }})));
    return c;
  }
  // the notes as small marks on the scrub bar
  function ticks() {
    const box = $('ticks'), d = api.player.duration;
    box.replaceChildren();
    if (!on || !store || !isFinite(d) || d <= 0) return;
    for (const a of store.annotations) {
      if (a.hidden) continue;
      const b = el('button', {className: 'tick' + (a.resolved ? ' resolved' : '') + (a === selected ? ' sel' : ''), title: tc(a.time) + ' ' + (a.comments[0]?.text || ''), onclick: () => select(a)});
      b.style.left = (100 * a.time / d).toFixed(3) + '%';
      box.append(b);
    }
  }

  // ---------------------------------------------------------------- export and import
  $('notes-export').onclick = () => {
    const authors = [...new Set(store.annotations.flatMap(a => a.comments.map(c => c.author)))];
    const out = {schema: SCHEMA, film: store.film, title: store.title, version: store.version, fps: FPS, exported: new Date().toISOString(), authors, annotations: store.annotations};
    const url = URL.createObjectURL(new Blob([JSON.stringify(out, null, 1)], {type: 'application/json'}));
    const link = el('a', {href: url, download: `${store.film}_${store.version}_notes.json`});
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    return out;
  };
  $('notes-import').onclick = () => $('notes-file').click();
  $('notes-file').onchange = async e => { const file = e.target.files[0]; e.target.value = ''; if (file) importText(await file.text()); };
  function importText(txt) {
    let data;
    try { data = JSON.parse(txt); } catch { api.say('That file is not a notes file (JSON).', 4000); return; }
    if (!Array.isArray(data?.annotations)) { api.say('That file holds no notes.', 4000); return; }
    if ((data.film !== store.film || data.version !== store.version) &&
      !confirm(`These notes are for ${data.film} · ${data.version}; this is ${store.film} · ${store.version}. Import them here anyway?`)) return;
    checkpoint();
    let added = 0, merged = 0;
    for (const raw of data.annotations) {
      const a = clean(raw);
      if (!a) continue;
      const have = store.annotations.find(x => x.id === a.id);
      if (!have) { store.annotations.push(a); added++; continue; }
      merged++;
      const ids = new Set(have.comments.map(c => c.id));
      const comments = [...have.comments, ...a.comments.filter(c => !ids.has(c.id))];
      if (a.updated > have.updated) Object.assign(have, a);
      have.comments = comments.sort((x, y) => x.created.localeCompare(y.created));
    }
    selected = null;
    save();
    api.say(`Imported ${added} new note${added === 1 ? '' : 's'}, merged ${merged}.`, 4000);
  }
  // (an imported file is someone else's data: keep only the fields we know, with the types we expect)
  function clean(a) {
    if (!a || typeof a !== 'object' || typeof a.id !== 'string' || !isFinite(a.time)) return null;
    const str = v => typeof v === 'string' ? v.slice(0, 5000) : '';
    const num = (v, d = 0) => v != null && isFinite(+v) ? +v : d;
    const now = new Date().toISOString();
    const comments = (Array.isArray(a.comments) ? a.comments : []).filter(c => c && typeof c === 'object')
      .map(c => ({id: str(c.id) || uid(), author: str(c.author) || '?', text: str(c.text), created: str(c.created) || now, edited: str(c.edited) || now}));
    if (!comments.length) comments.push({id: uid(), author: str(a.author) || '?', text: '', created: now, edited: now});
    const marks = (Array.isArray(a.marks) ? a.marks : []).filter(m => m && ['pen', 'arrow', 'rect', 'ellipse', 'text'].includes(m.type) && Array.isArray(m.points))
      .map(m => ({id: str(m.id) || uid(), type: m.type, color: /^#[0-9a-f]{3,8}$/i.test(m.color) ? m.color : '#ff4d4d', width: num(m.width, 4),
        ...(m.type === 'text' ? {text: str(m.text).slice(0, 300), size: num(m.size, 20)} : {}),
        points: m.points.filter(p => Array.isArray(p) && isFinite(p[0]) && isFinite(p[1])).slice(0, 5000).map(p => [+p[0], +p[1]])}));
    const v = a.view && typeof a.view === 'object' ? a.view : null;
    return {id: a.id.slice(0, 64), frame: Math.round(num(a.frame, a.time * FPS)), time: num(a.time), window: num(a.window, 0.5),
      holdUntil: a.holdUntil == null ? null : num(a.holdUntil), marks, comments,
      view: v && {yaw: num(v.yaw), pitch: num(v.pitch, 24), fov: num(v.fov, 110), lens: num(v.lens, 1) === 0.5 ? 0.5 : 1, tilt: num(v.tilt, 15), guides: !!v.guides,
        seat: v.seat?.centre ? {centre: true} : {row: num(v.seat?.row, 8), x: num(v.seat?.x)}, eye: Array.isArray(v.eye) ? v.eye.slice(0, 3).map(c => num(c)) : null},
      author: str(a.author) || comments[0].author, created: str(a.created) || now, updated: str(a.updated) || now,
      resolved: !!a.resolved, hidden: !!a.hidden, thumb: str(a.thumb).startsWith('data:image/') ? a.thumb.slice(0, 60000) : null};
  }
  $('notes-close').onclick = () => setSidebar(false);
  $('notes-name').onclick = () => { const n = (prompt('Your name, shown with your notes:', localStorage.getItem('dome-author') || '') || '').trim(); if (n) { localStorage.setItem('dome-author', n); renderList(); } };

  // ---------------------------------------------------------------- the mode and its keys
  function setOn(v) {
    on = v;
    $('review').setAttribute('aria-pressed', String(on));
    tools.hidden = !on;
    document.body.classList.toggle('reviewing', on);
    if (on) { api.player.pause(); if (!store) load(); setSidebar(true); }
    else { setSidebar(false); draft = null; selMark = null; down = null; }
    paintTools(); ticks();
  }
  $('review').onclick = () => setOn(!on);
  addEventListener('keydown', e => {
    const t = e.target.tagName;
    if (t === 'TEXTAREA' || t === 'SELECT' || (t === 'INPUT' && e.target.type !== 'range')) return;
    const k = e.key.toLowerCase(), mod = e.metaKey || e.ctrlKey;
    if (k === 'c' && !mod) { setOn(!on); e.preventDefault(); return; }
    if (!on) return;
    if (mod && k === 'z') { step(e.shiftKey ? redo : undo, e.shiftKey ? undo : redo); e.preventDefault(); }
    else if (mod && k === 'y') { step(redo, undo); e.preventDefault(); }
    else if (mod) return;
    else if (k >= '1' && k <= '7' && k.length === 1) setTool(TOOLS[+k - 1][0]);
    else if (k === 'delete' || k === 'backspace') { deleteMark(); e.preventDefault(); }
    else if (k === 'escape') { selMark = null; draft = null; }
    else if (k === 'n') addNote();
    else if (k === 'l') setSidebar($('notes').hidden);
    else if (k === ',' || k === '.') { api.player.pause(); api.player.seek((frameNow() + (k === '.' ? 1 : -1) + 0.5) / FPS); }
  });
  paintTools();

  return {
    render,
    filmChanged() { store = null; if (on) load(); },
    timeline: ticks,
    get on() { return on; },
    // (for checking from the console)
    debug: {get store() { return store; }, importText, toUV, toScreen, setOn, setTool},
  };
}
