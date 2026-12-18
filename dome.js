// The seat view: for every screen pixel, the ray from the visitor's eye meets the tilted dome shell, and the shell
// point's direction from the dome's centre picks the master pixel (IMERSA master: equidistant fisheye, zenith at the
// centre, front at the bottom). Below the dome's rim is the dark room. No lighting: the picture is the master.
//
// World frame (metres): x = the audience's right, y = forward (toward the front of the dome), z = up.

const VERT = 'attribute vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }';
const FRAG = `precision highp float;
uniform sampler2D film;
uniform vec2 res;
uniform float focal;          // pixels
uniform vec3 camR, camU, camF; // the head: right, up, forward
uniform vec3 eye;             // the eye, relative to the dome's centre
uniform float radius;
uniform vec3 axis, front, right; // the dome: its zenith axis, the rim's front direction, the audience's right
void main() {
  vec2 p = gl_FragCoord.xy - .5 * res;
  vec3 w = normalize(camR * p.x + camU * p.y + camF * focal);
  vec3 col = vec3(6., 6., 7.) / 255.;
  float b = dot(w, eye);
  float disc = b * b - (dot(eye, eye) - radius * radius);
  if (disc >= 0.) {
    float t = -b + sqrt(disc);
    vec3 d = (eye + w * t) / radius;
    float s = dot(d, axis);
    if (t > 0. && s >= 0.) {
      float r = (1. - asin(min(s, 1.)) / 1.5707963268) * .5;
      float az = atan(dot(d, right), dot(d, front));
      col = texture2D(film, vec2(.5 + r * sin(az), .5 + r * cos(az))).rgb;
    }
  }
  gl_FragColor = vec4(col, 1.);
}`;

export function createDome(canvas) {
  const gl = canvas.getContext('webgl', {alpha: false, antialias: false, preserveDrawingBuffer: true});
  if (!gl) return null;
  const prog = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) {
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
  const u = Object.fromEntries(['res', 'focal', 'camR', 'camU', 'camF', 'eye', 'radius', 'axis', 'front', 'right']
    .map(n => [n, gl.getUniformLocation(prog, n)]));

  return {
    upload(source) { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, source); },
    // view: {yaw, pitch, fov} in degrees (fov across the screen's longer side); dome: {eye, radius, tilt} (eye
    // relative to the dome centre, metres; tilt in degrees)
    draw(view, dome) {
      const dpr = Math.min(devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.min(3840, Math.round(canvas.clientWidth * dpr)));
      const h = Math.max(1, Math.round(w * canvas.clientHeight / Math.max(1, canvas.clientWidth)));
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      gl.viewport(0, 0, w, h);
      const rad = Math.PI / 180, y = view.yaw * rad, p = view.pitch * rad, t = dome.tilt * rad;
      const f = [Math.sin(y) * Math.cos(p), Math.cos(y) * Math.cos(p), Math.sin(p)];
      const r = [Math.cos(y), -Math.sin(y), 0];
      const up = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
      gl.uniform2f(u.res, w, h);
      gl.uniform1f(u.focal, Math.max(w, h) / 2 / Math.tan(view.fov * rad / 2));
      gl.uniform3fv(u.camR, r);
      gl.uniform3fv(u.camU, up);
      gl.uniform3fv(u.camF, f);
      gl.uniform3fv(u.eye, dome.eye);
      gl.uniform1f(u.radius, dome.radius);
      gl.uniform3f(u.axis, 0, Math.sin(t), Math.cos(t));
      gl.uniform3f(u.front, 0, Math.cos(t), -Math.sin(t));
      gl.uniform3f(u.right, 1, 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
  };
}
