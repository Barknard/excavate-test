import {TRAY} from './tbicons.js';

export function transportPanel(fleet,wake,focus){
  const el=document.createElement('aside');
  el.id='hauler';el.hidden=true;
  el.innerHTML=`<style>
  #hauler{position:fixed;top:calc(73px + env(safe-area-inset-top));right:12px;z-index:7;
    font:700 14px/1.32 system-ui;color:#322418;padding:10px;width:min(290px,84vw);
    background:#fff5da;border:3px solid #312318;border-radius:15px;box-shadow:0 4px #31231855;touch-action:pan-y}
  #hauler header,#hauler nav,#hauler .places{display:flex;gap:5px;align-items:center}
  #hauler header{justify-content:space-between;font-size:15px;padding-right:0}
  #hauler button{font:inherit;flex:1;background:#ffca48;color:inherit;cursor:pointer;border:2px solid #352519;border-radius:9px;padding:6px 4px;min-height:39px}
  #hauler button:disabled{opacity:.47;cursor:default}
  #hauler header button{flex:none;min-height:30px;font-size:12px;padding:3px 8px;background:#fff}
  #hauler .places>div{flex:1;text-align:center;font-size:12px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;background:#e6d8b9;border-radius:7px;padding:4px}
  #hauler svg{display:block;height:34px;margin:auto}
  #hauler p{margin:5px 0 8px;font-size:13px}
  #hauler .choices{display:grid;grid-template-columns:1fr 1fr;gap:5px;max-height:min(30vh,260px);overflow:auto;overscroll-behavior:contain}
  #hauler .choices:empty{display:none}
  #hauler .choices button{font-size:13px;background:white}
  #hauler .places{margin:7px 0}
  @media(max-height:630px){#hauler{top:8px;max-height:57vh;overflow:auto}#hauler .choices{max-height:21vh}}
  body:has(#hauler:not([hidden])) :is(.order-log,.order-bubble){right:auto;left:12px;transform-origin:0 0}
  #hauler .back{width:100%;margin-top:6px;background:#fff}
  #hauler .back[aria-pressed=true]{background:#263e46;color:#fff}
  #hauler.dump .places,#hauler.dump nav,#hauler.dump header{display:none}
  #hauler.dump{width:min(204px,70vw);padding:6px 9px}
  #hauler.dump .back{margin:0}
  #hauler.dump p:empty{display:none}
  </style><header><strong></strong><button class="focus">Locate</button></header>
  <div class="places"></div><nav><button class="ramp"></button><button class="load">Load +</button><button class="unload">Unload</button></nav>
  <button class="back" aria-pressed="false">Back in</button>
  <p aria-live="polite"></p><div class="choices"></div>`;
  document.body.appendChild(el);
  const $=s=>el.querySelector(s);
  let host,expanded=false,key='';
  const icon=m=>TRAY[m.tray]||TRAY[m.kind]||'';
  function change(fn){fn(host.transport);key='';wake();}
  $('.back').onclick=()=>change(()=>{
    expanded=false;host.backMessage='';
    host.backArmed=!host.backArmed;
  });
  $('.focus').onclick=()=>change(()=>focus(host));
  $('.ramp').onclick=()=>change(t=>{expanded=false;if(t.locked)t.stow();else t.extend();});
  $('.unload').onclick=()=>change(t=>{expanded=false;t.unload();});
  $('.load').onclick=()=>change(()=>expanded=!expanded);
  return (hide)=>{
    const next=hide?null:fleet.find(m=>m.selected&&m.trailer);
    if(next!==host){
      if(host){host.backArmed=false;host.backMessage='';}
      host=next;expanded=false;key='';el.hidden=!host;
      el.classList.toggle('dump',!!host?.spec.tipper);
    }
    if(!host)return;
    const t=host.transport,step=host.steps[0];
    const disabled=!!(host.parked||host.trailer.locked||host.hand?.busy||host.target||step||host.orders.length||fleet.travel?.driving(host));
    if(disabled)host.backArmed=false;
    const hint=host.backArmed?'Tap for tail · Drag toward the cab to set angle':
      step?.backIn?(step.yielding?'Waiting for clear path':step.search?'Checking clearance…':host.reversing?'Backing in':'Lining up'):host.backMessage;
    if(el.classList.contains('hint')!==!!hint)el.classList.toggle('hint',!!hint);
    const btn=$('.back');
    if(disabled!==btn.disabled)btn.disabled=disabled;
    const pressed=String(!!host.backArmed);
    if(btn.getAttribute('aria-pressed')!==pressed){
      btn.setAttribute('aria-pressed',pressed);
      btn.textContent=host.backArmed?'Cancel':'Back in';
    }
    if(!t){
      if($('p').textContent!==(hint||''))$('p').textContent=hint||'';
      return;
    }
    const q=t.task;
    if(t.requested>=3)expanded=false;
    const people=[...t.riders,...(q?[q.m]:[]),...t.queue];
    const state=hint || t.message || (t.ramp<1&&t.open?'Lowering ramp…':!t.open&&t.ramp?'Raising ramp…':
      q?({approach:'Approaching',climb:'Loading',reverse:'Unloading'}[q.phase]+' · '+q.m.label):
      t.open?'Ramp down · Choose equipment or stow':!t.stopped?'Driving · Stop to operate ramp':
      expanded?'Choose up to three idle machines':people.length?'Secured · Tap the ground to drive':'Choose Load + to call equipment');
    const sig=[host.kind,expanded,state,t.stopped,t.locked,...people.map(m=>fleet.indexOf(m))].join('/');
    if(sig===key)return;
    key=sig;
    $('strong').textContent=host.label+'  '+t.riders.length+'/3';
    $('.places').replaceChildren();
    for(let i=0;i<3;i++){
      const m=people[i],slot=document.createElement('div');
      if(m){slot.innerHTML=icon(m);slot.append(m.label);slot.title=m.label;}
      else slot.textContent='Bay '+(i+1);
      $('.places').append(slot);
    }
    $('.ramp').textContent=t.locked?'Stow':'Ramp';
    $('.ramp').disabled=host.backArmed||!t.stopped||(!t.open&&t.ramp>0);
    $('.load').textContent=expanded?'Done':'Load +';
    $('.load').disabled=host.backArmed||!t.stopped||t.unloading||t.requested>=3;
    $('.unload').disabled=host.backArmed||!t.stopped||!t.riders.length||!!q||!!t.queue.length;
    $('p').textContent=state;
    const choices=$('.choices');choices.replaceChildren();
    if(expanded){
      for(const m of fleet.filter(m=>t.fits(m)).sort((a,b)=>a.label.localeCompare(b.label))){
        const b=document.createElement('button');
        b.innerHTML=icon(m);b.append(m.label);b.dataset.kind=m.kind;
        b.onclick=()=>change(t=>t.request(m));choices.append(b);
      }
      if(!choices.childElementCount)choices.textContent='No idle machines fit right now';
    }
  };
}
