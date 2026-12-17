// Back to the start screen (Eddie: "the home button should work for an adult if tapped 5 times to go to the home
// screen to play again"). Five taps in a row on the house button open the start screen with its two cards, skipping
// the studio intro. A pop-up counts the taps down so a grown-up knows what to do; a toddler's single pat does nothing
// more than the button's own job. The count starts over after a short pause.
//   new HomeTaps(button, { quietFirst }) counts taps on a button that already exists (the preserve's yard button,
//   whose first tap still flies home to the yard); HomeTaps.button() makes a house button of its own (the sandbox).

const TAPS = 5, RESET_MS = 3000, doc = typeof document !== 'undefined' ? document : null;

const CSS = `
#homeBtn{all:unset;position:fixed;top:calc(env(safe-area-inset-top,0px) + 12px);left:calc(env(safe-area-inset-left,0px) + 130px);z-index:6;
  width:56px;height:56px;border-radius:18px;box-sizing:border-box;display:flex;align-items:center;justify-content:center;cursor:pointer;
  background:rgba(255,248,236,.82);border:3px solid #2a2118;box-shadow:0 4px 0 #2a2118;touch-action:manipulation;
  transition:transform .12s ease, box-shadow .12s ease}
#homeBtn:active{transform:translateY(4px);box-shadow:0 0 0 #2a2118}
#homeBtn svg{width:36px;height:36px}
#homePop{position:fixed;top:calc(env(safe-area-inset-top,0px) + 80px);left:calc(env(safe-area-inset-left,0px) + 90px);z-index:9;
  background:#2a2118;color:#fff8ec;border-radius:18px;padding:12px 16px 14px;max-width:min(300px,70vw);text-align:center;
  font:700 16px/1.3 ui-rounded,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;box-shadow:0 8px 20px rgba(0,0,0,.25);
  opacity:0;transform:translateY(-6px);transition:opacity .2s, transform .2s;pointer-events:none}
#homePop.on{opacity:1;transform:none}
#homePop::before{content:"";position:absolute;top:-9px;left:58px;border:10px solid transparent;border-top:0;border-bottom-color:#2a2118}
#homePop .dots{display:flex;gap:8px;justify-content:center;margin-top:9px}
#homePop .dots i{width:16px;height:16px;border-radius:50%;border:2.5px solid #fff8ec;box-sizing:border-box}
#homePop .dots i.on{background:#ffc21a;border-color:#ffc21a}
@media (max-height:540px), (max-width:560px){
  #homeBtn{width:46px;height:46px;border-radius:15px;top:calc(env(safe-area-inset-top,0px) + 8px);left:calc(env(safe-area-inset-left,0px) + 86px)}
  #homeBtn svg{width:30px;height:30px}
  #homePop{top:calc(env(safe-area-inset-top,0px) + 64px);left:calc(env(safe-area-inset-left,0px) + 50px);font-size:14px}
  #homePop::before{left:52px}
}`;

const HOUSE = `<svg viewBox="0 0 32 32" stroke="#2a2118" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round">
<path d="M4 15 L16 5 L28 15" fill="none"/><path d="M7 13 L7 27 L25 27 L25 13" fill="#f6b616"/><rect x="13" y="18" width="6" height="9" fill="#e8c58a"/></svg>`;

let styled = false;
function style() {
  if (styled || !doc) return;
  styled = true;
  const st = doc.createElement('style'); st.textContent = CSS; doc.head.appendChild(st);
}

export class HomeTaps {
  // the sandbox's own house button (top left, where the preserve has its yard button)
  static button() {
    if (!doc) return null;
    style();
    const b = doc.createElement('button');
    b.id = 'homeBtn'; b.setAttribute('aria-label', 'Start screen (tap 5 times)');
    b.innerHTML = HOUSE;
    for (const t of ['pointerdown', 'touchstart', 'wheel']) b.addEventListener(t, (e) => e.stopPropagation(), { passive: true });
    doc.body.appendChild(b);
    return new HomeTaps(b);
  }

  // quietFirst: the first tap is the button's own job (the yard), so the count shows from the second tap on
  constructor(btn, { quietFirst = false } = {}) {
    if (!doc || !btn) return;
    style();
    this.btn = btn; this.quietFirst = quietFirst;
    this.pop = doc.getElementById('homePop');
    if (!this.pop) { this.pop = doc.createElement('div'); this.pop.id = 'homePop'; this.pop.setAttribute('role', 'status'); doc.body.appendChild(this.pop); }
    this.count = 0; this.last = -Infinity; this.popTimer = null; this.leaving = false;
    btn.addEventListener('click', (e) => this.tap(e && e.timeStamp));
  }

  // when: the tap's own time (the event's timeStamp). The pause that starts the count over is measured between the
  // taps themselves, not by a timer: on a busy frame (the preserve on an older iPad) the taps can wait in a queue and
  // then all arrive at once, or a timer can fire late between them, and the count used to start over mid-way.
  tap(when) {
    if (this.leaving) return;
    const t = Number.isFinite(when) && when > 0 ? when : performance.now();
    if (t - this.last > RESET_MS) this.count = 0;
    this.last = t;
    this.count++;
    if (this.count >= TAPS) {
      this.count = 0; this.leaving = true;
      this.say('Going to the start screen', 0, false);
      setTimeout(() => this.go(), 350);
      return;
    }
    const left = TAPS - this.count;
    if (!(this.quietFirst && this.count === 1)) this.say(`Grown-ups: tap ${left} more ${left === 1 ? 'time' : 'times'} for the start screen`, this.count, true);
  }

  // the start screen: the title, then the Sandbox and Nature Preserve cards (no studio intro this time)
  go() {
    try { location.href = 'index.html?skip=1'; } catch (err) { this.leaving = false; }
  }

  say(text, filled, dots) {
    const p = this.pop;
    p.innerHTML = '';
    const line = doc.createElement('div'); line.textContent = text; p.appendChild(line);
    if (dots) {
      const row = doc.createElement('div'); row.className = 'dots';
      for (let i = 0; i < TAPS; i++) { const d = doc.createElement('i'); if (i < filled) d.className = 'on'; row.appendChild(d); }
      p.appendChild(row);
    }
    p.classList.add('on');
    clearTimeout(this.popTimer);
    this.popTimer = setTimeout(() => p.classList.remove('on'), dots ? RESET_MS : 3500);
  }
}
