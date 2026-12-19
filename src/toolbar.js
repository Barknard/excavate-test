// Selecting a fleet icon keeps the camera where it is. Focus is a separate action.
import { TRAY, TRAY_TINT, HANDLE, HANDLE_UP, GROUND_ICONS, GROUND_COLORS, GROUND_PICK, bucketIcon, BUILD_ICON, SCENE_CARDS } from './tbicons.js';
const src = (svg) => 'data:image/svg+xml,' + encodeURIComponent(svg);

const CSS = `
#tools{position:fixed;left:calc(env(safe-area-inset-left,0px) + 62px);right:calc(env(safe-area-inset-right,0px) + 8px);
 bottom:calc(env(safe-area-inset-bottom,0px) + 9px);z-index:5;box-sizing:border-box;padding:4px 6px;
 border-radius:18px;border:3px solid #29241e;color:#fff2d4;background:#35312b;box-shadow:0 4px 0 #241e18,0 8px 20px #21180550;
 font:700 13px system-ui,sans-serif;touch-action:manipulation;user-select:none;transition:transform .24s ease,opacity .18s}
#tools.tucked{transform:translateY(calc(100% + env(safe-area-inset-bottom,0px) + 25px));opacity:0;pointer-events:none}
#tools.hide,#toolsHandle.hide,#tools [hidden]{display:none!important}
#tools .row,#tools .fleetRow,#tools .hands,#tools .machines,#tools .groups{display:flex;align-items:center;gap:5px;min-width:0}
#tools .hands,#tools .machines{overflow:auto hidden;scrollbar-width:none;overscroll-behavior-x:contain;touch-action:pan-x;padding:4px 2px 5px}
#tools .machines{flex:1}
#tools .row{justify-content:space-between;border-bottom:1px solid #fff2d433}
#tools button,#tools select{all:unset;box-sizing:border-box;width:50px;height:46px;border-radius:11px;display:flex;align-items:center;justify-content:center;
 cursor:pointer;position:relative;flex:none;--c:#fff4dd;--d:#bfab85;background:var(--c);color:#31261a;box-shadow:0 2px 0 var(--d)}
#tools button img{width:42px;height:42px;pointer-events:none}
#tools button:active{transform:translateY(2px);box-shadow:none}
#tools button.t-shovel{--c:#ffcc91}
#tools button.t-push{--c:#ffbaa8}
#tools button.t-bucket{--c:#c3e7a6}
#tools button.t-water{--c:#bde4ff}
#tools button.on{--c:#ffcb3d;--d:#dc951a;outline:2px solid #fff;outline-offset:0}
#tools button:focus-visible,#tools select:focus-visible,#tools .sizer:focus-within,#toolsHandle:focus-visible{outline:3px solid #78e6ff;outline-offset:-2px}
@media(hover:hover){#tools button:hover{filter:brightness(1.1)}#tools button:hover img{transform:scale(1.06)}}
#tools .sep{width:1px;height:30px;background:#fff2d466;margin:0 3px;flex:none}
#tools .sizer{flex:none;width:clamp(96px,12vw,168px);height:46px;border-radius:12px;background:#dfd1f4;display:flex;align-items:center;padding:0 9px;position:relative;box-sizing:border-box}
#tools .sizer::before{content:"";position:absolute;left:13px;right:13px;height:12px;background:#51337880;clip-path:polygon(0 42%,100% 0,100% 100%,0 58%);border-radius:4px}
#tools input{appearance:none;width:100%;height:44px;margin:0;background:transparent;touch-action:none;cursor:pointer;position:relative;outline:none}
#tools input::-webkit-slider-thumb{appearance:none;width:var(--k);height:var(--k);border-radius:50%;background:#fff4dd;border:3px solid #302820;box-shadow:0 2px 0 #67533e}
#tools input::-moz-range-thumb{width:var(--k);height:var(--k);border-radius:50%;box-sizing:border-box;background:#fff4dd;border:3px solid #302820}
#tools .machines button b{position:absolute;right:0;top:-3px;width:10px;height:10px;border-radius:50%;background:#13d4a4;border:2px solid #2a2118;display:none;z-index:2}
#tools .machines button.awake b{display:block}
#tools .machines button.tint:not(.on){--c:var(--tc);--d:var(--td)}
#tools .machines button.m-trencher:not(.on){--c:#fff1c6;--d:#c45723}
#tools .machines button.m-driller:not(.on){--c:#dff1fc;--d:#4d94c4}
#tools button.reset{--p:0;--c:#f2e5d0;background:conic-gradient(#7fd18f calc(var(--p)*1turn),var(--c) 0)}
#tools button.build{--c:#c8f0d2;--d:#3f9a6a}
#tools .groups button,#tools button.page,#tools select{box-shadow:none;background:#ffffff12;color:#fff4dd;width:auto;padding:0 13px;height:44px}
#tools .groups button[aria-pressed=true],#tools select{background:#ffcb3d;color:#302719}
#tools button.page{width:44px;font:600 26px system-ui;padding:0}
#tools button.page:disabled{opacity:.34;cursor:default}
#tools select{display:none;appearance:auto;padding:0 6px}
#tools .handNav{display:none}
@media(max-width:1099px){#tools .groups{display:none}#tools select{display:block}#tools .hands{flex:1}}
@media(max-width:685px),(max-height:540px){
 #tools{padding:2px 3px;border-radius:14px;border-width:2px}
 #tools .handNav{display:flex}
 #tools button{width:44px;height:44px}
 #tools .hands,#tools .machines,#tools .row,#tools .fleetRow{gap:4px}
 #tools button img{width:38px;height:38px}
 #tools select{max-width:78px}
}
@media(max-width:685px){#tools{left:calc(env(safe-area-inset-left,0px) + 5px);right:calc(env(safe-area-inset-right,0px) + 5px)}#tools .fleetRow{padding-left:50px}}
@media(max-height:540px) and (min-width:686px){
 #tools{display:grid;grid-template-columns:47% 53%}
 #tools .row{border:0;margin-right:5px}
}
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
#toolsHandle{all:unset;position:fixed;left:calc(env(safe-area-inset-left,0px) + 9px);bottom:calc(env(safe-area-inset-bottom,0px) + 16px);z-index:6;
 width:46px;height:46px;border-radius:14px;background:#ffcb3d;border:3px solid #29241e;box-shadow:0 3px #29241e;
 display:grid;place-items:center;cursor:pointer;touch-action:manipulation;box-sizing:border-box}
#toolsHandle img{width:36px;height:36px;pointer-events:none}
.tooltip-excavate{position:fixed;transform:translate(-50%,-100%);background:#28241e;color:#fff8ec;padding:9px 13px;border-radius:10px;z-index:7;
 pointer-events:none;max-width:calc(100vw - 50px);width:max-content;font:650 14px system-ui;opacity:0;box-shadow:0 4px 14px #21180533}
@media(prefers-reduced-motion:reduce){#tools{transition:none}}
`;
const HOLD = 1.2;   // seconds to hold the reset button, so a stray toddler tap never wipes the sandbox

const TOOLS = [['shovel', 'Remove dirt: drag or hold to carve earth away'], ['push', 'Hand: pick up a rock, a stick or a toy, and set it down'],
  ['bucket', 'Bucket: drag to pour new ground, tap for a tower'], ['water', 'Water: drag or hold to pour water']];
// Create Road draws a route for the eight construction passes.
TOOLS.push(['road','Create Road · Drag at least 6 m across clear ground']);
const SIZES = ['S', 'M', 'L', 'XL'];
// by kind of ground (an index into GROUND in sim.js)
import { GROUND as soils } from './materials.js';
const GROUND_TIPS = Object.fromEntries(GROUND_PICK.map(k => [k, 'Choose material · ' + soils[k].name]));

export class Toolbar {
  // onGround(): the ground picker was tapped (the caller picks the next kind and calls showGround)
  // onBuild(id): a quick-build card was tapped (id is one of the keys of SCENE_CARDS)
  constructor({ onTool, onMachine, onSize, onReset, tucked = false, onTuck, onGround, onBuild }) {
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    this.el = document.createElement('div'); this.el.id = 'tools';
    this.tip = document.createElement('div'); this.tip.className = 'tooltip-excavate';
    // row 1: hand tools (with the ground picker beside the bucket), size, reset. Row 2: every machine (scrolls sideways if the screen is narrow)
    const top = document.createElement('div'); top.className = 'row'; this.el.appendChild(top);
    const row1 = document.createElement('div'); row1.className = 'hands';
    this.strip(top,row1,'tools');
    this.buttons = new Map();
    this.ground = -1; this.groundBtn = null;
    for (const [id, tip] of TOOLS) {
      const b = this.button(TRAY[id], tip, () => onTool(id));
      b.classList.add('t-' + id);
      if(id==='road')b.setAttribute('aria-label','Create Road');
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
    this.fleetStrip();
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
    this.el.inert = this.tucked;
    this.handle.setAttribute('aria-expanded',String(!this.tucked));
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
    if (typeof tip === 'string') b.setAttribute('aria-label',tip);
    this.hover(b, tip);
    return b;
  }

  hover(b, text) {
    b.addEventListener('pointerenter', (e) => {
      if (e.pointerType !== 'mouse') return;
      const r = b.getBoundingClientRect();
      this.tip.textContent = typeof text === 'function' ? text() : text; const half = this.tip.offsetWidth / 2 + 5;
      this.tip.style.left = Math.max(half,Math.min(innerWidth-half,r.left+r.width/2)) + 'px'; this.tip.style.top = (r.top - 12) + 'px'; this.tip.style.opacity = 1;
    });
    b.addEventListener('pointerleave', () => { this.tip.style.opacity = 0; });
  }

  // Keep native touch panning and tab navigation. Arrow buttons and the
  // mouse wheel page just this strip, never the camera beneath it.
  strip(parent, rail, label) {
    const arrow = (sign) => {
      const b = document.createElement('button');
      b.className = 'page' + (rail.className === 'hands' ? ' handNav' : '');
      b.textContent = sign < 0 ? '\u2039' : '\u203a';
      b.setAttribute('aria-label',(sign < 0 ? 'Previous ' : 'Next ') + label);
      b.onclick = () => rail.scrollBy({left:sign*Math.max(48,rail.clientWidth-48),
        behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
      return b;
    };
    const prev = arrow(-1), next = arrow(1);
    parent.append(prev, rail, next);
    const update = () => {
      prev.disabled = rail.scrollLeft < 1;
      next.disabled = rail.scrollLeft + rail.clientWidth >= rail.scrollWidth - 1;
    };
    rail.addEventListener('scroll', () => { this.tip.style.opacity = 0; update(); },{passive:true});
    rail.addEventListener('wheel', e => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        rail.scrollLeft += e.deltaY * (e.deltaMode ? 48 : 1);
      }
    },{passive:false});
    new ResizeObserver(update).observe(rail);
    return update;
  }

  fleetStrip() {
    const row = document.createElement('div');
    row.className = 'fleetRow';
    this.el.appendChild(row);
    const tabs = this.tabs = document.createElement('div');
    tabs.className = 'groups';
    this.el.querySelector('.row').appendChild(tabs);
    const select = this.filter = document.createElement('select');
    select.setAttribute('aria-label','Fleet group');
    select.onchange = () => this.group(select.value);
    row.appendChild(select);
    for (const name of ['All','Dig','Haul','Roads','Lift','Support']) {
      const b = document.createElement('button');
      b.textContent = name;
      b.onclick = () => this.group(name);
      tabs.appendChild(b);
      select.add(new Option(name,name));
    }
    this.mrow = document.createElement('div');
    this.mrow.className = 'machines';
    this.checkFleet = this.strip(row,this.mrow,'vehicles');
  }

  group(name) {
    this.filter.value = name;
    for (const b of this.tabs.children) b.setAttribute('aria-pressed',String(b.textContent === name));
    for (const b of this.machineButtons.values()) b.hidden = name !== 'All' && b.dataset.group !== name;
    this.mrow.scrollLeft = 0;
    this.checkFleet();
  }

  setMachines(list) {
    this.mrow.innerHTML = ''; this.machineButtons.clear();
    for (const m of list) {
      // m.tray: a machine with a picture of its own (the four dump trucks, one per bed colour), its button tinted to match
      const b = this.button(TRAY[m.tray] || TRAY[m.kind] || TRAY.excavator, m.label, () => this.onMachine(m));
      if (m.kind) b.classList.add('m-' + m.kind);
      b.dataset.group = (['excavator','bulldozer','backhoe','skidsteer','loader','rockbreaker','trencher','driller'].includes(m.kind) ? 'Dig' :
        ['cabover','longnose','dumptruck','flatbed','logtruck'].includes(m.kind) ? 'Haul' :
        ['grader','padfoot','roller','mixer','reclaimer','spreader'].includes(m.kind) ? 'Roads' :
        ['mobilecrane','crane'].includes(m.kind) ? 'Lift' : 'Support');
      const tint = TRAY_TINT[m.tray];
      if (tint) { b.classList.add('tint'); b.style.setProperty('--tc', tint[0]); b.style.setProperty('--td', tint[1]); }
      this.machineButtons.set(m, b); this.mrow.appendChild(b);
    }
    this.group('All');
  }

  // sel: a tool id string or a machine
  show(sel, size) {
    for (const [id, b] of this.buttons) {
      b.classList.toggle('on', sel === id);
      b.setAttribute('aria-pressed',String(sel === id));
    }
    if (this.machineButtons.get(sel)?.hidden && sel !== this.selected) this.group('All');
    this.selected = sel;
    for (const [m, b] of this.machineButtons) {
      b.classList.toggle('on', sel === m);
      b.setAttribute('aria-pressed',String(sel === m));
      b.classList.toggle('awake', m.isAwake());
      if (sel === m && !b.hidden && b.scrollIntoView) b.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    if (typeof size === 'number' && document.activeElement !== this.sizeInput) { this.sizeInput.value = String(Math.round(Toolbar.slideOf(size))); this.knob(); }
  }
  // the ball on the slider grows with the size
  knob() { if (this.sizer.style.setProperty) this.sizer.style.setProperty('--k', Math.round(20 + 0.14 * +this.sizeInput.value) + 'px'); }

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
