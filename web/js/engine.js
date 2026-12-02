// Minimal WebGL2 engine: instanced lit boxes + textured quads + orbit / first-person camera.
// Zero dependencies. (In the production build this layer is replaced by three.js / react-three-fiber.)

const BOX_VS = `#version 300 es
in vec3 aPos; in vec3 aNorm;
in vec3 iPos; in vec3 iScale; in float iYaw; in vec4 iColor;
uniform mat4 uVP;
out vec3 vN; out vec3 vW; out vec4 vC;
void main(){
  float c = cos(iYaw), s = sin(iYaw);
  vec3 p = aPos * iScale;
  vec3 r = vec3(c*p.x + s*p.z, p.y, -s*p.x + c*p.z);
  vN = vec3(c*aNorm.x + s*aNorm.z, aNorm.y, -s*aNorm.x + c*aNorm.z);
  vW = r + iPos; vC = iColor;
  gl_Position = uVP * vec4(vW, 1.0);
}`;
const BOX_FS = `#version 300 es
precision highp float;
in vec3 vN; in vec3 vW; in vec4 vC;
uniform vec3 uCam, uLightDir, uGlowPos, uGlowCol, uFog, uAmb; uniform float uFogD;
out vec4 o;
void main(){
  vec3 n = normalize(vN), col = vC.rgb, lit;
  if (vC.a > 0.5) { lit = col * 1.35; }
  else {
    float d = max(dot(n, normalize(uLightDir)), 0.0);
    float hemi = 0.55 + 0.45 * n.y;
    vec3 toG = uGlowPos - vW; float dist = length(toG);
    float g = max(dot(n, toG / dist), 0.0) / (1.0 + 0.012 * dist * dist);
    lit = col * (uAmb * hemi + 0.42 * d + uGlowCol * g * 1.5);
  }
  float dd = distance(uCam, vW) * uFogD;
  float f = 1.0 - exp(-dd * dd);
  o = vec4(mix(lit, uFog, f), 1.0);
}`;
const QUAD_VS = `#version 300 es
in vec2 aPos;
uniform mat4 uVP; uniform vec3 uC, uR, uU;
out vec2 vUv; out vec3 vW;
void main(){ vUv = aPos * 0.5 + 0.5; vW = uC + aPos.x * uR + aPos.y * uU; gl_Position = uVP * vec4(vW, 1.0); }`;
const QUAD_FS = `#version 300 es
precision highp float;
in vec2 vUv; in vec3 vW;
uniform sampler2D uTex; uniform vec3 uCam, uFog; uniform float uFogD, uBright;
out vec4 o;
void main(){
  vec4 t = texture(uTex, vec2(vUv.x, 1.0 - vUv.y));
  float dd = distance(uCam, vW) * uFogD; float f = 1.0 - exp(-dd * dd);
  o = vec4(mix(t.rgb * uBright, uFog, f * 0.8), t.a);
}`;

// ---- tiny mat4 / vec3 helpers (column-major) ----
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const norm = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function perspective(fov, aspect, n, f) {
  const t = 1 / Math.tan(fov / 2);
  return [t / aspect, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, (2 * f * n) / (n - f), 0];
}
function lookAt(e, c) {
  const z = norm(sub(e, c)); let x = cross([0, 1, 0], z); if (Math.hypot(...x) < 1e-6) x = [1, 0, 0]; x = norm(x);
  const y = cross(z, x);
  return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, e), -dot(y, e), -dot(z, e), 1];
}
function mul(a, b) {
  const o = new Array(16);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) o[j * 4 + i] = a[i] * b[j * 4] + a[4 + i] * b[j * 4 + 1] + a[8 + i] * b[j * 4 + 2] + a[12 + i] * b[j * 4 + 3];
  return o;
}
export const hex = (h) => { const n = parseInt(h.slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

const BOX_STRIDE = 11; // px py pz sx sy sz yaw r g b emissive

export class Engine {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = (this.gl = canvas.getContext('webgl2', { antialias: true, alpha: false }));
    if (!gl) throw new Error('WebGL2 is not available');
    this.boxProg = this.#program(BOX_VS, BOX_FS);
    this.quadProg = this.#program(QUAD_VS, QUAD_FS);
    this.#buildBoxMesh();
    this.#buildQuadMesh();
    this.batches = []; this.quads = []; this.tweens = null; this.dirty = true; this.fov = 0.95; this.defaultFov = 0.95;
    this.fog = [0.03, 0.03, 0.045]; this.fogD = 0.012; this.amb = [0.55, 0.55, 0.62];
    this.lightDir = [0.3, 1, 0.6]; this.glowPos = [0, 4, 0]; this.glowCol = [1, 0.5, 0.3];
    this.eye = [0, 5, 20]; this.look = [0, 2, 0]; this.mode = 'orbit';
    this.limits = { minR: 3, maxR: 90 };
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    this.#bindInput();
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(canvas.parentElement || canvas);
    this.resize();
    const loop = () => { this.raf = requestAnimationFrame(loop); this.#frame(); };
    loop();
  }

  #program(vs, fs) {
    const gl = this.gl, mk = (t, s) => { const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh); if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh)); return sh; };
    const p = gl.createProgram(); gl.attachShader(p, mk(gl.VERTEX_SHADER, vs)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return p;
  }

  #buildBoxMesh() {
    const gl = this.gl, v = [], idx = [];
    const faces = [[[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 0, -1], [0, 1, 0]], [[0, 1, 0], [0, 0, 1], [1, 0, 0]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]], [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [0, 1, 0], [1, 0, 0]]];
    faces.forEach(([n, u, w], f) => {
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) v.push(...[0, 1, 2].map((k) => 0.5 * n[k] + 0.5 * a * u[k] + 0.5 * b * w[k]), ...n);
      const o = f * 4; idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
    });
    // fix winding per face so CCW is outward
    for (let f = 0; f < 6; f++) {
      const o = f * 4, P = (i) => v.slice((o + i) * 6, (o + i) * 6 + 3), n = v.slice(o * 6 + 3, o * 6 + 6);
      const c = cross(sub(P(1), P(0)), sub(P(2), P(0)));
      if (dot(c, n) < 0) { idx.splice(f * 6, 6, o, o + 2, o + 1, o, o + 3, o + 2); }
    }
    this.boxVAOData = { v: new Float32Array(v), idx: new Uint16Array(idx) };
    this.boxCount = idx.length;
  }

  #buildQuadMesh() {
    const gl = this.gl;
    this.quadVAO = gl.createVertexArray(); gl.bindVertexArray(this.quadVAO);
    const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]), gl.STATIC_DRAW);
    const l = gl.getAttribLocation(this.quadProg, 'aPos'); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 2, gl.FLOAT, false, 0, 0);
  }

  /** instances: array of {p:[x,y,z], s:[sx,sy,sz], yaw, c:[r,g,b], e:0|1}. Returns batch handle. */
  addBatch(instances, { dynamic = false } = {}) {
    const gl = this.gl, n = instances.length, data = new Float32Array(n * BOX_STRIDE);
    instances.forEach((it, i) => data.set([...it.p, ...it.s, it.yaw || 0, ...it.c, it.e || 0], i * BOX_STRIDE));
    const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, this.boxVAOData.v, gl.STATIC_DRAW);
    const loc = (n_) => gl.getAttribLocation(this.boxProg, n_);
    gl.enableVertexAttribArray(loc('aPos')); gl.vertexAttribPointer(loc('aPos'), 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(loc('aNorm')); gl.vertexAttribPointer(loc('aNorm'), 3, gl.FLOAT, false, 24, 12);
    const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this.boxVAOData.idx, gl.STATIC_DRAW);
    const inst = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, inst); gl.bufferData(gl.ARRAY_BUFFER, data, dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
    const S = BOX_STRIDE * 4;
    for (const [name, size, off] of [['iPos', 3, 0], ['iScale', 3, 12], ['iYaw', 1, 24], ['iColor', 4, 28]]) {
      gl.enableVertexAttribArray(loc(name)); gl.vertexAttribPointer(loc(name), size, gl.FLOAT, false, S, off); gl.vertexAttribDivisor(loc(name), 1);
    }
    const batch = { vao, inst, data, n, dirty: false };
    this.batches.push(batch); this.dirty = true;
    return batch;
  }
  setInstanceColor(batch, i, c, e = 0) {
    const o = i * BOX_STRIDE + 7; batch.data[o] = c[0]; batch.data[o + 1] = c[1]; batch.data[o + 2] = c[2]; batch.data[o + 3] = e; batch.dirty = true; this.dirty = true;
  }
  setInstanceScale(batch, i, s) { const o = i * BOX_STRIDE + 3; batch.data[o] = s[0]; batch.data[o + 1] = s[1]; batch.data[o + 2] = s[2]; batch.dirty = true; this.dirty = true; }

  /** Textured quad from a canvas. center + right/up half-extent vectors. */
  addQuad(canvas, center, right, up, { bright = 1 } = {}) {
    const gl = this.gl, tex = gl.createTexture();
    const q = { tex, center, right, up, bright };
    this.updateQuadTexture(q, canvas);
    this.quads.push(q); this.dirty = true; return q;
  }
  updateQuadTexture(q, canvas) {
    const gl = this.gl; gl.bindTexture(gl.TEXTURE_2D, q.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    this.dirty = true;
  }

  resize() {
    const host = this.canvas.parentElement || this.canvas, dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(2, Math.floor(host.clientWidth * dpr)), h = Math.max(2, Math.floor(host.clientHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    this.dirty = true;
  }
  invalidate() { this.dirty = true; }

  #matrices() {
    const aspect = this.canvas.width / this.canvas.height;
    this.vp = mul(perspective(this.fov, aspect, 0.08, 400), lookAt(this.eye, this.look));
  }

  #frame() {
    if (this.tweens) {
      const t = Math.min(1, (performance.now() - this.tweens.t0) / this.tweens.ms), k = ease(t), a = this.tweens;
      for (let i = 0; i < 3; i++) { this.eye[i] = a.e0[i] + (a.e1[i] - a.e0[i]) * k; this.look[i] = a.l0[i] + (a.l1[i] - a.l0[i]) * k; }
      this.fov = a.f0 + (a.f1 - a.f0) * k; this.dirty = true;
      if (t >= 1) { const done = a.done; this.tweens = null; done?.(); }
    }
    if (!this.dirty) return;
    this.dirty = false;
    const gl = this.gl;
    for (const b of this.batches) if (b.dirty) { gl.bindBuffer(gl.ARRAY_BUFFER, b.inst); gl.bufferSubData(gl.ARRAY_BUFFER, 0, b.data); b.dirty = false; }
    this.#matrices();
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(...this.fog, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(this.boxProg);
    const U = (p, n) => gl.getUniformLocation(p, n), bp = this.boxProg;
    gl.uniformMatrix4fv(U(bp, 'uVP'), false, this.vp);
    gl.uniform3fv(U(bp, 'uCam'), this.eye); gl.uniform3fv(U(bp, 'uLightDir'), this.lightDir); gl.uniform3fv(U(bp, 'uGlowPos'), this.glowPos);
    gl.uniform3fv(U(bp, 'uGlowCol'), this.glowCol); gl.uniform3fv(U(bp, 'uFog'), this.fog); gl.uniform3fv(U(bp, 'uAmb'), this.amb); gl.uniform1f(U(bp, 'uFogD'), this.fogD);
    for (const b of this.batches) { gl.bindVertexArray(b.vao); gl.drawElementsInstanced(gl.TRIANGLES, this.boxCount, gl.UNSIGNED_SHORT, 0, b.n); }
    gl.useProgram(this.quadProg); const qp = this.quadProg;
    gl.uniformMatrix4fv(U(qp, 'uVP'), false, this.vp); gl.uniform3fv(U(qp, 'uCam'), this.eye); gl.uniform3fv(U(qp, 'uFog'), this.fog); gl.uniform1f(U(qp, 'uFogD'), this.fogD);
    gl.bindVertexArray(this.quadVAO); gl.disable(gl.CULL_FACE);
    for (const q of this.quads) {
      gl.uniform3fv(U(qp, 'uC'), q.center); gl.uniform3fv(U(qp, 'uR'), q.right); gl.uniform3fv(U(qp, 'uU'), q.up); gl.uniform1f(U(qp, 'uBright'), q.bright);
      gl.bindTexture(gl.TEXTURE_2D, q.tex); gl.drawArrays(gl.TRIANGLES, 0, 6);
    }
    gl.enable(gl.CULL_FACE);
  }

  // ---------- camera ----------
  flyTo({ eye, look }, ms = 1300, { fp = false, fov } = {}) {
    return new Promise((resolve) => {
      this.cancelTween();
      this.mode = fp ? 'fp' : 'orbit';
      this.tweens = { t0: performance.now(), ms, e0: [...this.eye], l0: [...this.look], e1: eye, l1: look, f0: this.fov, f1: fov ?? this.defaultFov, done: resolve };
      this.dirty = true;
    });
  }
  cancelTween() { if (this.tweens) { const d = this.tweens.done; this.tweens = null; d?.(); } }
  setCamera({ eye, look }) { this.cancelTween(); this.eye = [...eye]; this.look = [...look]; this.mode = 'orbit'; this.fov = this.defaultFov; this.dirty = true; }
  zoom(factor) {
    if (this.mode === 'fp') { this.fov = Math.min(1.4, Math.max(0.35, this.fov * factor)); this.dirty = true; return; }
    const off = sub(this.eye, this.look), r = Math.min(this.limits.maxR, Math.max(this.limits.minR, Math.hypot(...off) * factor));
    const n = norm(off); this.eye = [this.look[0] + n[0] * r, this.look[1] + n[1] * r, this.look[2] + n[2] * r]; this.dirty = true;
  }
  #drag(dx, dy) {
    this.cancelTween();
    if (this.mode === 'fp') {
      const d = norm(sub(this.look, this.eye)); let heading = Math.atan2(d[0], -d[2]), pitch = Math.asin(d[1]);
      heading -= dx * 0.0045 * this.fov; pitch = Math.max(-0.7, Math.min(0.8, pitch + dy * 0.0045 * this.fov));
      const cp = Math.cos(pitch);
      this.look = [this.eye[0] + Math.sin(heading) * cp, this.eye[1] + Math.sin(pitch), this.eye[2] - Math.cos(heading) * cp];
    } else {
      const off = sub(this.eye, this.look), r = Math.hypot(...off);
      let theta = Math.atan2(off[0], off[2]), phi = Math.asin(off[1] / r);
      theta -= dx * 0.005; phi = Math.max(-0.1, Math.min(1.45, phi + dy * 0.005));
      this.eye = [this.look[0] + r * Math.cos(phi) * Math.sin(theta), this.look[1] + r * Math.sin(phi), this.look[2] + r * Math.cos(phi) * Math.cos(theta)];
    }
    this.dirty = true;
  }

  #bindInput() {
    const c = this.canvas; let down = null, pts = new Map(), pinch = 0;
    c.style.touchAction = 'none';
    this.onPointer = null; this.onClick = null;
    c.addEventListener('pointerdown', (e) => { c.setPointerCapture(e.pointerId); pts.set(e.pointerId, e); down = { x: e.clientX, y: e.clientY, moved: 0 }; if (pts.size === 2) pinch = this.#pinchDist(pts); });
    c.addEventListener('pointermove', (e) => {
      const rect = c.getBoundingClientRect(), pos = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      if (pts.has(e.pointerId)) {
        const prev = pts.get(e.pointerId); pts.set(e.pointerId, e);
        if (pts.size === 2) { const d = this.#pinchDist(pts); if (pinch) this.zoom(pinch / d); pinch = d; }
        else if (down) { down.moved += Math.abs(e.clientX - prev.clientX) + Math.abs(e.clientY - prev.clientY); this.#drag(e.clientX - prev.clientX, e.clientY - prev.clientY); }
      } else this.onPointer?.(pos, e);
    });
    const up = (e) => {
      const rect = c.getBoundingClientRect();
      if (down && down.moved < 6 && pts.size <= 1) this.onClick?.({ x: e.clientX - rect.left, y: e.clientY - rect.top });
      pts.delete(e.pointerId); if (pts.size < 2) pinch = 0; if (!pts.size) down = null;
    };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', (e) => { pts.delete(e.pointerId); down = null; });
    c.addEventListener('pointerleave', () => this.onPointer?.(null));
    c.addEventListener('wheel', (e) => { e.preventDefault(); this.zoom(Math.exp(e.deltaY * 0.0012)); }, { passive: false });
  }
  #pinchDist(pts) { const [a, b] = [...pts.values()]; return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY); }

  /** World point -> CSS pixel + depth (or null if behind camera). */
  project(x, y, z) {
    this.#matrices(); const m = this.vp;
    const cx = m[0] * x + m[4] * y + m[8] * z + m[12], cy = m[1] * x + m[5] * y + m[9] * z + m[13], cw = m[3] * x + m[7] * y + m[11] * z + m[15];
    if (cw <= 0.05) return null;
    const rect = this.canvas.getBoundingClientRect();
    return { x: (cx / cw * 0.5 + 0.5) * rect.width, y: (1 - (cy / cw * 0.5 + 0.5)) * rect.height, d: cw };
  }

  destroy() { cancelAnimationFrame(this.raf); this.ro.disconnect(); this.gl.getExtension('WEBGL_lose_context')?.loseContext(); }
}
