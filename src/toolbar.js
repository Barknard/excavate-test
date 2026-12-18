// The tool tray along the bottom: four hand tools, the tool size, a hold-to-reset button, and one button for every
// machine, with big buttons for small fingers. A round handle at the bottom left tucks the tray away and brings it back.
// Tapping a machine button selects it and brings the camera to it; tapping a machine in the world does the same.
// Beside the bucket sits the ground picker: each tap moves on to the next kind the bucket pours (sand, soil, gravel, clay,
// rock).
// Beside the reset sits quick build: it opens a picker of picture cards (lake, road, hill, nature, castle, quarry), and a
// tapped card grows that scene in the sand in front of the camera (build.js). A tap outside the cards closes it.
import { TRAY, TRAY_TINT, HANDLE, HANDLE_UP, GROUND_ICONS, GROUND_COLORS, GROUND_PICK, bucketIcon, BUILD_ICON, SCENE_CARDS } from './tbicons.js';
const src = (svg) => 'data:image/svg+xml,' + encodeURIComponent(svg);

const CSS = `
#tools{position:fixed;left:calc(env(safe-area-inset-left,0px) + 92px);right:calc(env(safe-area-inset-right,0px) + 12px);
  bottom:calc(env(safe-area-inset-bottom,0px) + 12px);z-index:5;display:flex;flex-direction:column;align-items:flex-start;gap:10px;
  width:max-content;max-width:calc(100vw - 104px);padding:20px 14px 14px;border-radius:28px;
  background:radial-gradient(circle at 20% 30%,rgba(255,255,255,.55) 0 2px,transparent 3px) 0 0/22px 22px,
    radial-gradient(circle at 70% 80%,rgba(201,157,90,.28) 0 1.5px,transparent 2.5px) 0 0/17px 17px,linear-gradient(#fff3d6,#f3dca8);
  border:4px solid #2a2118;box-shadow:0 7px 0 #2a2118,0 12px 24px rgba(0,0,0,.22);box-sizing:border-box;
  font:700 12px ui-rounded,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:#2a2118;touch-action:manipulation;
  -webkit-user-select:none;user-select:none;transition:transform .4s cubic-bezier(.5,1.6,.5,1), opacity .3s ease}
#tools::before{content:"";position:absolute;left:14px;right:14px;top:5px;height:9px;border-radius:6px;border:2.5px solid #2a2118;
  background:repeating-linear-gradient(-45deg,#ffc21a 0 9px,#2a2118 9px 18px)}
#tools.tucked{transform:translateY(calc(100% + 40px));opacity:0;pointer-events:none}
#tools.hide,#toolsHandle.hide{display:none}
#tools .row{display:flex;align-items:center;gap:10px;max-width:100%}
#tools button{all:unset;box-sizing:border-box;width:72px;height:72px;border-radius:22px;display:flex;align-items:center;justify-content:center;
  cursor:pointer;border:3px solid #2a2118;position:relative;flex:0 0 auto;--c:#fff8ec;--d:#cdb68b;background:var(--c);
  box-shadow:0 5px 0 var(--d),0 5px 0 2.5px #2a2118;margin-bottom:7px;transition:transform .12s ease, box-shadow .12s ease, background .2s}
#tools button::after{content:"";position:absolute;left:8px;right:8px;top:4px;height:12px;border-radius:10px;background:rgba(255,255,255,.45);pointer-events:none}
#tools button img{width:58px;height:58px;pointer-events:none;position:relative;z-index:1;transition:transform .2s cubic-bezier(.5,1.8,.5,1)}
#tools button:active{transform:translateY(5px);box-shadow:0 0 0 var(--d),0 0 0 2.5px #2a2118}
#tools button.t-shovel{--c:#ffc78a;--d:#d9822a}
#tools button.t-push{--c:#ffb3a6;--d:#d65a4a}
#tools button.t-bucket{--c:#b8e59a;--d:#5ea53f}
#tools button.t-water{--c:#aedcf8;--d:#3f8fc4}
#tools button.ground{--c:#fff3d6;--d:#c99d5a}
#tools button.size{--c:#dcc8f6;--d:#9273c4}
#tools button.on{--c:#ffd84d;--d:#d48a06;outline:4px solid #fff;outline-offset:3px}
#tools button.on img{animation:tb-bob 1.8s ease-in-out infinite}
@keyframes tb-bob{0%,100%{transform:translateY(0) rotate(0)}30%{transform:translateY(-3px) rotate(-4deg)}70%{transform:translateY(-1px) rotate(3deg)}}
@media (prefers-reduced-motion:reduce){#tools button.on img{animation:none}}
@media (hover:hover){#tools button:hover img{transform:scale(1.18) rotate(-4deg)}}
#tools .sep{width:4px;height:56px;border-radius:3px;background:repeating-linear-gradient(#2a2118 0 6px,transparent 6px 11px);opacity:.35;margin:0 2px;flex:0 0 auto}
#tools .sizer{flex:0 0 auto;width:178px;height:70px;box-sizing:border-box;border-radius:22px;border:3px solid #2a2118;background:#dcc8f6;
  box-shadow:0 6px 0 #9273c4,0 6px 0 3px #2a2118;margin-bottom:6px;display:flex;align-items:center;padding:0 12px;position:relative}
#tools .sizer::before{content:"";position:absolute;left:20px;right:20px;top:50%;height:22px;margin-top:-11px;background:#2a2118;opacity:.22;
  clip-path:polygon(0 42%,100% 0,100% 100%,0 58%);border-radius:6px;pointer-events:none}
#tools .sizer input{-webkit-appearance:none;appearance:none;width:100%;height:60px;margin:0;background:transparent;touch-action:none;cursor:pointer;position:relative;z-index:1}
#tools .sizer input:focus{outline:none}
#tools .sizer input::-webkit-slider-runnable-track{height:60px;background:transparent}
#tools .sizer input::-moz-range-track{height:60px;background:transparent}
#tools .sizer input::-webkit-slider-thumb{-webkit-appearance:none;width:var(--k,40px);height:var(--k,40px);margin-top:calc((60px - var(--k,40px)) / 2);border-radius:50%;
  background:radial-gradient(circle at 35% 32%,#fbe6bd,#d6a965 60%,#b98a46);border:3px solid #2a2118;box-shadow:0 3px 0 #2a2118}
#tools .sizer input::-moz-range-thumb{width:var(--k,40px);height:var(--k,40px);border-radius:50%;box-sizing:border-box;
  background:radial-gradient(circle at 35% 32%,#fbe6bd,#d6a965 60%,#b98a46);border:3px solid #2a2118;box-shadow:0 3px 0 #2a2118}
#tools .machines{display:flex;gap:10px;overflow-x:auto;scrollbar-width:none;max-width:100%;padding:2px 2px 0}
#tools .machines::-webkit-scrollbar{display:none}
#tools .machines button{width:70px;height:70px}
#tools .machines button img{width:60px;height:60px}
#tools .machines button b{position:absolute;right:-5px;top:-6px;width:13px;height:13px;border-radius:50%;background:#ff9a1f;border:2.5px solid #2a2118;display:none;z-index:2;
  box-shadow:0 0 0 0 rgba(255,154,31,.6);animation:tb-beacon 1.6s ease-in-out infinite}
@keyframes tb-beacon{0%,100%{box-shadow:0 0 0 0 rgba(255,154,31,.55)}50%{box-shadow:0 0 0 6px rgba(255,154,31,0)}}
#tools .machines button.awake b{display:block}
#tools .machines button.tint:not(.on){--c:var(--tc);--d:var(--td)}
#tools .machines button.m-driller:not(.on):not(.tint){--c:#dff1fc;--d:#4d94c4}
#tools button.reset{--p:0;--c:#fff8ec;--d:#3f8a4c;background:conic-gradient(#7fd18f calc(var(--p)*1turn), var(--c) 0)}
#tools button.build{--c:#c8f0d2;--d:#3f9a6a}
#buildPick{position:fixed;inset:0;z-index:9;display:flex;align-items:center;justify-content:center;background:rgba(42,33,24,.28);
  touch-action:manipulation;-webkit-user-select:none;user-select:none;opacity:1;transition:opacity .2s ease}
#buildPick.hide{opacity:0;pointer-events:none}
#buildPick .cards{display:grid;grid-template-columns:repeat(3,auto);gap:16px;padding:22px;border-radius:30px;border:4px solid #2a2118;
  background:linear-gradient(#fff3d6,#f3dca8);box-shadow:0 7px 0 #2a2118,0 14px 30px rgba(0,0,0,.25);transition:transform .3s cubic-bezier(.5,1.6,.5,1)}
#buildPick.hide .cards{transform:scale(.85) translateY(30px)}
#buildPick button{all:unset;box-sizing:border-box;width:170px;height:134px;border-radius:22px;border:3.5px solid #2a2118;overflow:hidden;cursor:pointer;
  background:#cfeaf6;box-shadow:0 6px 0 #2a2118;transition:transform .12s ease, box-shadow .12s ease;display:block}
#buildPick button img{width:100%;height:100%;display:block;pointer-events:none}
#buildPick button{position:relative}
#buildPick button.on{border-color:#e8742a;box-shadow:0 6px 0 #e8742a,0 0 0 4px rgba(255,138,61,.45)}
#buildPick button.on::after{content:'\\2715';position:absolute;right:7px;top:7px;width:32px;height:32px;border-radius:50%;
  background:rgba(255,255,255,.92);border:3px solid #e8742a;color:#6b6b6b;font:900 18px/32px Arial,Helvetica,sans-serif;text-align:center}
#buildPick button:active{transform:translateY(5px);box-shadow:0 1px 0 #2a2118}
@media (hover:hover){#buildPick button:hover{transform:translateY(-3px) rotate(-1.5deg)}}
@media (max-height:540px), (max-width:560px){
  #buildPick .cards{gap:10px;padding:14px;border-radius:22px;border-width:3px}
  #buildPick button{width:min(128px,26vw);height:min(100px,20vw,28vh);border-radius:16px;border-width:3px;box-shadow:0 4px 0 #2a2118}
}
#toolsHandle{all:unset;position:fixed;left:calc(env(safe-area-inset-left,0px) + 12px);bottom:calc(env(safe-area-inset-bottom,0px) + 19px);z-index:6;
  width:72px;height:72px;border-radius:50%;background:#ffd84d;border:4px solid #2a2118;box-shadow:0 6px 0 #2a2118,0 10px 18px rgba(0,0,0,.2);
  display:flex;align-items:center;justify-content:center;cursor:pointer;touch-action:manipulation;box-sizing:border-box;transition:transform .12s ease, box-shadow .12s ease}
#toolsHandle:active{transform:translateY(5px);box-shadow:0 1px 0 #2a2118}
#toolsHandle img{width:52px;height:52px;pointer-events:none}
.tooltip-excavate{position:fixed;transform:translate(-50%,-100%);background:#2a2118;color:#fff8ec;padding:10px 18px;border-radius:16px;z-index:7;
  pointer-events:none;white-space:nowrap;font:800 22px ui-rounded,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;opacity:0;transition:opacity .15s;
  box-shadow:0 6px 16px rgba(0,0,0,.25)}
#tools{max-width:calc(100vw - 104px - env(safe-area-inset-left,0px) - env(safe-area-inset-right,0px))}
/* phones and other small screens: smaller buttons (still bigger than a toddler fingertip) */
@media (max-height:540px), (max-width:560px){
  #tools{left:calc(env(safe-area-inset-left,0px) + 74px);right:calc(env(safe-area-inset-right,0px) + 8px);bottom:calc(env(safe-area-inset-bottom,0px) + 8px);
    max-width:calc(100vw - 82px - env(safe-area-inset-left,0px) - env(safe-area-inset-right,0px));
    padding:15px 10px 8px;gap:8px;border-radius:22px;border-width:3px;box-shadow:0 5px 0 #2a2118,0 8px 16px rgba(0,0,0,.2)}
  #tools::before{top:3px;height:7px;left:12px;right:12px}
  #tools .row,#tools .machines{gap:7px}
  #tools button,#tools .machines button{width:54px;height:54px;border-radius:17px;margin-bottom:5px;box-shadow:0 4px 0 var(--d),0 4px 0 2.5px #2a2118}
  #tools button:active{transform:translateY(4px)}
  #tools button img{width:44px;height:44px}
  #tools .machines button img{width:46px;height:46px}
  #tools .sep{height:42px}
  #tools .sizer{width:138px;height:54px;border-radius:17px;padding:0 8px;margin-bottom:5px;box-shadow:0 4px 0 #9273c4,0 4px 0 2.5px #2a2118}
  #tools .sizer input{height:50px}
  #tools .sizer input::-webkit-slider-runnable-track{height:50px}
  #tools .sizer input::-webkit-slider-thumb{width:calc(var(--k,40px) * .8);height:calc(var(--k,40px) * .8);margin-top:calc((50px - var(--k,40px) * .8) / 2)}
  #tools button.on{outline-width:3px;outline-offset:2px}
  #toolsHandle{left:calc(env(safe-area-inset-left,0px) + 8px);bottom:calc(env(safe-area-inset-bottom,0px) + 13px);width:58px;height:58px;border-width:3px}
  #toolsHandle img{width:42px;height:42px}
  .tooltip-excavate{font-size:17px;padding:8px 14px}
}
/* short screens (a phone held sideways): one row, the machines scroll sideways beside the tools */
@media (max-height:540px){
  #tools{flex-direction:row;align-items:flex-start}
  #tools .row{flex:0 0 auto}
  #tools .machines{min-width:0;flex:1 1 auto}
}
`;
const HOLD = 1.2;   // seconds to hold the reset button, so a stray toddler tap never wipes the sandbox

const TOOLS = [['shovel', 'Remove dirt: drag or hold to carve earth away'], ['push', 'Hand: pick up a rock, a stick or a toy, and set it down'],
  ['bucket', 'Bucket: drag to pour new ground, tap for a tower'], ['water', 'Water: drag or hold to pour water']];
// row 81 (testing behind ?road=1 until the crew's road build lands): drag a road, the machines build it layer by layer
if (globalThis.location && /[?&]road=1/.test(globalThis.location.search || '')) TOOLS.push(['road', 'Road: drag a road, the machines build it']);
const SIZES = ['S', 'M', 'L', 'XL'];
// by kind of ground (an index into GROUND in sim.js)
const GROUND_TIPS = { 0: 'Sand', 1: 'Soil', 2: 'Gravel', 3: 'Clay', 6: 'Rock' };
for (const k in GROUND_TIPS) GROUND_TIPS[k] = `Bucket ground: ${GROUND_TIPS[k]} (tap for the next one)`;

export class Toolbar {
  // onGround(): the ground picker was tapped (the caller picks the next kind and calls showGround)
  // onBuild(id): a quick-build card was tapped (id is one of the keys of SCENE_CARDS)
  constructor({ onTool, onMachine, onSize, onReset, tucked = false, onTuck, onGround, onBuild }) {
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    this.el = document.createElement('div'); this.el.id = 'tools';
    this.tip = document.createElement('div'); this.tip.className = 'tooltip-excavate';
    // row 1: hand tools (with the ground picker beside the bucket), size, reset. Row 2: every machine (scrolls sideways if the screen is narrow)
    const row1 = document.createElement('div'); row1.className = 'row'; this.el.appendChild(row1);
    this.buttons = new Map();
    this.ground = -1; this.groundBtn = null;
    for (const [id, tip] of TOOLS) {
      const b = this.button(TRAY[id], tip, () => onTool(id));
      b.classList.add('t-' + id);
      this.buttons.set(id, b); row1.appendChild(b);
      if (id === 'bucket' && onGround) {
        const g = this.groundBtn = this.button(GROUND_ICONS[0], () => GROUND_TIPS[Math.max(0, this.ground)], () => onGround());
        g.classList.add('ground');
        g.setAttribute('aria-label', 'Pick the ground the bucket pours');
        row1.appendChild(g);
      }
    }
    // the brush size: a chunky slider from a fine line to a big sweep (the ball grows as it slides). It sets the hand tools
    // and how wide a machine's paint stroke is.
    const sz = this.sizer = document.createElement('div'); sz.className = 'sizer';
    const r = this.sizeInput = document.createElement('input');
    r.type = 'range'; r.min = '0'; r.max = '100'; r.step = '1'; r.setAttribute('aria-label', 'Brush size');
    r.addEventListener('input', () => { this.knob(); onSize(Toolbar.sizeOf(+r.value)); });
    for (const t of ['pointerdown', 'touchstart']) r.addEventListener(t, (e) => e.stopPropagation(), { passive: true });
    sz.appendChild(r);
    this.hover(sz, 'Brush size ([ and ] keys)');
    row1.appendChild(sz);
    const sep = document.createElement('div'); sep.className = 'sep'; row1.appendChild(sep);
    if (onBuild) {
      this.buildBtn = this.button(BUILD_ICON, 'Quick build: pick a scene to grow in the sand', () => this.openBuild());
      this.buildBtn.classList.add('build');
      this.buildBtn.setAttribute('aria-label', 'Quick build');
      row1.appendChild(this.buildBtn);
      this.makeBuildPicker(onBuild);
    }
    this.resetBtn = this.holdButton(onReset);
    row1.appendChild(this.resetBtn);
    this.mrow = document.createElement('div'); this.mrow.className = 'machines'; this.el.appendChild(this.mrow);
    this.onMachine = onMachine;
    this.machineButtons = new Map();
    // the hide-away handle: tucks the whole tray down out of sight, and brings it back
    this.handle = document.createElement('button'); this.handle.id = 'toolsHandle';
    this.handle.innerHTML = `<img alt="" src="data:image/svg+xml,${encodeURIComponent(HANDLE)}">`;
    this.handle.setAttribute('aria-label', 'Hide or show the tools');
    this.handle.addEventListener('click', (e) => { e.preventDefault(); this.setTucked(!this.tucked); if (onTuck) onTuck(this.tucked); });
    this.hover(this.handle, 'Hide or show the tools');
    document.body.appendChild(this.el); document.body.appendChild(this.handle); document.body.appendChild(this.tip);
    this.setTucked(tucked);
    // touches on the bar never reach the sand
    for (const el of [this.el, this.handle]) for (const t of ['pointerdown', 'touchstart', 'wheel']) el.addEventListener(t, (e) => e.stopPropagation(), { passive: true });
  }

  setTucked(v) {
    this.tucked = !!v;
    this.el.classList.toggle('tucked', this.tucked);
    this.handle.classList.toggle('tucked', this.tucked);
    const img = this.handle.querySelector && this.handle.querySelector('img');
    if (img) img.src = src(this.tucked ? HANDLE_UP : HANDLE);
    this.tip.style.opacity = 0;
  }

  // the quick-build picker: big picture cards over a dimmed screen; a card builds its scene, a tap beside them closes it
  makeBuildPicker(onBuild) {
    const el = this.buildPick = document.createElement('div'); el.id = 'buildPick'; el.className = 'hide';
    el.setAttribute('aria-hidden', 'true');
    const cards = document.createElement('div'); cards.className = 'cards'; el.appendChild(cards);
    const names = { lake: 'Lake', road: 'Road', hill: 'Hill', nature: 'Nature', castle: 'Castle', quarry: 'Quarry' };
    for (const id of Object.keys(SCENE_CARDS)) {
      const b = document.createElement('button');
      b.innerHTML = `<img alt="" src="${src(SCENE_CARDS[id])}">`;
      b.setAttribute('aria-label', names[id] || id);
      b.dataset.scene = id;
      b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); this.closeBuild(); onBuild(id); });
      cards.appendChild(b);
    }
    el.addEventListener('click', (e) => { if (e.target === el) this.closeBuild(); });
    for (const t of ['pointerdown', 'touchstart', 'wheel']) el.addEventListener(t, (e) => e.stopPropagation(), { passive: true });
    document.body.appendChild(el);
  }
  openBuild() { if (this.buildPick) { this.buildPick.classList.remove('hide'); this.buildPick.setAttribute('aria-hidden', 'false'); this.tip.style.opacity = 0; } }
  closeBuild() { if (this.buildPick) { this.buildPick.classList.add('hide'); this.buildPick.setAttribute('aria-hidden', 'true'); } }
  get buildOpen() { return !!this.buildPick && !this.buildPick.classList.contains('hide'); }
  // the scene the machines are building now (or null): its card shows a little x (tap it again to stop the build)
  markBuild(id) {
    if (!this.buildPick) return;
    for (const b of this.buildPick.querySelectorAll('button')) {
      const on = b.dataset.scene === id;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }

  // Reset only fires after a steady 1.2 s hold: a ring fills around the button while it is held.
  holdButton(fn) {
    const b = document.createElement('button'); b.className = 'reset';
    b.innerHTML = `<img alt="" src="data:image/svg+xml,${encodeURIComponent(TRAY.reset)}">`;
    b.setAttribute('aria-label', 'Hold to smooth the sand and start over');
    this.hover(b, 'Hold to smooth the sand and start over');
    let t0 = 0, raf = 0;
    const stop = () => { cancelAnimationFrame(raf); raf = 0; t0 = 0; b.style.setProperty('--p', 0); };
    const tick = (now) => {
      const p = Math.min(1, (now - t0) / (HOLD * 1000));
      b.style.setProperty('--p', p);
      if (p >= 1) { stop(); fn(); return; }
      raf = requestAnimationFrame(tick);
    };
    b.addEventListener('pointerdown', (e) => { if (raf) return; t0 = performance.now(); raf = requestAnimationFrame(tick); try { b.setPointerCapture(e.pointerId); } catch (err) { /* fine */ } });
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(t, stop);
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    return b;
  }

  button(svg, tip, fn) {
    const b = document.createElement('button');
    b.innerHTML = `<img alt="" src="data:image/svg+xml,${encodeURIComponent(svg)}"><b></b>`;
    b.addEventListener('click', (e) => { e.preventDefault(); fn(); });
    this.hover(b, tip);
    return b;
  }

  hover(b, text) {
    b.addEventListener('pointerenter', (e) => {
      if (e.pointerType !== 'mouse') return;
      const r = b.getBoundingClientRect();
      this.tip.textContent = typeof text === 'function' ? text() : text; this.tip.style.left = (r.left + r.width / 2) + 'px'; this.tip.style.top = (r.top - 12) + 'px'; this.tip.style.opacity = 1;
    });
    b.addEventListener('pointerleave', () => { this.tip.style.opacity = 0; });
  }

  setMachines(list) {
    this.mrow.innerHTML = ''; this.machineButtons.clear();
    for (const m of list) {
      // m.tray: a machine with a picture of its own (the four dump trucks, one per bed colour), its button tinted to match
      const b = this.button(TRAY[m.tray] || TRAY[m.kind] || TRAY.excavator, m.label, () => this.onMachine(m));
      if (m.kind) b.classList.add('m-' + m.kind);
      const tint = TRAY_TINT[m.tray];
      if (tint) { b.classList.add('tint'); b.style.setProperty('--tc', tint[0]); b.style.setProperty('--td', tint[1]); }
      this.machineButtons.set(m, b); this.mrow.appendChild(b);
    }
  }

  // sel: a tool id string or a machine
  show(sel, size) {
    for (const [id, b] of this.buttons) b.classList.toggle('on', sel === id);
    for (const [m, b] of this.machineButtons) {
      b.classList.toggle('on', sel === m);
      b.classList.toggle('awake', m.isAwake());
      if (sel === m && b.scrollIntoView) b.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    if (typeof size === 'number' && document.activeElement !== this.sizeInput) { this.sizeInput.value = String(Math.round(Toolbar.slideOf(size))); this.knob(); }
  }
  // the ball on the slider grows with the size
  knob() { if (this.sizer.style.setProperty) this.sizer.style.setProperty('--k', Math.round(26 + 0.24 * +this.sizeInput.value) + 'px'); }

  // g: the kind the bucket pours (0 sand, 1 soil, 2 gravel, 3 clay, 6 rock). The picker and the bucket both show it.
  showGround(g) {
    g = GROUND_ICONS[g] ? g : 0;
    if (!this.groundBtn || g === this.ground) return;
    this.ground = g;
    this.groundBtn.querySelector('img').src = src(GROUND_ICONS[g]);
    this.groundBtn.style.setProperty('--d', GROUND_COLORS[g][1]);
    const bk = this.buttons.get('bucket'), img = bk && bk.querySelector('img');
    if (img) img.src = src(bucketIcon(g));
  }

  refreshAwake() { for (const [m, b] of this.machineButtons) b.classList.toggle('awake', m.isAwake()); }
  setVisible(v) { this.el.classList.toggle('hide', !v); this.handle.classList.toggle('hide', !v); }
  static nextSize(cur) { return SIZES[(SIZES.indexOf(cur) + 1) % SIZES.length]; }
  // the kinds the bucket can pour (sand, soil, gravel, clay, rock), in the picker's order: the one after g, and whether
  // g is one of them (a saved choice from an older version may not be)
  static nextGround(g) { return GROUND_PICK[(GROUND_PICK.indexOf(g) + 1) % GROUND_PICK.length]; }
  static groundOk(g) { return GROUND_PICK.includes(g); }
  // slider 0..100 <-> brush radius 0.25..1.6 world units (even steps on a log scale, so small sizes get room)
  static sizeOf(v) { return 0.25 * Math.pow(1.6 / 0.25, Math.max(0, Math.min(100, v)) / 100); }
  static slideOf(r) { return 100 * Math.log(Math.max(0.25, Math.min(1.6, r)) / 0.25) / Math.log(1.6 / 0.25); }
}
