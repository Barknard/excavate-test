// The full screen button, top right beside the grown-up corner. One tap goes full screen. Getting out takes five taps
// in a row, so a toddler patting the button doesn't pop out by accident. Each tap shows a pop-up that says what is
// going on and counts down, so a grown-up knows what to do. The count starts over after a short pause.
// The browser's own ways out (Esc, the system swipe) always work too; nothing can stop those.

const TAPS = 5, RESET_MS = 2500;

const CSS = `
#fsBtn{all:unset;position:fixed;top:calc(env(safe-area-inset-top,0px) + 12px);right:calc(env(safe-area-inset-right,0px) + 132px);z-index:6;
  width:56px;height:56px;border-radius:18px;box-sizing:border-box;display:flex;align-items:center;justify-content:center;cursor:pointer;
  background:rgba(255,248,236,.82);border:3px solid #2a2118;box-shadow:0 4px 0 #2a2118;touch-action:manipulation;
  transition:transform .12s ease, box-shadow .12s ease, opacity .3s}
#fsBtn:active{transform:translateY(4px);box-shadow:0 0 0 #2a2118}
#fsBtn.in{opacity:.5}
#fsBtn svg{width:34px;height:34px}
#fsBtn.hide{display:none}
#fsPop{position:fixed;top:calc(env(safe-area-inset-top,0px) + 80px);right:calc(env(safe-area-inset-right,0px) + 70px);z-index:9;
  background:#2a2118;color:#fff8ec;border-radius:18px;padding:12px 16px 14px;max-width:min(300px,70vw);text-align:center;
  font:700 16px/1.3 ui-rounded,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;box-shadow:0 8px 20px rgba(0,0,0,.25);
  opacity:0;transform:translateY(-6px);transition:opacity .2s, transform .2s;pointer-events:none}
#fsPop.on{opacity:1;transform:none}
#fsPop::before{content:"";position:absolute;top:-9px;right:52px;border:10px solid transparent;border-top:0;border-bottom-color:#2a2118}
#fsPop .dots{display:flex;gap:8px;justify-content:center;margin-top:9px}
#fsPop .dots i{width:16px;height:16px;border-radius:50%;border:2.5px solid #fff8ec;box-sizing:border-box}
#fsPop .dots i.on{background:#ffc21a;border-color:#ffc21a}
@media (max-height:540px), (max-width:560px){
  #fsBtn{width:46px;height:46px;border-radius:15px;top:calc(env(safe-area-inset-top,0px) + 8px);right:calc(env(safe-area-inset-right,0px) + 86px)}
  #fsBtn svg{width:28px;height:28px}
  #fsPop{top:calc(env(safe-area-inset-top,0px) + 64px);right:calc(env(safe-area-inset-right,0px) + 30px);font-size:14px}
  #fsPop::before{right:46px}
}
`;

const ICON_IN = `<svg viewBox="0 0 32 32" fill="none" stroke="#2a2118" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round">
  <path d="M5 12V5h7M27 12V5h-7M5 20v7h7M27 20v7h-7"/></svg>`;
const ICON_OUT = `<svg viewBox="0 0 32 32" fill="none" stroke="#2a2118" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round">
  <path d="M12 5v7H5M20 5v7h7M12 27v-7H5M20 27v-7h7"/></svg>`;

const doc = document;
const fsElement = () => doc.fullscreenElement || doc.webkitFullscreenElement || null;
const canFull = () => {
  const el = doc.documentElement;
  if (!el) return false;
  return !!(el.requestFullscreen || el.webkitRequestFullscreen) && doc.fullscreenEnabled !== false && doc.webkitFullscreenEnabled !== false;
};

export class FullScreen {
  constructor() {
    const st = doc.createElement('style'); st.textContent = CSS; doc.head.appendChild(st);
    const b = this.btn = doc.createElement('button'); b.id = 'fsBtn'; b.setAttribute('aria-label', 'Full screen');
    const pop = this.pop = doc.createElement('div'); pop.id = 'fsPop'; pop.setAttribute('role', 'status');
    doc.body.appendChild(b); doc.body.appendChild(pop);
    this.count = 0; this.timer = null; this.popTimer = null;
    // iPhone Safari can't put a web page in full screen (Add to Home Screen does it instead), so the button hides there
    if (!canFull()) b.classList.add('hide');
    for (const t of ['pointerdown', 'touchstart', 'wheel']) b.addEventListener(t, (e) => e.stopPropagation(), { passive: true });
    b.addEventListener('click', (e) => { e.preventDefault(); this.tap(); });
    for (const t of ['fullscreenchange', 'webkitfullscreenchange']) doc.addEventListener(t, () => this.refresh());
    this.refresh();
  }

  get isFull() { return !!fsElement(); }

  refresh() {
    const full = this.isFull;
    if (full && !this.wasFull) this.say('Full screen. Grown-ups: tap this button 5 times to leave.', 0, false);
    this.wasFull = full;
    this.btn.innerHTML = full ? ICON_OUT : ICON_IN;
    this.btn.classList.toggle('in', full);
    this.btn.setAttribute('aria-label', full ? 'Leave full screen (tap 5 times)' : 'Full screen');
    if (!full) { this.count = 0; clearTimeout(this.timer); }
  }

  tap() {
    if (!this.isFull) { this.enter(); return; }
    this.count++;
    clearTimeout(this.timer);
    if (this.count >= TAPS) {
      this.count = 0;
      this.say('Leaving full screen', 0, false);
      this.exit();
      return;
    }
    const left = TAPS - this.count;
    this.say(`Grown-ups: tap ${left} more ${left === 1 ? 'time' : 'times'} to leave full screen`, this.count, true);
    this.timer = setTimeout(() => { this.count = 0; }, RESET_MS);
  }

  enter() {
    const el = doc.documentElement;
    try {
      const p = el.requestFullscreen ? el.requestFullscreen({ navigationUI: 'hide' }) : el.webkitRequestFullscreen();
      if (p && p.catch) p.catch(() => this.say("Full screen isn't allowed here. On an iPad, Add to Home Screen opens it full screen.", 0, false));
    } catch (err) {
      this.say("Full screen isn't allowed here. On an iPad, Add to Home Screen opens it full screen.", 0, false);
    }
  }

  exit() {
    try {
      const p = doc.exitFullscreen ? doc.exitFullscreen() : doc.webkitExitFullscreen && doc.webkitExitFullscreen();
      if (p && p.catch) p.catch(() => {});
    } catch (err) { /* already out */ }
  }

  // the pop-up: a line of words and, while counting, five dots that fill in
  say(text, filled, dots) {
    this.pop.innerHTML = '';
    const line = doc.createElement('div'); line.textContent = text; this.pop.appendChild(line);
    if (dots) {
      const row = doc.createElement('div'); row.className = 'dots';
      for (let i = 0; i < TAPS; i++) { const d = doc.createElement('i'); if (i < filled) d.className = 'on'; row.appendChild(d); }
      this.pop.appendChild(row);
    }
    this.pop.classList.add('on');
    clearTimeout(this.popTimer);
    this.popTimer = setTimeout(() => this.pop.classList.remove('on'), dots ? RESET_MS : 3500);
  }
}
