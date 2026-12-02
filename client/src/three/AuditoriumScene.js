// three.js auditorium (cinema / theatre / arena) built from the venue layout + seat list returned by the API.
// Framework-free class so React only owns lifecycle: new AuditoriumScene(canvas, data, callbacks) ... destroy().
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const COL = { booked: new THREE.Color('#2b2e38'), held: new THREE.Color('#9a6a1c'), selected: new THREE.Color('#37ffa0') };
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

function drawBanner(cv, { title, tagline, c1, c2, time, kind }) {
  const ctx = cv.getContext('2d'), w = cv.width, h = cv.height;
  const g = ctx.createLinearGradient(0, 0, w, h); g.addColorStop(0, c2); g.addColorStop(1, '#05050a'); ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  const r = ctx.createRadialGradient(w * 0.74, h * 0.45, 0, w * 0.74, h * 0.45, h * 0.75); r.addColorStop(0, c1); r.addColorStop(0.35, c1 + '88'); r.addColorStop(1, 'transparent'); ctx.fillStyle = r; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#05050acc'; ctx.beginPath(); ctx.arc(w * 0.74, h * 0.45, h * 0.2, 0, 7); ctx.fill(); ctx.strokeStyle = c1; ctx.lineWidth = 4; ctx.stroke();
  ctx.fillStyle = '#ffffffcc'; ctx.font = `600 ${h * 0.045}px sans-serif`; ctx.fillText(kind === 'screen' ? 'LUMIERE  /  CINEMA' : 'ROCKET.IO  /  LIVE', w * 0.06, h * 0.2);
  ctx.fillStyle = '#fff'; let size = h * 0.17; ctx.font = `800 ${size}px Georgia, serif`;
  const words = title.toUpperCase().split(' '), lines = []; let cur = '';
  for (const wd of words) { if (ctx.measureText((cur + ' ' + wd).trim()).width > w * 0.55 && cur) { lines.push(cur); cur = wd; } else cur = (cur + ' ' + wd).trim(); }
  lines.push(cur);
  if (lines.length > 3) { size *= 0.75; ctx.font = `800 ${size}px Georgia, serif`; }
  lines.forEach((l, i) => ctx.fillText(l, w * 0.06, h * 0.45 + i * size * 1.05));
  ctx.fillStyle = '#ffffffb0'; ctx.font = `italic ${h * 0.05}px Georgia, serif`; ctx.fillText(tagline || '', w * 0.06, h * 0.45 + lines.length * size * 1.05 + h * 0.04);
  ctx.fillStyle = c1; ctx.font = `700 ${h * 0.055}px sans-serif`; ctx.fillText(`NOW BOOKING · ${time}`, w * 0.06, h * 0.92);
}
function clockCanvas(time) {
  const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d');
  x.fillStyle = '#0b0b10'; x.beginPath(); x.arc(128, 128, 120, 0, 7); x.fill(); x.strokeStyle = '#f2c46d'; x.lineWidth = 8; x.beginPath(); x.arc(128, 128, 116, 0, 7); x.stroke();
  x.fillStyle = '#fff'; x.font = '700 58px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(time, 128, 132);
  return c;
}
const canvasPlane = (cv, w, h, pos) => {
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, transparent: true }));
  m.position.set(...pos); return m;
};

export class AuditoriumScene {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{layout:object, seats:Array<{id,section,row,number,x,y,z,yaw,cls,status}>, title:{title,tagline,c1,c2}, time:string}} data
   * @param {{onSeat:(seat)=>void, onHover?:(seat|null, {x,y}|null)=>void}} cb
   */
  constructor(canvas, { layout, seats, title, time }, cb) {
    this.canvas = canvas; this.layout = layout; this.seats = seats; this.cb = cb; this.time = time;
    this.index = new Map(seats.map((s, i) => [s.id, i]));
    this.selected = new Set(); this.hover = null; this.touring = false; this.fp = null; this.tween = null; this.disposables = [];
    this.c1 = new THREE.Color(title.c1); this.c2 = new THREE.Color(title.c2);

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.scene = new THREE.Scene();
    const kind = layout.kind;
    this.scene.background = new THREE.Color(kind === 'cinema' ? '#06050a' : kind === 'theatre' ? '#09060a' : '#05050a');
    this.scene.fog = new THREE.FogExp2(this.scene.background, kind === 'cinema' ? 0.016 : kind === 'theatre' ? 0.011 : 0.008);
    this.camera = new THREE.PerspectiveCamera(54, 1, 0.08, 400);
    this.camera.position.set(...layout.camera.overview.eye);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true; this.controls.maxPolarAngle = Math.PI * 0.49; this.controls.minDistance = 2.5; this.controls.maxDistance = kind === 'cinema' ? 36 : 95;
    this.controls.target.set(...layout.camera.overview.look);

    this.#lights(); this.#room(title, time); this.#seats(); this.refreshAll();
    this.#input();
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(canvas.parentElement); this.resize();
    this.renderer.setAnimationLoop(() => this.#frame());
  }

  #lights() {
    const L = this.layout, F = L.focal;
    this.scene.add(new THREE.AmbientLight('#b4aec4', 0.9));
    this.scene.add(new THREE.HemisphereLight('#c8c4ff', '#2a1018', 0.6));
    const d = new THREE.DirectionalLight('#ffffff', 1.1); d.position.set(4, 14, 10); this.scene.add(d);
    const glow = new THREE.PointLight(this.c1.clone().lerp(new THREE.Color('#ffffff'), 0.25), 900, 0, 2); glow.position.set(0, F.y * 0.8, F.z + 1.5); this.scene.add(glow);
  }

  /** Room geometry is a handful of InstancedMeshes of one unit cube: lit boxes + emissive (unlit) boxes. */
  #room(title, time) {
    const L = this.layout, F = L.focal, lit = [], glow = [];
    const box = (c, s, col, em = 0, yaw = 0) => (em ? glow : lit).push({ c, s, col: col instanceof THREE.Color ? col : new THREE.Color(col), yaw });
    const arcSegs = (row, fn) => { const n = Math.max(1, Math.ceil((row.a1 - row.a0) / 0.09)), da = (row.a1 - row.a0) / n; for (let i = 0; i < n; i++) fn(row.a0 + da * (i + 0.5), row.r * da * 1.06); };
    for (const row of L.rows) {
      if (row.y < 0.06) continue;
      const col = L.kind === 'cinema' ? '#1b1620' : '#16131a';
      if (row.kind === 'line') {
        box([(row.x0 + row.x1) / 2, row.y / 2, row.z], [row.x1 - row.x0, row.y, row.depth], col);
        box([(row.x0 + row.x1) / 2, row.y + 0.012, row.z - row.depth / 2 + 0.03], [row.x1 - row.x0, 0.025, 0.05], '#ffb347', 1);
      } else arcSegs(row, (t, len) => box([row.cx + row.r * Math.sin(t), row.y / 2, row.cz + row.r * Math.cos(t)], [len, row.y, row.depth], col, 0, t));
    }
    if (L.kind === 'cinema') {
      const R = L.room, zMid = (R.zFront + R.zBack) / 2, len = R.zBack - R.zFront, w = R.w, h = R.h;
      box([0, -0.25, zMid], [w, 0.5, len], '#1d0f16');
      for (const sx of [-1, 1]) {
        box([sx * (w / 2 + 0.5), h / 2, zMid], [1, h, len], '#1a1b21');
        for (let z = R.zFront + 1.2, i = 0; z < R.zBack - 1; z += 1.7, i++) {
          box([sx * (w / 2 - 0.12), h / 2 - 0.3, z], [0.25, h - 3.2, 1], i % 2 ? '#2a2b33' : '#23242b');
          box([sx * (w / 2 - 0.2), h / 2 - 0.3, z + 0.85], [0.05, h - 3.4, 0.07], '#ffd9a0', 1);
        }
        box([sx * (w / 2 - 0.1), 0.9, zMid], [0.2, 0.12, len], '#ffb347', 1);
        box([sx * (w / 2 - 0.9), 5.2, R.zFront + 2.5], [0.7, 1, 0.7], '#0c0c0f'); box([sx * (w / 2 - 0.9), 5.2, R.zFront + 7], [0.7, 1, 0.7], '#0c0c0f');
        box([sx * (F.w / 2 + 1.5), h / 2, -0.9], [2.4, h, 0.6], '#6a0f1d');
      }
      box([0, h + 0.25, zMid], [w + 2, 0.5, len], '#0d0d12');
      for (let z = R.zFront + 2; z < R.zBack; z += 3) { box([0, h - 0.25, z], [w, 0.5, 0.5], '#17181e'); box([0, h - 0.55, z], [w * 0.62, 0.05, 0.14], '#fff0d6', 1); }
      box([0, h / 2, R.zFront - 0.5], [w + 2, h, 1], '#0f0f14'); box([0, h / 2, R.zBack + 0.5], [w + 2, h, 1], '#101015');
      box([0, h - 2.6, R.zBack - 0.05], [1.4, 0.7, 0.05], '#ffc66b', 1); box([0, F.y, -0.72], [F.w + 0.7, F.h + 0.7, 0.3], '#08080a'); box([0, 0.35, -0.5], [F.w + 3, 0.7, 1.3], '#120b10');
    } else {
      const wall = L.kind === 'theatre' ? 54 : 60, wallH = L.kind === 'theatre' ? 22 : 30, span = L.kind === 'theatre' ? 0.95 : 1.5;
      box([0, -0.25, 10], [110, 0.5, 110], L.kind === 'theatre' ? '#150a0f' : '#0d0d13');
      for (let a = -span; a < span; a += 0.08) box([wall * Math.sin(a), wallH / 2, wall * Math.cos(a)], [wall * 0.085, wallH, 1], '#0c0b10', 0, a);
      if (L.kind === 'theatre') {
        const sh = F.height, d = F.depth;
        box([0, sh / 2, -d / 2], [F.w, sh, d], '#2b1a11'); box([0, sh + 0.01, 0.02], [F.w, 0.04, 0.06], '#ffd27a', 1);
        for (const sx of [-1, 1]) { box([sx * (F.w / 2 + 0.9), 5.5, -0.4], [1.6, 11, 1.6], '#8c6a2a'); box([sx * (F.w / 2 + 1), 5.5, -d + 1], [1.4, 9, 0.5], '#7a1220'); }
        box([0, 11.2, -0.4], [F.w + 4.2, 2, 1.6], '#8c6a2a'); box([0, 10.1, 0.45], [F.w + 1.5, 0.08, 0.1], '#ffe6a8', 1); box([0, 5.2, -d - 0.25], [F.w + 1, 10, 0.5], '#0a0608');
        for (let i = -3; i <= 3; i++) box([i * 2.2, 10.6, 0.4], [0.5, 0.35, 0.5], '#fff2c9', 1);
      } else {
        const sh = F.height, d = F.depth, sw = F.width, mixc = (a, b, t) => a.clone().lerp(b, t), white = new THREE.Color('#ffffff');
        box([0, sh / 2, -d / 2], [sw, sh, d], '#15151c'); box([0, sh + 0.02, 0.02], [sw, 0.06, 0.1], mixc(this.c1, white, 0.2), 1);
        box([0, F.y + 0.5, F.z - 0.4], [F.w + 0.8, F.h + 0.8, 0.4], '#07070a');
        for (const sx of [-1, 1]) box([sx * (F.w / 2 + 3), 7, F.z + 1], [3, 12, 0.4], mixc(this.c2, this.c1, 0.5), 1);
        box([0, 16, -4], [36, 0.5, 0.5], '#202028'); box([0, 16, -8], [36, 0.5, 0.5], '#202028');
        for (let i = -8; i <= 8; i++) { const c = i % 2 ? this.c1 : this.c2; box([i * 2, 15.6, -4], [0.55, 0.5, 0.55], mixc(c, white, 0.3), 1); if (i % 2 === 0) box([i * 1.5, 8, -3], [0.1, 15, 0.1], c, 1); }
      }
    }
    this.#instances(lit, new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0.05 }));
    this.#instances(glow, new THREE.MeshBasicMaterial());
    // artwork on the screen / stage backdrop, plus the hanging clock in the cinema
    const cv = document.createElement('canvas'); cv.width = 1280; cv.height = Math.round(1280 * (F.h / F.w));
    const hexOf = (c) => '#' + c.getHexString();
    drawBanner(cv, { title: title.title, tagline: title.tagline, c1: hexOf(this.c1), c2: hexOf(this.c2), time, kind: F.type });
    this.scene.add(canvasPlane(cv, F.w, F.h, [F.x, F.y, F.z + 0.04]));
    if (L.kind === 'cinema') this.scene.add(canvasPlane(clockCanvas(time), 1.6, 1.6, [0, 8.6, 1.5]));
  }

  #instances(list, material) {
    if (!list.length) return;
    const geo = new THREE.BoxGeometry(1, 1, 1), mesh = new THREE.InstancedMesh(geo, material, list.length), o = new THREE.Object3D();
    list.forEach((b, i) => { o.position.set(...b.c); o.scale.set(...b.s); o.rotation.set(0, b.yaw, 0); o.updateMatrix(); mesh.setMatrixAt(i, o.matrix); mesh.setColorAt(i, b.col); });
    mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.scene.add(mesh); this.disposables.push(geo, material, mesh);
  }

  #seats() {
    const part = (w, h, d, x, y, z) => { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); return g; };
    // seat looks toward -z, back sits at +z. Body is coloured per instance; the dark pedestal is separate and static.
    const body = mergeGeometries([part(0.5, 0.13, 0.48, 0, 0.4, 0), part(0.5, 0.62, 0.1, 0, 0.8, 0.25), part(0.06, 0.24, 0.44, -0.29, 0.56, 0.02), part(0.06, 0.24, 0.44, 0.29, 0.56, 0.02)]);
    const base = part(0.36, 0.3, 0.34, 0, 0.15, 0.05);
    const n = this.seats.length, mat = new THREE.MeshStandardMaterial({ roughness: 0.7 }), baseMat = new THREE.MeshStandardMaterial({ color: '#1c1c24', roughness: 0.9 });
    this.seatMesh = new THREE.InstancedMesh(body, mat, n); this.baseMesh = new THREE.InstancedMesh(base, baseMat, n);
    this.dummy = new THREE.Object3D();
    this.seats.forEach((s, i) => { this.dummy.position.set(s.x, s.y, s.z); this.dummy.rotation.set(0, s.yaw, 0); this.dummy.scale.setScalar(1); this.dummy.updateMatrix(); this.seatMesh.setMatrixAt(i, this.dummy.matrix); this.baseMesh.setMatrixAt(i, this.dummy.matrix); });
    this.seatMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.scene.add(this.seatMesh, this.baseMesh); this.disposables.push(body, base, mat, baseMat, this.seatMesh, this.baseMesh);
    this.classColors = Object.fromEntries(Object.entries(this.layout.classes).map(([k, v]) => [k, new THREE.Color(v.color)]));
  }

  #paint(i) {
    const s = this.seats[i], sel = this.selected.has(s.id); let col;
    if (sel) col = COL.selected.clone(); else if (s.status === 'booked') col = COL.booked.clone(); else if (s.status === 'held') col = COL.held.clone(); else col = this.classColors[s.cls].clone();
    if (s.id === this.hover && !s.status) col.lerp(new THREE.Color('#ffffff'), 0.55);
    this.seatMesh.setColorAt(i, col);
    // selected seats pop up slightly
    const k = sel ? 1.12 : 1; this.dummy.position.set(s.x, s.y, s.z); this.dummy.rotation.set(0, s.yaw, 0); this.dummy.scale.setScalar(k); this.dummy.updateMatrix(); this.seatMesh.setMatrixAt(i, this.dummy.matrix);
  }
  #flush() { this.seatMesh.instanceColor.needsUpdate = true; this.seatMesh.instanceMatrix.needsUpdate = true; }
  refreshAll() { for (let i = 0; i < this.seats.length; i++) this.#paint(i); this.#flush(); }
  setSelected(ids) { this.selected = new Set(ids); this.refreshAll(); }
  setStatus(id, status) { const i = this.index.get(id); if (i === undefined) return; this.seats[i].status = status; this.#paint(i); this.#flush(); }

  // ---------- picking: project seat centres and take the nearest under the cursor ----------
  pick(p) {
    if (!p) return null;
    const h = this.canvas.clientHeight, w = this.canvas.clientWidth, ppm = h / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2));
    const v = new THREE.Vector3(); let best = null, bz = Infinity, bd = Infinity;
    for (const s of this.seats) {
      v.set(s.x, s.y + 0.6, s.z); const dist = v.distanceTo(this.camera.position); v.project(this.camera); if (v.z > 1) continue;
      const sx = (v.x * 0.5 + 0.5) * w, sy = (1 - (v.y * 0.5 + 0.5)) * h, rp = Math.max(7, (0.32 * ppm) / dist), d = (sx - p.x) ** 2 + (sy - p.y) ** 2;
      if (d > rp * rp) continue;
      if (dist < bz - 0.4 || (Math.abs(dist - bz) <= 0.4 && d < bd)) { best = s; bz = dist; bd = d; }
    }
    return best;
  }
  #input() {
    const c = this.canvas; let down = null;
    this.onDown = (e) => { this.touring = false; down = { x: e.clientX, y: e.clientY, moved: 0, px: e.clientX, py: e.clientY }; };
    this.onMove = (e) => {
      const r = c.getBoundingClientRect(), pos = { x: e.clientX - r.left, y: e.clientY - r.top };
      if (down) { down.moved += Math.abs(e.clientX - down.px) + Math.abs(e.clientY - down.py); if (this.fp) this.#look(e.clientX - down.px, e.clientY - down.py); down.px = e.clientX; down.py = e.clientY; return; }
      const s = this.pick(pos), id = s ? s.id : null;
      if (id !== this.hover) { const prev = this.hover; this.hover = id; for (const k of [prev, id]) if (k != null) this.#paint(this.index.get(k)); this.#flush(); c.style.cursor = s && s.status ? 'not-allowed' : s ? 'pointer' : 'grab'; }
      this.cb.onHover?.(s, pos);
    };
    this.onUp = (e) => { if (down && down.moved < 6) { const r = c.getBoundingClientRect(), s = this.pick({ x: e.clientX - r.left, y: e.clientY - r.top }); if (s) this.cb.onSeat(s); } down = null; };
    this.onLeave = () => this.cb.onHover?.(null, null);
    this.onWheel = (e) => { if (this.fp) { e.preventDefault(); this.camera.fov = THREE.MathUtils.clamp(this.camera.fov * Math.exp(e.deltaY * 0.0008), 20, 80); this.camera.updateProjectionMatrix(); } };
    c.addEventListener('pointerdown', this.onDown); c.addEventListener('pointermove', this.onMove); window.addEventListener('pointerup', this.onUp); c.addEventListener('pointerleave', this.onLeave); c.addEventListener('wheel', this.onWheel, { passive: false });
  }
  #look(dx, dy) { // first-person drag-to-look (OrbitControls is disabled in this mode)
    this.fp.heading -= dx * 0.0045; this.fp.pitch = THREE.MathUtils.clamp(this.fp.pitch + dy * 0.0045, -0.7, 0.8); this.#applyFp();
  }
  #applyFp() { const { heading, pitch } = this.fp, cp = Math.cos(pitch); this.camera.lookAt(this.camera.position.x + Math.sin(heading) * cp, this.camera.position.y + Math.sin(pitch), this.camera.position.z - Math.cos(heading) * cp); }

  // ---------- camera ----------
  flyTo({ eye, look }, ms = 1300, { fp = false, fov = 54 } = {}) {
    return new Promise((resolve) => {
      this.#cancel(); this.leaveFp();
      this.controls.enabled = false;
      const t = { t0: performance.now(), ms: reduced() ? 1 : ms, p0: this.camera.position.clone(), t0v: this.controls.target.clone(), p1: new THREE.Vector3(...eye), t1v: new THREE.Vector3(...look), f0: this.camera.fov, f1: fov, fp, done: resolve };
      this.tween = t;
    });
  }
  #cancel() { if (this.tween) { const d = this.tween.done; this.tween = null; d(); } }
  leaveFp() { this.fp = null; }
  overview() { this.touring = false; return this.flyTo(this.layout.camera.overview, 1300); }
  viewFromSeat(id) {
    const s = this.seats[this.index.get(id)]; if (!s) return Promise.resolve(); this.touring = false;
    const F = this.layout.focal, eye = [s.x, s.y + 1.12, s.z + 0.05], fy = F.y * (this.layout.kind === 'cinema' ? 0.85 : 0.5);
    const d = new THREE.Vector3(F.x - eye[0], fy - eye[1], F.z - eye[2]).normalize();
    return this.flyTo({ eye, look: [eye[0] + d.x, eye[1] + d.y, eye[2] + d.z] }, 1500, { fp: true, fov: 64 });
  }
  async tour() { this.touring = true; for (const wp of this.layout.camera.tour) { if (!this.touring) return; await this.flyTo(wp, 2600); } this.touring = false; }
  zoom(f) {
    if (this.fp) { this.camera.fov = THREE.MathUtils.clamp(this.camera.fov * f, 20, 80); this.camera.updateProjectionMatrix(); return; }
    const off = this.camera.position.clone().sub(this.controls.target), r = THREE.MathUtils.clamp(off.length() * f, this.controls.minDistance, this.controls.maxDistance);
    this.camera.position.copy(this.controls.target.clone().add(off.setLength(r)));
  }

  resize() {
    const p = this.canvas.parentElement, w = Math.max(2, p.clientWidth), h = Math.max(2, p.clientHeight);
    this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
  }
  #frame() {
    if (this.tween) {
      const a = this.tween, t = Math.min(1, (performance.now() - a.t0) / a.ms), k = ease(t);
      this.camera.position.lerpVectors(a.p0, a.p1, k); const look = new THREE.Vector3().lerpVectors(a.t0v, a.t1v, k);
      this.camera.fov = a.f0 + (a.f1 - a.f0) * k; this.camera.updateProjectionMatrix(); this.camera.lookAt(look); this.controls.target.copy(look);
      if (t >= 1) {
        this.tween = null;
        if (a.fp) { const d = look.clone().sub(this.camera.position).normalize(); this.fp = { heading: Math.atan2(d.x, -d.z), pitch: Math.asin(d.y) }; this.controls.enabled = false; }
        else { this.controls.enabled = true; this.controls.update(); }
        a.done();
      }
    } else if (this.controls.enabled) this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  destroy() {
    this.touring = false; this.#cancel(); this.renderer.setAnimationLoop(null); this.ro.disconnect();
    const c = this.canvas; c.removeEventListener('pointerdown', this.onDown); c.removeEventListener('pointermove', this.onMove); window.removeEventListener('pointerup', this.onUp); c.removeEventListener('pointerleave', this.onLeave); c.removeEventListener('wheel', this.onWheel);
    this.controls.dispose();
    this.scene.traverse((o) => { o.geometry?.dispose?.(); const m = o.material; if (m) { (Array.isArray(m) ? m : [m]).forEach((x) => { x.map?.dispose?.(); x.dispose?.(); }); } });
    this.disposables.forEach((d) => d.dispose?.());
    this.renderer.dispose(); // no forceContextLoss: React StrictMode remounts reuse the same <canvas>
  }
}
