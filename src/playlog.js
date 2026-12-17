// The play log (row 64): what happened on this device while the twins played, so a grown-up can save it from the
// parent panel and we can see real frame times, draw calls, stuck machines and errors from the real iPad.
// API (any file may call it; see dev-plan.md):
//   playlog.event(kind, data)  a notable thing (small plain data)       playlog.warn(kind, data)  something went wrong
//   playlog.summary()          numbers for the parent panel              playlog.save()  share or download the log
//   playlog.clear()
// main.js calls attach() once and tick() every frame. Everything else here is automatic: a session header, a window
// of frame times, draw calls and machine time shares every 10 s, every error, and pagehide. It is kept in
// localStorage (last 3 sessions, about 300 KB at most), so it survives a reload or a crash.

const KEY = 'excavate.log';
const MAX_BYTES = 300000;          // stored log cap (all sessions)
const MAX_ENTRIES = 1500;          // entries kept in memory for this session
const WINDOW_S = 10;               // seconds per frame-time window
const LONG_MS = 50;                // a frame this long is a visible hitch

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const r1 = (v) => Math.round(v * 10) / 10;
const r2 = (v) => Math.round(v * 100) / 100;

class PlayLog {
  constructor() {
    this.t0 = now();
    this.started = new Date().toISOString();
    this.entries = [];
    this.old = [];                    // earlier sessions from storage
    this.errors = 0; this.warnings = 0; this.events = 0;
    this.ms = new Float32Array(1200); this.n = 0;   // this window's frame times
    this.drawSum = 0; this.drawMax = 0; this.triMax = 0; this.drawN = 0;
    this.win = 0;                     // seconds into this window
    this.mach = { working: 0, driving: 0, blocked: 0, idle: 0, asleep: 0 };
    this.machTot = { working: 0, driving: 0, blocked: 0, idle: 0, asleep: 0 };
    this.last = new Map();            // machine -> { x, z, still }
    this.sampleT = 0;
    this.all = { frames: 0, sum: 0, long: 0, worst: 0, p95s: [], drawSum: 0, drawMax: 0, drawN: 0 };
    this.dirty = false; this.saveT = 0;
    try { const raw = localStorage.getItem(KEY); if (raw) { const o = JSON.parse(raw); if (Array.isArray(o.sessions)) this.old = o.sessions.slice(-2); } } catch (e) { /* storage off */ }
    if (typeof window !== 'undefined' && window.addEventListener) {
      window.addEventListener('error', (e) => this.error('error', { msg: String(e.message || e), at: `${e.filename || ''}:${e.lineno || 0}:${e.colno || 0}`, stack: e.error && e.error.stack ? String(e.error.stack).slice(0, 1200) : undefined }));
      window.addEventListener('unhandledrejection', (e) => { const r = e.reason; this.error('rejection', { msg: String((r && r.message) || r), stack: r && r.stack ? String(r.stack).slice(0, 1200) : undefined }); });
      window.addEventListener('pagehide', () => { this.add('pagehide', {}); this.store(); });
    }
  }

  // ---- main.js ----
  attach({ renderer, fleet, mode, seed, version } = {}) {
    this.renderer = renderer; this.fleet = fleet || [];
    const nav = typeof navigator !== 'undefined' ? navigator : {};
    const scr = typeof screen !== 'undefined' ? screen : {};
    this.add('start', {
      mode, seed, version, ua: String(nav.userAgent || '').slice(0, 200), cores: nav.hardwareConcurrency, mem: nav.deviceMemory,
      screen: [scr.width, scr.height], view: [typeof innerWidth !== 'undefined' ? innerWidth : 0, typeof innerHeight !== 'undefined' ? innerHeight : 0],
      dpr: typeof devicePixelRatio !== 'undefined' ? devicePixelRatio : 1, machines: this.fleet.length,
    });
  }
  // every frame: dt in seconds, drew = whether the scene was drawn this frame (quiet frames are not counted)
  tick(dt, drew) {
    this.win += dt;
    if (drew) {
      if (this.n < this.ms.length) this.ms[this.n++] = dt * 1000;
      const inf = this.renderer && this.renderer.info && this.renderer.info.render;
      if (inf) { this.drawSum += inf.calls; this.drawN++; if (inf.calls > this.drawMax) this.drawMax = inf.calls; if (inf.triangles > this.triMax) this.triMax = inf.triangles; }
    }
    if ((this.sampleT += dt) >= 1) { this.sampleMachines(this.sampleT); this.sampleT = 0; }
    if (this.win >= WINDOW_S) this.closeWindow();
    if ((this.saveT += dt) >= 30) { this.saveT = 0; if (this.dirty) this.store(); }
  }
  // the device dropped its drawing resolution (main.js slow-frame rule)
  dprDrop(dpr) { this.add('dpr', { dpr: r2(dpr) }); }

  // ---- anyone ----
  event(kind, data) { this.events++; this.add(String(kind).slice(0, 24), data); }
  warn(kind, data) { this.warnings++; this.add('warn', { kind: String(kind).slice(0, 24), ...(data || {}) }); }
  summary() {
    const A = this.all, mins = (now() - this.t0) / 60000;
    const p95 = A.p95s.length ? A.p95s.slice().sort((a, b) => a - b)[Math.floor(A.p95s.length * 0.95)] : 0;
    const tot = Object.values(this.machTot).reduce((a, b) => a + b, 0) || 1;
    const machines = {}; for (const k in this.machTot) machines[k] = r2(this.machTot[k] / tot);
    return {
      started: this.started, minutes: r1(mins),
      frames: { avg: A.frames ? r1(A.sum / A.frames) : 0, p95: r1(p95), worst: r1(A.worst), long: A.long },
      draws: { avg: A.drawN ? Math.round(A.drawSum / A.drawN) : 0, max: A.drawMax },
      machines, errors: this.errors, warnings: this.warnings, events: this.events, bytes: this.bytes(),
    };
  }
  text() {
    return JSON.stringify({ app: 'excavate', saved: new Date().toISOString(), summary: this.summary(), sessions: [...this.old, this.session()] }, null, 1);
  }
  async save() {
    this.closeWindow(); this.store();
    const name = `excavate-log-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`;
    const txt = this.text();
    try {
      if (typeof File !== 'undefined' && typeof navigator !== 'undefined' && navigator.canShare) {
        const f = new File([txt], name, { type: 'application/json' });
        if (navigator.canShare({ files: [f] })) { await navigator.share({ files: [f], title: 'Excavate play log' }); return true; }
      }
    } catch (e) { if (e && e.name === 'AbortError') return false; /* fall back to a download */ }
    try {
      const url = URL.createObjectURL(new Blob([txt], { type: 'application/json' }));
      const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      return true;
    } catch (e) { return false; }
  }
  clear() {
    this.old = []; this.entries = []; this.errors = this.warnings = this.events = 0;
    this.all = { frames: 0, sum: 0, long: 0, worst: 0, p95s: [], drawSum: 0, drawMax: 0, drawN: 0 };
    for (const k in this.machTot) this.machTot[k] = 0;
    try { localStorage.removeItem(KEY); } catch (e) { /* fine */ }
  }
  bytes() { try { return (localStorage.getItem(KEY) || '').length; } catch (e) { return 0; } }

  // ---- inside ----
  add(kind, data) {
    const e = { t: r1((now() - this.t0) / 1000), k: kind };
    if (data && typeof data === 'object') for (const key in data) { const v = data[key]; if (v !== undefined) e[key] = typeof v === 'number' ? r2(v) : (typeof v === 'string' ? v.slice(0, 1200) : v); }
    this.entries.push(e);
    if (this.entries.length > MAX_ENTRIES) this.entries.splice(1, this.entries.length - MAX_ENTRIES);   // keep the start entry
    this.dirty = true;
  }
  error(kind, data) {
    this.errors++;
    this.add(kind, data);
    const t = performance.now();
    if (!this.lastStore || t - this.lastStore > 2000) { this.lastStore = t; this.store(); }   // an error may be the last thing before a crash, but never write 300 KB every frame
  }
  // each machine's state this second: blocked = it has a job (driving or working) but hasn't moved for a second
  sampleMachines(dt) {
    const M = this.mach;
    for (const m of this.fleet) {
      if (!m || !m.root) continue;
      const p = m.root.position, L = this.last.get(m), st = m.state;
      const moved = L ? Math.hypot(p.x - L.x, p.z - L.z) > 0.05 : true;
      let k;
      if (st === 'asleep' || st === 'sleeping' || m.parked) k = 'asleep';
      else if (st === 'driving' || st === 'parking') k = moved ? 'driving' : 'blocked';
      else if (st === 'ready' && !(m.orders && m.orders.length) && !m.target) k = 'idle';
      else if (st === 'ready' && m.orders && m.orders.length && !moved && L && L.ready) k = 'blocked';
      else k = 'working';
      M[k] += dt; this.machTot[k] += dt;
      if (L) { L.x = p.x; L.z = p.z; L.ready = st === 'ready'; } else this.last.set(m, { x: p.x, z: p.z, ready: st === 'ready' });
    }
  }
  closeWindow() {
    const n = this.n, A = this.all;
    if (n > 0 || this.win > 0) {
      const a = Array.from(this.ms.subarray(0, n)).sort((x, y) => x - y);
      let sum = 0, long = 0; for (const v of a) { sum += v; if (v > LONG_MS) long++; }
      const p95 = n ? a[Math.min(n - 1, Math.floor(n * 0.95))] : 0, worst = n ? a[n - 1] : 0;
      const tot = Object.values(this.mach).reduce((x, y) => x + y, 0) || 1;
      const sh = {}; for (const k in this.mach) { sh[k] = r2(this.mach[k] / tot); this.mach[k] = 0; }
      this.add('win', { s: r1(this.win), frames: n, avg: n ? r1(sum / n) : 0, p95: r1(p95), worst: r1(worst), long,
        draws: this.drawN ? Math.round(this.drawSum / this.drawN) : 0, drawMax: this.drawMax, tris: this.triMax, ...sh });
      A.frames += n; A.sum += sum; A.long += long; if (worst > A.worst) A.worst = worst; if (n) A.p95s.push(p95);
      A.drawSum += this.drawSum; A.drawN += this.drawN; if (this.drawMax > A.drawMax) A.drawMax = this.drawMax;
    }
    this.n = 0; this.win = 0; this.drawSum = 0; this.drawN = 0; this.drawMax = 0; this.triMax = 0;
  }
  session() { return { started: this.started, entries: this.entries }; }
  store() {
    this.dirty = false;
    try {
      let sessions = [...this.old, this.session()];
      let s = JSON.stringify({ sessions });
      while (s.length > MAX_BYTES && sessions.length > 1) { sessions = sessions.slice(1); this.old = this.old.slice(1); s = JSON.stringify({ sessions }); }
      if (s.length > MAX_BYTES) { const keep = Math.max(50, Math.floor(this.entries.length / 2)); this.entries.splice(1, this.entries.length - keep); s = JSON.stringify({ sessions: [...this.old, this.session()] }); }
      localStorage.setItem(KEY, s);
    } catch (e) { /* full or off: the log stays in memory */ }
  }
}

export const playlog = new PlayLog();
