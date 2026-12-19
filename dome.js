// The seat view: for every screen pixel, the ray from the visitor's eye meets the tilted dome shell, and the shell
// point's direction from the dome's centre picks the master pixel (IMERSA master: equidistant fisheye, zenith at the
// centre, front at the bottom). Below the dome's rim is the dark room. No lighting: the picture is the master.
// With guides on, thin lines show the rim (spring line), 30° and 60° above it, the meridian through the front, the
// zenith and a wedge at the front; under the rim a dim room (the floor, the raked rows, the dome's wall).
//
// The lens maps the view onto the flat screen as drift-seat-view.py's --lens does: a point θ off the view's axis lands
// at r = f·tan(k·θ)/k. k = 1 is the rectilinear view (straight lines straight; what a flat window onto the dome
// shows), 0.5 the stereographic one (gentler edges: past ~110° wide the rectilinear view stretches its edges about
// 3×, softening the picture there).
// A last ±1-code triangular dither on the colour breaks up the 8-bit steps where the picture is magnified.
//
// World frame (metres): x = the audience's right, y = forward (toward the front of the dome), z = up.

import {Y0, R, ROW_PITCH, RAKE} from './venue.js';

const VERT = 'attribute vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }';
const FRAG = `precision highp float;
uniform sampler2D film;
uniform vec2 res;
uniform float focal;          // pixels: r = focal·tan(lens·θ)/lens
uniform float lens;           // k: 1 rectilinear … 0.5 stereographic
uniform float dither;         // 1: ±1 code of triangular noise on the result
uniform vec3 camR, camU, camF; // the head: right, up, forward
uniform vec3 eye;             // the eye, relative to the dome's centre
uniform float radius;
uniform vec3 axis, front, right; // the dome: its zenith axis, the rim's front direction, the audience's right
uniform float centreZ;        // the dome's centre above the floor
uniform float guides;         // 1: draw the dome's lines and the room; 0: the bare seat view
uniform float flatOn;         // 1: no dome, the frame laid flat into frect (a normal video player)
uniform vec4 frect;           // flat: the picture's left, top, width, height in canvas pixels (from the top left)
const float Y0 = ${Y0.toFixed(4)}, RISE = ${(ROW_PITCH * Math.tan(RAKE * Math.PI / 180)).toFixed(6)};
const vec3 ROOM = vec3(6., 6., 7.) / 255.;

// a line about one pixel wide where v == k
float line(float v, float k) { return 1. - smoothstep(.6, 1.6, abs(v - k) / max(fwidth(v), 1e-6)); }

// the dark room under the rim: floor, the raked rows' platforms (as in the venue) and the dome's wall
vec3 room(vec3 w, float tWall) {
  vec3 e = eye + vec3(0., 0., centreZ);
  float best = tWall; float shade = .07;
  if (w.z < 0.) { float t = -e.z / w.z; if (t < best) { best = t; shade = .085; } }
  for (int i = 1; i < 10; i++) {
    float fi = float(i), top = fi * RISE, yFront = -(Y0 + fi) + .15;
    float hx = sqrt(max(0., (${R.toFixed(2)} - .8) * (${R.toFixed(2)} - .8) - (Y0 + fi) * (Y0 + fi))) - .3;
    if (w.z < 0.) {  // the tread
      float t = (top - e.z) / w.z; vec3 p = e + w * t;
      if (t > 0. && t < best && p.y >= yFront - 1. && p.y <= yFront && abs(p.x) <= hx) { best = t; shade = .13 + .035 * mod(fi, 2.); }
    }
    if (abs(w.y) > 1e-5) {  // the riser, facing the front
      float t = (yFront - e.y) / w.y; vec3 p = e + w * t;
      if (t > 0. && t < best && p.z >= 0. && p.z <= top && abs(p.x) <= hx) { best = t; shade = .09; }
    }
  }
  return vec3(shade) * vec3(1., 1., 1.08);
}

// interleaved gradient noise (Jimenez 2014): an even, blue-ish spread of thresholds over the screen
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }

void main() {
  if (flatOn > .5) {
    vec2 uv = (vec2(gl_FragCoord.x, res.y - gl_FragCoord.y) - frect.xy) / frect.zw;
    bool inside = uv.x >= 0. && uv.x <= 1. && uv.y >= 0. && uv.y <= 1.;
    vec3 c = inside ? texture2D(film, uv).rgb : vec3(0.);
    c += dither * (ign(gl_FragCoord.xy) + ign(gl_FragCoord.xy + vec2(47., 17.)) - 1.) / 255.;
    gl_FragColor = vec4(c, 1.);
    return;
  }
  vec2 p = gl_FragCoord.xy - .5 * res;
  float rho = length(p) / focal, th = atan(lens * rho) / lens;   // θ off the view's axis
  vec2 q = rho > 0. ? p / length(p) * sin(th) : vec2(0.);
  vec3 w = normalize(camR * q.x + camU * q.y + camF * cos(th));
  vec3 col = ROOM;
  float b = dot(w, eye);
  float disc = b * b - (dot(eye, eye) - radius * radius);
  float t = -b + sqrt(max(disc, 0.));
  vec3 d = (eye + w * t) / radius;
  float s = dot(d, axis), sx = dot(d, right), sf = dot(d, front);
  if (disc >= 0. && t > 0. && s >= 0.) {
    float r = (1. - asin(min(s, 1.)) / 1.5707963268) * .5;
    float az = atan(sx, sf);
    col = texture2D(film, vec2(.5 + r * sin(az), .5 + r * cos(az))).rgb;
  } else if (guides > .5) {
    // under the spring line: the wall (a little lighter just below the rim) unless the floor or a row is nearer
    col = room(w, disc >= 0. && t > 0. ? t : 1e9);
    if (disc >= 0. && t > 0.) col += vec3(.07, .06, .045) * smoothstep(-.08, 0., s);
  }
  if (guides > .5 && disc >= 0. && t > 0.) {
    float el = asin(clamp(s, -1., 1.)), az = atan(sx, sf);
    float g = .22 * (line(s, .5) + line(s, .8660254));             // 30° and 60° above the rim
    g += .22 * line(sx, 0.) * step(0., s);                          // the meridian through the front and the zenith
    g += .3 * line(s, .99939) + .3 * line(sf, 0.) * step(.99756, s); // the zenith: a small ring and a cross
    g += .45 * step(abs(az - .5235988 * floor(az / .5235988 + .5)), .006) * step(s, .035) * step(0., s); // ticks every 30° on the rim
    float rim = line(s, 0.);
    float arrow = step(0., el) * step(el, .07) * step(abs(az), el * .6);  // FRONT: a wedge standing on the rim
    col = mix(col, vec3(.92, .94, 1.), min(g, 1.));
    col = mix(col, vec3(1., .78, .38), min(.85 * rim + .8 * arrow, 1.));
  }
  col += dither * (ign(gl_FragCoord.xy) + ign(gl_FragCoord.xy + vec2(47., 17.)) - 1.) / 255.;
  gl_FragColor = vec4(col, 1.);
}`;

export function createDome(canvas) {
  const gl = canvas.getContext('webgl', {alpha: false, antialias: false, preserveDrawingBuffer: true});
  if (!gl) return null;
  // (fwidth for the guide lines; without the extension they are drawn a fixed width)
  const derivatives = gl.getExtension('OES_standard_derivatives');
  const prog = gl.createProgram();
  const frag = (derivatives ? '#extension GL_OES_standard_derivatives : enable\n' : '#define fwidth(x) 0.002\n') + FRAG;
  for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, frag]]) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
    gl.attachShader(prog, sh);
  }
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'p');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array(3));
  const u = Object.fromEntries(['res', 'focal', 'lens', 'dither', 'camR', 'camU', 'camF', 'eye', 'radius', 'axis', 'front', 'right', 'centreZ', 'guides', 'flatOn', 'frect']
    .map(n => [n, gl.getUniformLocation(prog, n)]));

  return {
    upload(source) { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, source); },
    // flat: the frame (sw × sh source px) laid flat, letterboxed and zoomed as flatRect says; no dome
    drawFlat(fv, sw, sh, dither) {
      const dpr = Math.min(devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.min(3840, Math.round(canvas.clientWidth * dpr)));
      const h = Math.max(1, Math.round(w * canvas.clientHeight / Math.max(1, canvas.clientWidth)));
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      gl.viewport(0, 0, w, h);
      const q = flatRect(fv, sw, sh, w, h);
      gl.uniform2f(u.res, w, h);
      gl.uniform1f(u.flatOn, 1);
      gl.uniform4f(u.frect, q.x, q.y, q.w, q.h);
      gl.uniform1f(u.dither, dither === false ? 0 : 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    // view: {yaw, pitch, fov, lens} in degrees (fov across the screen's longer side; lens k as above, default 1);
    // dome: {eye, radius, tilt, centreZ, guides, dither} (eye relative to the dome centre, metres; tilt in degrees;
    // centreZ: the centre above the floor)
    draw(view, dome) {
      const dpr = Math.min(devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.min(3840, Math.round(canvas.clientWidth * dpr)));
      const h = Math.max(1, Math.round(w * canvas.clientHeight / Math.max(1, canvas.clientWidth)));
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      gl.viewport(0, 0, w, h);
      const {r, up, f} = headBasis(view), t = dome.tilt * Math.PI / 180;
      gl.uniform2f(u.res, w, h);
      gl.uniform1f(u.focal, focalPx(view, Math.max(w, h)));
      gl.uniform1f(u.lens, lensK(view));
      gl.uniform1f(u.dither, dome.dither === false ? 0 : 1);
      gl.uniform3fv(u.camR, r);
      gl.uniform3fv(u.camU, up);
      gl.uniform3fv(u.camF, f);
      gl.uniform3fv(u.eye, dome.eye);
      gl.uniform1f(u.radius, dome.radius);
      gl.uniform3f(u.axis, 0, Math.sin(t), Math.cos(t));
      gl.uniform3f(u.front, 0, Math.cos(t), -Math.sin(t));
      gl.uniform3f(u.right, 1, 0, 0);
      gl.uniform1f(u.centreZ, dome.centreZ);
      gl.uniform1f(u.guides, dome.guides ? 1 : 0);
      gl.uniform1f(u.flatOn, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
  };
}

// the lens k of a view, and its focal length in pixels for a screen whose longer side is `size` px (fov spans it)
export const lensK = view => Math.min(Math.max(view.lens ?? 1, 0.05), 1);
export function focalPx(view, size) {
  const k = lensK(view);
  return size / 2 / (Math.tan(k * view.fov * Math.PI / 360) / k);
}
// the head's right, up and forward for a yaw and pitch (degrees; no roll), as in drift-seat-view.py
export function headBasis(view) {
  const rad = Math.PI / 180, y = view.yaw * rad, p = view.pitch * rad;
  const f = [Math.sin(y) * Math.cos(p), Math.cos(y) * Math.cos(p), Math.sin(p)];
  const r = [Math.cos(y), -Math.sin(y), 0];
  const up = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
  return {r, up, f};
}

// where a point (relative to the eye, metres) lands on the screen, in CSS pixels; null behind the head
export function project(v, view, width, height) {
  const {r, up, f} = headBasis(view);
  const z = v[0] * f[0] + v[1] * f[1] + v[2] * f[2];
  const x = v[0] * r[0] + v[1] * r[1] + v[2] * r[2], y = v[0] * up[0] + v[1] * up[1] + v[2] * up[2];
  const k = lensK(view), th = Math.atan2(Math.hypot(x, y), z);
  if (k * th >= Math.PI / 2 - 0.05) return null;    // (behind the head, or past where the lens reaches)
  const s = Math.hypot(x, y), rr = s > 0 ? focalPx(view, Math.max(width, height)) * Math.tan(k * th) / k / s : 0;
  return [width / 2 + rr * x, height / 2 - rr * y];
}

// ------------------------------------------------------------------ dome coordinates for review marks
// A mark is kept as master UV: u, v in [0, 1] across the square master (v down; the front at the bottom), the same
// mapping the shader samples with. u, v → master pixel: (u·S, v·S) for an S² master. Points under the spring line
// (seen in the room) land outside the master's circle (r > 0.5).
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function domeAxes(tilt) {
  const t = tilt * Math.PI / 180;
  return {axis: [0, Math.sin(t), Math.cos(t)], front: [0, Math.cos(t), -Math.sin(t)], right: [1, 0, 0]};
}
// a direction from the dome's centre → master UV
export function dirToUV(d, tilt) {
  const {axis, front, right} = domeAxes(tilt);
  const el = Math.asin(Math.max(-1, Math.min(1, dot(d, axis)))), az = Math.atan2(dot(d, right), dot(d, front));
  const r = (1 - el / (Math.PI / 2)) / 2;
  return [0.5 + r * Math.sin(az), 0.5 + r * Math.cos(az)];
}
// master UV → a unit direction from the dome's centre
export function uvToDir(uv, tilt) {
  const {axis, front, right} = domeAxes(tilt);
  const dx = uv[0] - 0.5, dy = uv[1] - 0.5, el = (1 - 2 * Math.hypot(dx, dy)) * Math.PI / 2, az = Math.atan2(dx, dy);
  const c = Math.cos(el), s = Math.sin(el), sa = Math.sin(az), ca = Math.cos(az);
  return [0, 1, 2].map(i => c * (sa * right[i] + ca * front[i]) + s * axis[i]);
}
// a screen point (CSS px in a width × height view) → the master UV the viewer shows there; dome: {eye, radius, tilt}
export function screenToUV(x, y, view, dome, width, height) {
  const {r, up, f} = headBasis(view), k = lensK(view);
  const sx = x - width / 2, sy = height / 2 - y, s = Math.hypot(sx, sy);
  const th = Math.atan(k * s / focalPx(view, Math.max(width, height))) / k, q = s > 0 ? Math.sin(th) / s : 0;
  const w = [0, 1, 2].map(i => r[i] * sx * q + up[i] * sy * q + f[i] * Math.cos(th)), n = Math.hypot(...w);
  for (let i = 0; i < 3; i++) w[i] /= n;
  const e = dome.eye, b = dot(w, e), disc = b * b - (dot(e, e) - dome.radius * dome.radius);
  if (disc < 0) return null;
  const t = -b + Math.sqrt(disc);
  return dirToUV([0, 1, 2].map(i => (e[i] + w[i] * t) / dome.radius), dome.tilt);
}
// master UV → where it shows on the screen (CSS px), or null behind the head
export function uvToScreen(uv, view, dome, width, height) {
  const d = uvToDir(uv, dome.tilt);
  return project([0, 1, 2].map(i => d[i] * dome.radius - dome.eye[i]), view, width, height);
}

// ------------------------------------------------------------------ flat: a normal video player
// The frame fits the screen (letterboxed), times zoom; fv = {zoom, cx, cy}: zoom 1 = fit, (cx, cy) the frame UV at
// the screen's centre (kept where the picture still covers the screen). Marks in flat mode are frame UV too: u, v in
// [0, 1] across the frame, v down; for a square dome master that is the same UV as the dome marks.
export function flatRect(fv, sw, sh, width, height) {
  if (!(sw > 0 && sh > 0)) { sw = width; sh = height; }
  const s = Math.min(width / sw, height / sh) * fv.zoom, w = sw * s, h = sh * s;
  const c = (v, size, span) => span <= size ? 0.5 : Math.min(1 - size / 2 / span, Math.max(size / 2 / span, v));
  return {x: width / 2 - c(fv.cx, width, w) * w, y: height / 2 - c(fv.cy, height, h) * h, w, h};
}
export function flatScreenToUV(x, y, fv, sw, sh, width, height) {
  const q = flatRect(fv, sw, sh, width, height);
  return [(x - q.x) / q.w, (y - q.y) / q.h];
}
export function flatUVToScreen(uv, fv, sw, sh, width, height) {
  const q = flatRect(fv, sw, sh, width, height);
  return [q.x + uv[0] * q.w, q.y + uv[1] * q.h];
}
