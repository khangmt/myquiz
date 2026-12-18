// A small WebGL2 drawing layer with the part of the canvas-2D API the arena uses (drawImage, transforms, globalAlpha,
// 'lighter' blending, filled ellipses for shadows), so stage.js draws the same way on the GPU.
// - Every picture (sprite sheet, map, tinted piece) is uploaded to the GPU once and kept there.
// - Quads are batched: up to 8 textures and thousands of quads go in one draw call; a batch breaks only when the
//   blend mode changes or a 9th texture is needed.
// - GPU-only extras: skill effects (additive pieces) are also drawn into a quarter-size glow buffer, blurred, and added
//   back (bloom); a light colour grade and vignette are applied in the final pass.
const VS = `#version 300 es
in vec2 p; in vec2 uv; in vec4 col; in float ti; uniform vec2 res; out vec2 v_uv; out vec4 v_col; flat out int v_t;
void main(){ v_uv = uv; v_col = col; v_t = int(ti + .5); gl_Position = vec4(p.x / res.x * 2. - 1., 1. - p.y / res.y * 2., 0., 1.); }`;
const FS = `#version 300 es
precision mediump float; in vec2 v_uv; in vec4 v_col; flat in int v_t; uniform sampler2D t[8]; out vec4 o;
void main(){ vec4 c;
  if (v_t == 0) c = texture(t[0], v_uv); else if (v_t == 1) c = texture(t[1], v_uv); else if (v_t == 2) c = texture(t[2], v_uv); else if (v_t == 3) c = texture(t[3], v_uv);
  else if (v_t == 4) c = texture(t[4], v_uv); else if (v_t == 5) c = texture(t[5], v_uv); else if (v_t == 6) c = texture(t[6], v_uv); else c = texture(t[7], v_uv);
  o = c * v_col; }`;
const QVS = `#version 300 es
in vec2 p; out vec2 v; void main(){ v = p * .5 + .5; gl_Position = vec4(p, 0., 1.); }`;
const BLUR = `#version 300 es
precision mediump float; in vec2 v; uniform sampler2D s; uniform vec2 d; out vec4 o;
void main(){ o = texture(s, v) * .227 + (texture(s, v + d * 1.38) + texture(s, v - d * 1.38)) * .316 + (texture(s, v + d * 3.23) + texture(s, v - d * 3.23)) * .070; }`;
const COMP = `#version 300 es
precision mediump float; in vec2 v; uniform sampler2D s; uniform sampler2D g; uniform float gi; out vec4 o;
void main(){ vec3 c = texture(s, v).rgb + texture(g, v).rgb * gi;
  c = c / (1. + max(c - 1., 0.) * .5);                                         // soft roll-off of over-bright glow
  c = mix(vec3(dot(c, vec3(.299, .587, .114))), c, 1.08);                      // a little more colour
  vec2 q = v - .5; c *= 1. - dot(q, q) * .55;                                  // vignette
  o = vec4(c, 1.); }`;
const MAXQ = 16384, FL = 9;   // floats per vertex: x y u v r g b a t

function prog(gl, vs, fs) { const p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh)); gl.attachShader(p, sh); } gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); return p; }
const colourOf = (() => { const c = document.createElement('canvas').getContext('2d'), m = new Map();
  return s => { let v = m.get(s); if (v) return v; c.fillStyle = '#000'; c.fillStyle = s; const h = c.fillStyle; let r, g, b, a = 1;
    if (h[0] === '#') { r = parseInt(h.slice(1, 3), 16); g = parseInt(h.slice(3, 5), 16); b = parseInt(h.slice(5, 7), 16); } else { const n = h.match(/[\d.]+/g).map(Number); [r, g, b] = n; a = n[3] ?? 1; }
    v = [r / 255, g / 255, b / 255, a]; m.set(s, v); return v; }; })();

export class GL2D {
  static create(canvas) { try { const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, premultipliedAlpha: true, powerPreference: 'high-performance', desynchronized: true }); return gl ? new GL2D(canvas, gl) : null; } catch (e) { console.warn('WebGL2 off:', e); return null; } }
  constructor(canvas, gl) {
    this.canvas = canvas; this.gl = gl; this.isGL = true; this.glow = 0.9;
    this.p = prog(gl, VS, FS); this.pb = prog(gl, QVS, BLUR); this.pc = prog(gl, QVS, COMP);
    this.data = new Float32Array(MAXQ * 4 * FL); this.vb = gl.createBuffer(); this.ib = gl.createBuffer();
    const id = new Uint32Array(MAXQ * 6); for (let i = 0, v = 0; i < id.length; i += 6, v += 4) { id[i] = v; id[i + 1] = v + 1; id[i + 2] = v + 2; id[i + 3] = v; id[i + 4] = v + 2; id[i + 5] = v + 3; }
    this.vao = gl.createVertexArray(); gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.vb); gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, id, gl.STATIC_DRAW);
    const at = (n, k, off) => { const l = gl.getAttribLocation(this.p, n); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, k, gl.FLOAT, false, FL * 4, off * 4); };
    at('p', 2, 0); at('uv', 2, 2); at('col', 4, 4); at('ti', 1, 8);
    this.qvao = gl.createVertexArray(); gl.bindVertexArray(this.qvao); const qb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, qb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    for (const pr of [this.pb, this.pc]) { const l = gl.getAttribLocation(pr, 'p'); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 2, gl.FLOAT, false, 8, 0); }
    gl.bindVertexArray(null);
    gl.useProgram(this.p); gl.uniform1iv(gl.getUniformLocation(this.p, 't'), [0, 1, 2, 3, 4, 5, 6, 7]); this.uRes = gl.getUniformLocation(this.p, 'res');
    this.tex = new WeakMap(); this.white = this.whiteImg();
    const sh = document.createElement('canvas'); sh.width = sh.height = 64; const sg = sh.getContext('2d'), rg = sg.createRadialGradient(32, 32, 0, 32, 32, 32); rg.addColorStop(0, '#fff'); rg.addColorStop(0.65, 'rgba(255,255,255,.85)'); rg.addColorStop(1, 'rgba(255,255,255,0)'); sg.fillStyle = rg; sg.fillRect(0, 0, 64, 64); this.blob = sh;
    this.reset(); this.fbs = null;
  }
  texFor(img) { const gl = this.gl; let t = this.tex.get(img); const ver = img._ver || 0; if (t && t.ver === ver) return t;
    if (!t) { t = { t: gl.createTexture(), ver }; this.tex.set(img, t); } t.ver = ver; t.w = img.width || img.naturalWidth; t.h = img.height || img.naturalHeight;
    gl.bindTexture(gl.TEXTURE_2D, t.t); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    const big = t.w * t.h > 4e6;   // mipmaps for the big map picture: smooth when the camera zooms out
    if (big) { gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); } else gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t; }
  // ---- the canvas-2D subset ----
  reset() { this.m = [1, 0, 0, 1, 0, 0]; this.stack = []; this.globalAlpha = 1; this.globalCompositeOperation = 'source-over'; this.fillStyle = '#000'; this.n = 0; this.batches = []; this.cur = null; this.path = null; }
  setTransform(a, b, c, d, e, f) { this.m = [a, b, c, d, e, f]; }
  save() { this.stack.push([this.m.slice(), this.globalAlpha, this.globalCompositeOperation, this.fillStyle]); }
  restore() { const s = this.stack.pop(); if (s) [this.m, this.globalAlpha, this.globalCompositeOperation, this.fillStyle] = s; }
  translate(x, y) { const m = this.m; m[4] += m[0] * x + m[2] * y; m[5] += m[1] * x + m[3] * y; }
  scale(x, y) { const m = this.m; m[0] *= x; m[1] *= x; m[2] *= y; m[3] *= y; }
  rotate(r) { const m = this.m, c = Math.cos(r), s = Math.sin(r), [a, b, cc, d] = m; m[0] = a * c + cc * s; m[1] = b * c + d * s; m[2] = -a * s + cc * c; m[3] = -b * s + d * c; }
  beginPath() { this.path = null; } ellipse(x, y, rx, ry) { this.path = [x, y, rx, ry]; } closePath() { } moveTo() { } lineTo() { }
  fill() { if (!this.path) return; const [x, y, rx, ry] = this.path; this.quad(this.blob, 0, 0, 64, 64, x - rx, y - ry, rx * 2, ry * 2, colourOf(this.fillStyle)); }
  fillRect(x, y, w, h) { this.quad(this.white, 0, 0, 1, 1, x, y, w, h, colourOf(this.fillStyle)); }
  whiteImg() { const c = document.createElement('canvas'); c.width = c.height = 1; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 1, 1); return c; }
  clearRect() { }
  drawImage(img, a, b, c, d, e, f, g, h) { if (!img) return; const W = img.width || img.naturalWidth, H = img.height || img.naturalHeight;
    if (c === undefined) this.quad(img, 0, 0, W, H, a, b, W, H); else if (e === undefined) this.quad(img, 0, 0, W, H, a, b, c, d); else this.quad(img, a, b, c, d, e, f, g, h); }
  quad(img, sx, sy, sw, sh, dx, dy, dw, dh, col) {
    if (!(this.globalAlpha > 0.003)) return; const t = this.texFor(img), add = this.globalCompositeOperation === 'lighter';
    let B = this.cur; if (!B || B.add !== add || (B.tx.indexOf(t) < 0 && B.tx.length >= 8) || this.n >= MAXQ) { if (this.n >= MAXQ) this.present(true); B = this.cur = { add, tx: [], start: this.n, n: 0 }; this.batches.push(B); }
    let ti = B.tx.indexOf(t); if (ti < 0) { ti = B.tx.length; B.tx.push(t); }
    const m = this.m, al = this.globalAlpha, r = col ? col[0] * col[3] * al : al, gg = col ? col[1] * col[3] * al : al, bb = col ? col[2] * col[3] * al : al, aa = col ? col[3] * al : al;
    const u0 = sx / t.w, v0 = sy / t.h, u1 = (sx + sw) / t.w, v1 = (sy + sh) / t.h, D = this.data; let o = this.n * 4 * FL;
    const P = (x, y, u, v) => { D[o++] = m[0] * x + m[2] * y + m[4]; D[o++] = m[1] * x + m[3] * y + m[5]; D[o++] = u; D[o++] = v; D[o++] = r; D[o++] = gg; D[o++] = bb; D[o++] = aa; D[o++] = ti; };
    P(dx, dy, u0, v0); P(dx + dw, dy, u1, v0); P(dx + dw, dy + dh, u1, v1); P(dx, dy + dh, u0, v1);
    this.n++; B.n++; }
  // ---- frame end: draw the batches, glow pass, final grade ----
  fb(w, h) { const gl = this.gl, t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); return { f, t, w, h }; }
  ensure() { const W = this.canvas.width, H = this.canvas.height; if (this.fbs && this.fbs.W === W && this.fbs.H === H) return this.fbs; const gl = this.gl;
    if (this.fbs) for (const k of ['s', 'g', 'h']) { gl.deleteFramebuffer(this.fbs[k].f); gl.deleteTexture(this.fbs[k].t); }
    const gw = Math.max(1, W >> 2), gh = Math.max(1, H >> 2); this.fbs = { W, H, s: this.fb(W, H), g: this.fb(gw, gh), h: this.fb(gw, gh) }; return this.fbs; }
  drawBatches(only) { const gl = this.gl; if (!this.n) return; gl.useProgram(this.p); gl.bindVertexArray(this.vao);
    for (const B of this.batches) { if (only && !B.add) continue; if (!B.n) continue;
      gl.blendFunc(gl.ONE, B.add ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
      B.tx.forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t.t); });
      gl.drawElements(gl.TRIANGLES, B.n * 6, gl.UNSIGNED_INT, B.start * 6 * 4); } }
  present(partial) {
    const gl = this.gl, F = this.ensure(); gl.enable(gl.BLEND);
    if (this.n) { gl.bindBuffer(gl.ARRAY_BUFFER, this.vb); gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data, 0, this.n * 4 * FL); }
    // scene
    gl.bindFramebuffer(gl.FRAMEBUFFER, F.s.f); gl.viewport(0, 0, F.W, F.H); if (!this.kept) { gl.clearColor(0.04, 0.05, 0.08, 1); gl.clear(gl.COLOR_BUFFER_BIT); }
    gl.useProgram(this.p); gl.uniform2f(this.uRes, F.W, F.H); this.drawBatches(false);
    // glow: the additive effects again, at quarter size
    gl.bindFramebuffer(gl.FRAMEBUFFER, F.g.f); gl.viewport(0, 0, F.g.w, F.g.h); if (!this.kept) { gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
    gl.useProgram(this.p); gl.uniform2f(this.uRes, F.W, F.H); this.drawBatches(true);
    this.n = 0; this.batches = []; this.cur = null;
    if (partial) { this.kept = true; return; } this.kept = false;
    gl.disable(gl.BLEND); gl.bindVertexArray(this.qvao);
    // blur the glow (2 × horizontal + vertical)
    gl.useProgram(this.pb); const ud = gl.getUniformLocation(this.pb, 'd'), us = gl.getUniformLocation(this.pb, 's'); gl.uniform1i(us, 0); gl.activeTexture(gl.TEXTURE0);
    for (let k = 0; k < 2; k++) { gl.bindFramebuffer(gl.FRAMEBUFFER, F.h.f); gl.viewport(0, 0, F.h.w, F.h.h); gl.bindTexture(gl.TEXTURE_2D, F.g.t); gl.uniform2f(ud, (1 + k) / F.g.w, 0); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, F.g.f); gl.bindTexture(gl.TEXTURE_2D, F.h.t); gl.uniform2f(ud, 0, (1 + k) / F.g.h); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); }
    // final: scene + glow, grade, to the screen
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, F.W, F.H); gl.useProgram(this.pc);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, F.s.t); gl.uniform1i(gl.getUniformLocation(this.pc, 's'), 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, F.g.t); gl.uniform1i(gl.getUniformLocation(this.pc, 'g'), 1); gl.uniform1f(gl.getUniformLocation(this.pc, 'gi'), this.glow);
    // the scene framebuffer is upside down relative to the screen quad's v: flip in the quad by sampling as is (both use GL's bottom-left origin)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.bindVertexArray(null);
  }
}
