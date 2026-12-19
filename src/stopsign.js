// The stop sign that rides on top of the picked machine's selection box. Press it and that machine drops every
// order, lets go of its load, tucks its bucket or arm away and waits where it is. It is a real button over the game
// (big enough for a small finger), so a press on it never reaches the sand underneath.
// Beside it (row 93, Eddie: "how do i best deselect a vehicle once selected? maybe add an 'x'?"): a round X button.
// Press it and the machine is put down (nothing picked: onDone); whatever it was doing it carries on doing.
import * as THREE from 'three';

const CSS = `
.stop-sign { position: fixed; left: 0; top: 0; width: 72px; height: 72px; margin: -36px 0 0 -36px; padding: 0; border: 0;
  background: none; cursor: pointer; z-index: 12; touch-action: none; -webkit-tap-highlight-color: transparent;
  filter: drop-shadow(0 3px 3px rgba(0,0,0,.35)); transition: opacity .2s; }
.stop-sign[hidden] { display: none; }
.stop-sign svg { width: 100%; height: 100%; display: block; transition: transform .12s; }
.stop-sign:active svg, .stop-sign.pressed svg { transform: scale(.86); }
.stop-sign.idle { opacity: .55; }
@media (hover: hover) { .stop-sign:hover svg { transform: scale(1.12); } }
.desel-x { position: fixed; left: 0; top: 0; width: 58px; height: 58px; margin: -29px 0 0 -29px; padding: 0; box-sizing: border-box;
  border: 3.5px solid #2a2118; border-radius: 50%; background: #fff8ec; cursor: pointer; z-index: 12; touch-action: none;
  -webkit-tap-highlight-color: transparent; filter: drop-shadow(0 3px 3px rgba(0,0,0,.3)); }
.desel-x[hidden] { display: none; }
.desel-x svg { width: 100%; height: 100%; display: block; transition: transform .12s; }
.desel-x:active svg, .desel-x.pressed svg { transform: scale(.84); }
@media (hover: hover) { .desel-x:hover svg { transform: scale(1.1); } }
`;
const X_SVG = `<svg viewBox="0 0 100 100" aria-hidden="true"><path d="M31 31 L69 69 M69 31 L31 69" stroke="#2a2118" stroke-width="13" stroke-linecap="round"/></svg>`;

// a real road sign: red octagon, white rim, STOP in bold white
const SVG = `<svg viewBox="0 0 100 100" aria-hidden="true">
  <polygon points="30,2 70,2 98,30 98,70 70,98 30,98 2,70 2,30" fill="#fff"/>
  <polygon points="32,7 68,7 93,32 93,68 68,93 32,93 7,68 7,32" fill="#d7262b"/>
  <polygon points="34,12 66,12 88,34 88,66 66,88 34,88 12,66 12,34" fill="none" stroke="#fff" stroke-width="2.5"/>
  <text x="50" y="61" text-anchor="middle" font-family="Arial Black, Arial, Helvetica, sans-serif" font-weight="900"
    font-size="30" fill="#fff" letter-spacing="-0.5">STOP</text>
</svg>`;

export class StopSign {
  constructor({ camera, canvas, onStop, onDone = null }) {
    this.camera = camera; this.canvas = canvas; this.onStop = onStop; this.onDone = onDone;
    this.machine = null;
    this.adopted = false;
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    const b = this.el = document.createElement('button');
    b.className = 'stop-sign'; b.type = 'button'; b.hidden = true;
    b.setAttribute('aria-label', 'Stop this machine');
    b.innerHTML = SVG;
    const press = (e) => {
      e.preventDefault(); e.stopPropagation();
      if (!this.machine) return;
      b.classList.add('pressed'); setTimeout(() => b.classList.remove('pressed'), 160);
      this.machine.stoppedAt = performance.now();   // input.js: the patches it had waiting are forgotten
      this.onStop(this.machine);
    };
    b.addEventListener('pointerdown', press);
    for (const t of ['pointerup', 'click', 'contextmenu']) b.addEventListener(t, (e) => { e.preventDefault(); e.stopPropagation(); });
    document.body.appendChild(b);
    this.v = new THREE.Vector3(); this.x = -1; this.y = -1;
    // the X: put the machine down (row 93). xb: where it is on screen { x, y, r } for the job ring to keep clear of
    const x = this.xEl = document.createElement('button');
    x.className = 'desel-x'; x.type = 'button'; x.hidden = true;
    x.setAttribute('aria-label', 'Put this machine down');
    x.innerHTML = X_SVG;
    // Changing strips on pointerdown sends the release click to a tool underneath.
    x.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      if (!this.machine || !this.onDone) return;
      x.classList.add('pressed'); setTimeout(() => x.classList.remove('pressed'), 160);
      this.onDone(this.machine);
    });
    for (const t of ['pointerdown', 'pointerup', 'contextmenu']) x.addEventListener(t, (e) => { e.preventDefault(); e.stopPropagation(); });
    if (onDone) document.body.appendChild(x);
    this.xb = null;
  }

  // m: the picked machine (or null); top: world point just above its selection box; show: false hides the sign;
  // xShow (default show): the X, which also shows while the machine is still waking up, so it can be put down any time
  update(m, top, show, xShow = show) {
    this.machine = m;
    const on = !!(m && top && show);
    if (this.el.hidden === on) this.el.hidden = !on;
    const xOn = !!(m && top && xShow && this.onDone);
    if (this.xEl.hidden === xOn) this.xEl.hidden = !xOn;
    if (!on && !xOn) { this.xb = null; return; }
    if (!this.adopted) {
      const v = this.v.copy(top).project(this.camera);
      const r = this.canvas.getBoundingClientRect();
      // keep the whole sign on screen (and clear of the tool tray's corner) even when the machine is near an edge
      const x = Math.max(r.left + 44, Math.min(r.right - 44, r.left + (v.x + 1) / 2 * r.width));
      const y = Math.max(r.top + 44, Math.min(r.bottom - 120, r.top + (1 - v.y) / 2 * r.height - 30));
      if (Math.abs(x - this.x) > 0.3 || Math.abs(y - this.y) > 0.3) {
        this.x = x; this.y = y;
        this.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
        // the X up and to the right of the sign, or straight right of it when the sign is up against the top
        let xx = x + 52, xy = y - 46;
        if (xy < r.top + 34) { xx = x + 70; xy = y; }
        if (xx > r.right - 34) xx = x - (xy === y ? 70 : 52);
        this.xb = { x: xx, y: xy, r: 29 };
        this.xEl.style.transform = `translate(${xx.toFixed(1)}px, ${xy.toFixed(1)}px)`;
      }
      if (!xOn) this.xb = null;
    } else {
      this.xb = null;
      if (this.el.style.transform) this.el.style.transform = '';
      if (this.xEl.style.transform) this.xEl.style.transform = '';
    }
    const busy = m.state !== 'ready' || (m.orders && m.orders.length > 0);
    this.el.classList.toggle('idle', !busy);
  }
}
