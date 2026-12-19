// Reuse the game's controls and handlers. Desktop keeps both rows, touch
// screens share a single strip between tools, fleet and the selected machine.
import {TRAY} from './tbicons.js';

export function mobileControls(toolbar, jobs, input, canvas) {
  const byId = id => document.getElementById(id);
  const make = (tag,id,parent) => {
    const el = document.createElement(tag);
    el.id = id;
    parent.appendChild(el);
    return el;
  };
  const compact = matchMedia('(pointer: coarse), (max-height: 540px), (max-width: 760px)');
  const dock = make('div','playDock',document.body);
  dock.append(toolbar.handle);
  const tabs = make('nav','dockTabs',dock);
  tabs.setAttribute('aria-label','Controls');
  const tools = make('button','showTools',tabs), fleet = make('button','showFleet',tabs);
  tools.innerHTML = '<svg aria-hidden="true" viewBox="0 0 38 32" stroke="#2a2118" stroke-linejoin="round" stroke-width="2.2"><path fill="#dbe8ea" d="M24 12a8 8 0 0 1 9-9l-5 5 4 4 5-5a8 8 0 0 1-10 9L10 30l-5-5Z"/><path fill="#fd8d44" d="m9 12 5-4 19 18-5 5z"/><path fill="#e5eef1" d="M2 12 12 2q9-2 11 5l-6-1-5 6 1 3-5 4z"/></svg>Tools';
  fleet.innerHTML = TRAY.cabover + 'Fleet';
  dock.append(toolbar.el,jobs.el);
  const shortcuts = make('div','shortcuts',document.body);
  const menu = make('button','showMenu',shortcuts);
  menu.setAttribute('aria-label','Game menu');
  menu.setAttribute('aria-controls','siteMenu');
  menu.innerHTML = '<svg viewBox="0 0 28 28" aria-hidden="true"><path d="M4 7h20M4 14h20M4 21h20"/></svg>';
  const pan = make('button','panMap',shortcuts);
  pan.setAttribute('aria-label','Pan map with one finger');
  pan.innerHTML = '<svg viewBox="0 0 28 28" aria-hidden="true"><path d="M14 2v24M2 14h24M10 6l4-4 4 4M10 22l4 4 4-4M6 10l-4 4 4 4M22 10l4 4-4 4"/></svg>';
  shortcuts.append(byId('cameraBtn'),byId('bins'));
  const panel = make('div','siteMenu',document.body);
  for (const id of ['yardBtn','homeBtn','convoyBtn','fsBtn','springs','build-badge']) {
    const control = byId(id);
    if (control) panel.append(control);
  }
  const narrow = matchMedia('(max-width: 390px)');
  const positionCamera = () => {
    if (narrow.matches) panel.prepend(byId('cameraBtn'));
    else shortcuts.insertBefore(byId('cameraBtn'),byId('bins'));
  };
  narrow.addEventListener('change',positionCamera);
  positionCamera();
  const trailer = byId('hauler');
  const details = make('button','showDeck',trailer);
  details.textContent = 'Trailer';
  function menus(which) {
    panel.classList.toggle('open',which==='menu');
    menu.setAttribute('aria-expanded',String(which==='menu'));
    trailer.classList.toggle('open',which==='trailer');
    details.setAttribute('aria-expanded',String(which==='trailer'));
    details.textContent = which==='trailer' ? 'Close' : 'Trailer';
    trailer.scrollTop = 0;
  }
  function setPan(on) {
    input.panMap = on;
    pan.setAttribute('aria-pressed',String(on));
  }
  function view(name) {
    dock.dataset.view = name;
    tools.setAttribute('aria-pressed',String(name==='tools'));
    fleet.setAttribute('aria-pressed',String(name==='fleet'));
    if (name==='fleet') toolbar.machineButtons.get(toolbar.selected)?.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  const normal = () => toolbar.machineButtons.has(toolbar.selected) ? 'jobs' : 'tools';
  function selected() {
    setPan(false);
    menus();
    view(normal());
    if (compact.matches && normal()==='jobs' && toolbar.tucked) toolbar.setTucked(false);
  }
  toolbar.mobile = {dock,view,selected,compact};
  function layout() {
    document.body.classList.toggle('compact',compact.matches);
    selected();
    jobs.rects.t = -1;
  }
  compact.addEventListener('change',layout);
  layout();
  tools.onclick = () => view(dock.dataset.view==='tools' ? normal() : 'tools');
  fleet.onclick = () => view(dock.dataset.view==='fleet' ? normal() : 'fleet');
  menu.onclick = () => menus(panel.classList.contains('open') ? null : 'menu');
  details.onclick = () => menus(trailer.classList.contains('open') ? null : 'trailer');
  pan.onclick = () => setPan(!input.panMap);
  panel.addEventListener('change',()=>menus());
  panel.addEventListener('click',e=>{
    if (e.target.closest('#convoyBtn')) menus();
  });
  trailer.addEventListener('click',e=>{
    if (e.target.closest('.back,.focus')) {
      setPan(false);
      menus();
    }
  });
  document.addEventListener('keydown',e=>{
    if (e.key==='Escape') { menus(); setPan(false); view(normal()); }
  });
  // A tap dismissing a popover must never also issue a drive/dig order.
  document.addEventListener('pointerdown',e=>{
    if (!compact.matches) return;
    const t = e.target;
    if (jobs.el.contains(t)) setPan(false);
    if ((panel.classList.contains('open') && !panel.contains(t) && !menu.contains(t)) ||
        (trailer.classList.contains('open') && !trailer.contains(t))) {
      menus();
      if (t===canvas) { e.preventDefault(); e.stopPropagation(); }
    }
    if (t===canvas && dock.dataset.view!==normal()) view(normal());
  },true);
}
