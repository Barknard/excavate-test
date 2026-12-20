// The grown-up panel (two fingers held in the top-left corner, or the P key) and saved state.
// This is the only place in the game with words. Children never see a menu.

import { playlog } from './playlog.js';
import * as weatherMod from './weather.js';   // row 54: WEATHER_MODES (Lane N), read only if it is there
import { season, SEASONS } from './season.js';   // row 55: the season pick (Lane W reads it once at load)

const KEY = 'excavate.v1';

export class Store {
  constructor() {
    this.data = { minutes: 0, volume: 0.55, view: 'close', brush: 'L', contours: true, reduced: false, quality: 'auto', sunlight: 'auto', weather: 'sunny', season: 'calendar', sand: null };
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) Object.assign(this.data, JSON.parse(raw));
      if (!this.data.timerOptional) { this.data.minutes = 0; this.data.timerOptional = true; }   // one-time: the old 10-minute default is gone; a timer is only ever set on purpose
    } catch (e) { /* private mode or storage off: play without saving */ }
  }
  save() {
    try { localStorage.setItem(KEY, JSON.stringify(this.data)); return true; } catch (e) { return false; }
  }
}

const CSS = `
#parent{position:fixed;inset:0;display:none;align-items:center;justify-content:center;background:rgba(30,24,18,.45);z-index:10;
  font:16px/1.35 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:#2a2118;touch-action:manipulation}
#parent.open{display:flex}
#parent .card{background:#fff8ec;border-radius:22px;padding:22px 24px 18px;width:min(440px,92vw);max-height:90vh;overflow:auto;
  box-shadow:0 10px 40px rgba(0,0,0,.25);border:3px solid #2a2118}
#parent h2{margin:0 0 4px;font-size:22px}
#parent .sub{margin:0 0 14px;color:#6b5a46;font-size:14px}
#parent .row{margin:14px 0}
#parent .lbl{font-weight:600;margin-bottom:6px}
#parent .seg{display:flex;gap:8px;flex-wrap:wrap}
#parent button{font:inherit;border:2px solid #2a2118;background:#fff;border-radius:12px;padding:10px 14px;min-width:64px;cursor:pointer;color:#2a2118}
#parent button.on{background:#f5b335}
#parent button.wide{width:100%;margin-top:8px}
#parent button.done{background:#2a2118;color:#fff8ec}
#parent .log{font-size:14px;color:#6b5a46;margin:0 0 4px}
#parent .seg2{display:flex;gap:8px}
#parent .seg2 button{flex:1}
#parent .note{font-size:13px;color:#6b5a46;margin-top:14px}
`;

export class ParentPanel {
  constructor(store, actions) {
    this.store = store; this.actions = actions;
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    const el = this.el = document.createElement('div');
    el.id = 'parent';
    el.innerHTML = `<div class="card" role="dialog" aria-label="Grown-up settings">
      <h2>Grown-ups</h2>
      <p class="sub">Each map resumes on this device. Tap outside to go back to the sandbox. On a keyboard, [ and ] change the tool size, arrow keys look around.</p>
      <div class="row"><div class="lbl">Play time before sunset</div><div class="seg" data-k="minutes">
        <button data-v="0">Off</button><button data-v="5">5 min</button><button data-v="10">10 min</button><button data-v="15">15 min</button></div></div>
      <div class="row"><div class="lbl">View</div><div class="seg" data-k="view">
        <button data-v="close">Close up, follows the picked machine</button><button data-v="whole">Whole site on one screen</button></div></div>
      <div class="row"><div class="lbl">Warning lights</div><div class="seg" data-k="reduced">
        <button data-v="false">Normal</button><button data-v="true">Reduced flashing</button></div></div>
      <div class="row"><div class="lbl">Graphics</div><div class="seg" data-k="quality">
        <button data-v="auto">Auto</button><button data-v="0">Performance</button><button data-v="1">Balanced</button><button data-v="2">Ultra</button></div></div>
      <div class="row"><div class="lbl">Elevation lines on the sand</div><div class="seg" data-k="contours">
        <button data-v="true">On</button><button data-v="false">Off</button></div></div>
      <div class="row"><div class="lbl">Sunlight</div><div class="seg" data-k="sunlight">
        <button data-v="auto">Moves slowly</button><button data-v="morning">Morning</button><button data-v="noon">Noon</button><button data-v="afternoon">Afternoon</button><button data-v="dusk">Dusk</button></div></div>
      <div class="row" data-weather><div class="lbl">Weather</div><div class="seg" data-k="weather">
        <button data-v="sunny">Sunny</button><button data-v="random">Changes through the day</button><button data-v="cloudy">Cloudy</button><button data-v="rain">Rain</button></div></div>
      <div class="row" data-season><div class="lbl">Season</div><div class="seg" data-k="season">
        <button data-v="calendar">Follow the calendar</button><button data-v="spring">Spring</button><button data-v="summer">Summer</button><button data-v="autumn">Autumn</button><button data-v="winter">Winter</button></div>
        <p class="log" data-season-note></p></div>
      <div class="row"><div class="lbl">Sound</div><div class="seg" data-k="volume">
        <button data-v="0">Off</button><button data-v="0.3">Quiet</button><button data-v="0.55">Normal</button></div></div>
      <div class="row"><div class="lbl">Play log</div>
        <p class="log" data-log></p>
        <div class="seg2"><button data-l="save">Save play log</button><button data-l="clear">Clear it</button></div></div>
      <div class="row">
        <p class="log" data-site></p>
        <button class="wide" data-a="retrySave" hidden>Retry saving this site</button>
        <button class="wide" data-a="exportSite" hidden>Export a site backup</button>
        <button class="wide" data-a="newGame">New Game on this map</button>
        <button class="wide" data-a="newSession">Start a new play session (sunrise)</button>
        <button class="wide" data-a="smooth">Smooth all the sand flat again</button>
        <button class="wide done" data-a="close">Back to the sandbox</button>
      </div>
      <p class="note">No ads, no accounts, nothing sent anywhere. All sounds are made in code. Uses three.js (MIT licence).
      Tip: iPad Guided Access (Settings, Accessibility) keeps little hands inside the game.<span data-build-info style="display:block;margin-top:6px;font-weight:600"></span></p>
    </div>`;
    document.body.appendChild(el);
    el.addEventListener('pointerdown', (e) => { if (e.target === el) this.close(); });
    el.querySelectorAll('.seg').forEach((seg) => seg.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      const k = seg.dataset.k; let v = b.dataset.v;
      if (k === 'contours' || k === 'reduced') v = v === 'true';
      else if (k !== 'quality' && k !== 'view' && k !== 'brush' && k !== 'sunlight' && k !== 'weather' && k !== 'season') v = Number(v);
      if (k === 'weather' && !this.setWeather(v)) return;
      this.store.data[k] = v; this.store.save();
      this.actions.setting(k, v);
      this.refresh();
    }));
    this.applyWeather();
    el.querySelectorAll('[data-l]').forEach((b) => b.addEventListener('click', () => this.logButton(b)));
    el.querySelectorAll('[data-a]').forEach((b) => b.addEventListener('click', () => {
      const a = b.dataset.a;
      if (a === 'close') return this.close();
      if(a==='newGame' && !b.dataset.sure){b.dataset.sure='1';b.textContent='Confirm · erase this site and start over';return;}
      if (a === 'smooth' && !b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Tap again to smooth the sand'; return; }
      this.actions[a]();
      this.close();
    }));
    this.buildInfoLine();
  }

  buildInfoLine() {
    const bi = this.el.querySelector('[data-build-info]');
    if (bi) bi.textContent = this.actions && this.actions.buildInfo ? this.actions.buildInfo() : '';
  }

  refreshStorage() {
    const storage=this.actions.storage?.();
    const retry=this.el.querySelector('[data-a="retrySave"]'),backup=this.el.querySelector('[data-a="exportSite"]');
    retry.hidden=!storage?.quota;
    backup.hidden=!storage?.available;
    retry.disabled=backup.disabled=!!storage?.pending;
    this.el.querySelector('[data-site]').textContent=this.actions.saveStatus?.()||'';
  }

  refresh() {
    this.el.querySelectorAll('.seg').forEach((seg) => {
      const v = String(this.store.data[seg.dataset.k]);
      seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === v));
    });
    const s = this.el.querySelector('[data-a="smooth"]');
    const game=this.el.querySelector('[data-a="newGame"]');
    this.refreshStorage();
    delete game.dataset.sure;game.textContent='New Game on this map';
    delete s.dataset.sure; s.textContent = 'Smooth all the sand flat again';
    this.logLine(); this.logReset(); this.weatherRow(); this.seasonNote(); this.buildInfoLine();
  }

  // Row 54: the weather mode (weather.js, Lane N: weather.setMode(mode), weather.mode, WEATHER_MODES). The row shows only
  // once the game's weather has setMode, and only the modes it offers. The pick is kept here (store.data.weather,
  // default sunny) and given to the weather once at startup (applyWeather); weather.js eases every change in.
  weatherOf() { const w = window.excavate && window.excavate.weather; return w && typeof w.setMode === 'function' ? w : null; }
  setWeather(v) { const w = this.weatherOf(); return !!(w && w.setMode(v)); }
  // startup: the game's weather (window.excavate.weather) exists once main.js has run, so try again for a few seconds
  applyWeather(tries = 0) {
    if (this.weatherOf()) { if (!this.setWeather(this.store.data.weather || 'sunny')) this.setWeather('sunny'); return; }
    if (tries < 40 && globalThis.setTimeout) setTimeout(() => this.applyWeather(tries + 1), 250);
  }
  weatherRow() {
    const w = this.weatherOf(), row = this.el.querySelector('[data-weather]');
    row.style.display = w ? '' : 'none';
    if (!w) return;
    const modes = weatherMod.WEATHER_MODES || (w.constructor && w.constructor.MODES) || ['sunny', 'random'];
    row.querySelectorAll('button').forEach((b) => { b.style.display = modes.includes(b.dataset.v) ? '' : 'none'; });
  }

  // Row 55: the season (season.js, Lane W) is set once when the game opens, so nothing changes under the twins mid-play:
  // a new pick shows the next time the game is opened
  seasonNote() {
    const n = this.el.querySelector('[data-season-note]');
    if (!n) return;
    const pick = SEASONS.includes(this.store.data.season) ? this.store.data.season : 'calendar';
    n.textContent = pick === season.pick ? 'Now: ' + season.now + '.' : 'Now: ' + season.now + '. Your pick shows the next time the game is opened.';
  }

  // Row 64: the play log kept on this device (src/playlog.js). Save shares it as one .json file
  // (iPad share sheet: Save to Files, AirDrop, Mail) or downloads it; nothing is sent anywhere by itself.
  logButton(b) {
    if (b.dataset.l === 'clear') {
      if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Tap again to clear'; return; }
      playlog.clear(); this.logLine(); this.logReset(); return;
    }
    if (this.saving) return;
    this.saving = true; b.textContent = 'Saving...';
    Promise.resolve().then(() => playlog.save()).catch(() => false).then((ok) => {
      this.saving = false; b.textContent = ok ? 'Saved' : 'Could not save';
      clearTimeout(this.logT); this.logT = setTimeout(() => this.logReset(), 2500);
    });
  }
  logReset() {
    const s = this.el.querySelector('[data-l="save"]'), c = this.el.querySelector('[data-l="clear"]');
    if (!this.saving) s.textContent = 'Save play log';
    delete c.dataset.sure; c.textContent = 'Clear it';
  }
  logLine() {
    const el = this.el.querySelector('[data-log]');
    let t = 'Kept on this device only.';
    try {
      const s = playlog.summary(), m = Math.max(0, Math.round(s.minutes || 0)), f = s.frames || {};
      const smooth = !f.avg ? '' : f.avg < 20 ? ' Running smoothly.' : f.avg < 34 ? ' Running a little slow.' : ' Running slowly.';
      const probs = (s.errors || 0) + (s.warnings || 0);
      t = `This session: ${m} min.${smooth} ${probs ? probs + (probs === 1 ? ' problem noted.' : ' problems noted.') : 'No problems noted.'} Kept on this device only.`;
    } catch (e) { /* no log: keep the plain line */ }
    el.textContent = t;
  }

  get isOpen() { return this.el.classList.contains('open'); }
  open() { this.refresh(); this.el.classList.add('open'); this.actions.opened && this.actions.opened(); }
  close() { this.el.classList.remove('open'); this.actions.closed && this.actions.closed(); }
}
