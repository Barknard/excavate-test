import {narration,instruction,invitationChoice} from './lessonvoice.js';
// Bill's practice session. Every advance comes from an accepted game action.
// Letter onsets in seconds were marked against the included Bill voice takes.
export const lesson = [
  ['bucket','Tap the bucket.',[2.83,3.22,3.55,3.9,4.26,4.61]],
  ['sand','Tap the ground to make a hill of sand.',[1.03,1.43,1.81,2.19]],
  ['shovel','Tap the shovel.',[2.78,3.23,3.63,4.05,4.44,4.85]],
  ['dig','Drag across the hill to dig a little ditch.',[.86,1.26,1.7]],
  ['water','Tap the watering can.',[1.58,2.12,2.48,2.82,3.14]],
  ['pour','Hold over your ditch. Lift to stop.',[.88,1.3,1.67,2.02]],
  ['truck','Tap the little pickup truck.',[1.68,2.07,2.46,2.8,3.15]],
  ['move','Tap a clear spot to move your truck.',[.91,1.34,1.78,2.18]],
];
const icon=(path)=>'<svg aria-hidden="true" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">'+path+'</svg>';
const yes=icon('<path d="m5 16 7 8L27 8"/>');
const no=icon('<path d="M8 8l16 16M24 8 8 24"/>');
const hear=icon('<path d="M4 12h5l7-6v20l-7-6H4Z" fill="currentColor" stroke-width="2"/><path d="M21 11q4 5 0 10m4-14q8 9 0 18" stroke-width="2.8"/>');
const glove=`<svg viewBox="0 0 88 112" aria-hidden="true">
 <g stroke="#30251d" stroke-linecap="round" stroke-linejoin="round" stroke-width="4">
 <path fill="#fff5db" d="M23 78Q11 70 5 56Q1 48 7 45Q11 42 16 47L24 54L19 13Q18 4 26 3Q34 2 35 12L38 38Q45 30 53 39Q61 35 67 44Q78 43 79 54L79 65Q78 79 68 86L70 93L28 97Z"/>
 <path fill="#dfc99e" stroke="none" d="M8 53Q25 75 46 75Q70 75 77 62Q77 76 65 84L28 89L25 76Q13 66 8 53"/>
 <path fill="none" stroke-width="3" d="M38 38l1 11m14-10 1 11m13-6v11M24 54l6 6"/>
 <rect fill="#ffba2d" x="21" y="83" width="55" height="21" rx="6" transform="rotate(-5 48 94)"/>
 <path d="M31 91l5 8m5-9 5 8m5-9 5 8" stroke="#654622" stroke-width="4"/>
 </g></svg>`;
const bill=`<svg class="bill-face" viewBox="0 0 130 114" aria-hidden="true">
 <g stroke="#31271f" stroke-width="4" stroke-linejoin="round" stroke-linecap="round">
 <path fill="#389e9c" d="M14 111Q18 82 65 82Q112 82 116 111"/>
 <path stroke="#ffd04f" stroke-width="10" d="M33 95l4 13m58-13-4 13"/>
 <path fill="#f1ac73" d="M29 48C10 45 15 74 30 72Q34 97 65 97T100 72C116 74 120 45 101 48L97 22H31Z"/>
 <path fill="#785344" d="M27 41l4 22 8-21m64-1-4 22-8-21"/>
 <path fill="#ffbc28" d="M23 42Q25 9 65 9T107 42Z"/>
 <path fill="#ffdb62" d="M54 36l1-26Q55 5 65 5T75 10L76 36"/>
 <path fill="#ffce44" d="M18 39Q65 31 112 39Q122 41 114 48Q65 43 16 48Q8 41 18 39Z"/>
 <path stroke-width="6" d="M48 57v5m34-5v5"/>
 <path fill="#6c3d2d" d="M48 77q17 22 34 0Z"/>
 <path fill="#785344" stroke-width="2" d="M65 68Q57 63 42 76Q56 80 65 74Q74 80 88 76Q73 63 65 68"/>
 </g></svg>`;

const css=`
#bill-ask,.bill-card{box-sizing:border-box;font:800 18px/1.25 system-ui,sans-serif;color:#30251d;text-align:center;background:#fff7de;border:4px solid #30251d;box-shadow:0 6px #30251d,0 14px 36px #20140950;border-radius:26px;user-select:none}
#bill-ask{margin:auto;padding:12px 24px 23px;width:min(440px,94vw);max-height:94dvh}
#bill-ask::backdrop{background:#1823268a}
#bill-ask .bill-face{display:block;margin:auto;width:min(132px,19vh)}
#bill-ask h2{font:950 clamp(23px,4vw,32px)/1.15 system-ui;margin:4px 0 8px;letter-spacing:-.8px}
#bill-ask p{font-size:clamp(15px,2.4vw,19px);font-weight:700;margin:0 0 20px}
#bill-ask .choices{display:flex;justify-content:center;gap:14px}
#bill-ask button,.bill-card button{cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:5px;min-width:45px;min-height:45px;border:3px solid #30251d;border-radius:16px;background:#ffca40;color:#30251d;box-shadow:0 3px #30251d;font:900 16px system-ui;touch-action:manipulation;padding:5px}
#bill-ask button:active,.bill-card button:active{transform:translateY(2px);box-shadow:0 1px #30251d}
#bill-ask .choices button{flex:1;flex-direction:column;min-height:75px}
#bill-ask .yes{background:#75d791}
#bill-ask .no{background:#ffa989}
#bill-ask .again{position:absolute;right:14px;top:14px}
#bill-ask button svg,.bill-card button svg{width:27px;height:27px}
#bill-ask .choices svg{width:36px;height:36px}
.bill-card{position:fixed;z-index:91;top:max(8px,env(safe-area-inset-top));left:50%;transform:translateX(-50%);width:min(510px,96vw);padding:9px 10px 12px;display:grid;grid-template-columns:46px 1fr 46px;align-items:center;gap:4px 7px;pointer-events:auto}
.bill-card aside{grid-column:1/-1;font:800 clamp(14px,2.4vw,18px)/1.2 system-ui}
.bill-card small{display:block;color:#28635c;font-size:13px;font-weight:900;margin-bottom:5px}
.bill-card .letters{display:flex;gap:4px;justify-content:center}
.bill-card b{display:grid;place-items:center;width:clamp(23px,6vw,37px);height:clamp(28px,6.7vw,39px);font:950 clamp(19px,4vw,28px)/1 system-ui;background:#ffde87;border-radius:8px;box-shadow:0 2px #ae7025;transition:transform .13s}
.bill-card b.now{background:#7ee0cf;box-shadow:0 2px #31796f;transform:translateY(-4px)}
.bill-card .quit{background:#ffe0c7}
.bill-card.good b{background:#9ce5b1;box-shadow:0 2px #43804d}
.bill-card.good aside{color:#197045}
#bill-point{pointer-events:none;position:fixed;z-index:90;left:0;top:0;--dx:0px;will-change:transform}
#bill-point .tip{animation:bill-action 2s ease-in-out infinite}
#bill-point svg{position:absolute;top:-4px;left:-20px;width:74px;filter:drop-shadow(0 4px 1px #29170e42);transform-origin:20px 4px;animation:bill-press 2s infinite}
#bill-point.up svg{transform-origin:20px 4px;rotate:145deg}
#bill-point .tip:before{content:"";position:absolute;inset:-24px;border-radius:50%;border:4px solid #ffde51;box-shadow:0 0 0 3px #30251d,0 0 0 7px #fff7d977;animation:bill-ring 2s infinite}
#bill-point.drag:before{content:"";position:absolute;left:0;top:-2px;width:var(--dx);border-top:5px dashed #fff0aa;filter:drop-shadow(0 1px 2px black)}
#bill-point.hold .tip{animation-duration:3s}
@keyframes bill-ring{0%,100%{opacity:.55}28%,64%{opacity:1;transform:scale(.85)}}
@keyframes bill-press{0%,95%,100%{transform:translate(6px,8px) rotate(-8deg)}25%,70%{transform:scale(.88)}}
@keyframes bill-action{0%,22%{transform:translateX(0)}70%,83%{transform:translateX(var(--dx))}95%,100%{transform:translateX(0)}}
@media(max-height:510px){#bill-ask .bill-face{width:65px}#bill-ask p{margin-bottom:9px}.bill-card{padding:5px 8px;gap:2px;border-radius:16px}.bill-card b{height:23px;font-size:19px}.bill-card small{margin:0 0 3px;font-size:11px}.bill-card aside{font-size:14px}}
@media(prefers-reduced-motion:reduce){#bill-point *,#bill-point .tip:before,#bill-point svg{animation:none!important}.bill-card b{transition:none}}
#bill-ask .spelling,.bill-card .spelling{min-width:52px;min-height:44px;border:2px solid #3a3024;font:800 14px/1.1 system-ui;box-shadow:0 2px #30251d;background:#eee2ca}
#bill-ask .spelling{padding:4px 14px;margin-bottom:16px;border-radius:22px}
#bill-ask .spelling[aria-checked=true],.bill-card .spelling[aria-checked=true]{background:#a5e7de}
#bill-ask p{margin-bottom:9px}
#bill-ask .choices{gap:20px}
#bill-ask .choices button{position:relative;transition:box-shadow .14s}
#bill-ask .choices button span{display:grid;place-items:center;gap:3px;transition:transform .16s ease-out;pointer-events:none}
#bill-ask .choices button.cue{box-shadow:0 0 0 5px #ffcd36,0 0 0 8px #593f20,0 7px 0 5px #30251d}
#bill-ask .choices button.cue span{transform:scale(1.13)}
#bill-ask .choices button.cue svg{stroke-width:5px}
.bill-card{grid-template-columns:45px minmax(0,1fr) 59px 45px}
.bill-card .spelling{font-size:12px;padding:3px;white-space:pre-line;line-height:1.3}
.bill-card.plain .letters,.bill-card[data-step=done] .spelling{display:none}
.bill-card[data-step=done]{grid-template-columns:45px minmax(0,1fr) 45px}
.bill-card.plain small{margin:0;font-size:15px}
.bill-card .letters b{flex-shrink:1;min-width:0}
@media(max-width:390px){
 .bill-card{gap:3px;padding-inline:5px}
 .bill-card .letters{gap:2px}
 .bill-card .letters b{font-size:16px}
 #bill-ask{padding-inline:13px}
}
@media(max-height:420px){
 #bill-ask{padding:10px 18px 17px;width:min(500px,94vw)}
 #bill-ask .bill-face{display:none}
 #bill-ask h2{margin:4px 0;font-size:23px}
 #bill-ask .again{right:9px;top:8px;flex-direction:column;gap:0;font-size:11px!important}
 #bill-ask p{margin:5px 36px 7px;font-size:14px}
 #bill-ask .spelling{margin-bottom:13px}
 #bill-ask .choices button{min-height:62px;padding:2px}
 #bill-ask .choices svg{width:29px;height:29px}
}
@media(prefers-reduced-motion:reduce){
 #bill-ask .choices button,#bill-ask .choices button span{transition:none}
 #bill-ask .choices button.cue span{transform:none}
}
`;


const spelling='<button type="button" class="spelling" role="switch" aria-label="Spelling"></button>';
const button=(cls,label,svg)=>'<button type="button" class="'+cls+'" aria-label="'+label+'">'+svg+'</button>';

export function invite({audio,toolbar,input,canvas,camera,cam,fleet,jobRing,layoutCamera,setGround,select}){
  const truck=fleet.find(m=>m.kind==='pickup');
  const style=document.createElement('style');style.textContent=css;document.head.append(style);
  const panel=document.createElement('dialog'),card=document.createElement('section'),hand=document.createElement('div');
  panel.id='bill-ask';
  panel.setAttribute('aria-labelledby','bill-heading');
  panel.innerHTML=bill+button('again','Hear Bill',hear)+
    '<h2 id="bill-heading">Learn with Bill?</h2><p>Hi, I’m Bill! Want to learn how to play?</p>'+spelling+'<div class="choices">'+
    button('yes','Yes, start the tutorial','<span>'+yes+'Teach me</span>')+button('no','No, play on my own','<span>'+no+'Just play</span>')+'</div>';
  card.className='bill-card';
  card.setAttribute('role','region');card.setAttribute('aria-label','Bill’s tutorial');
  card.innerHTML=button('again','Hear it again',hear)+'<div><small></small><div class="letters"></div></div>'+
    spelling+button('quit','End tutorial',no)+'<aside aria-live="polite"></aside>';
  hand.id='bill-point';hand.setAttribute('aria-hidden','true');hand.innerHTML='<div class="tip">'+glove+'</div>';
  const letters=card.querySelector('.letters'),caption=card.querySelector('aside'),counter=card.querySelector('small');
  const life=new AbortController(),listen=(o,key,f)=>o.addEventListener(key,f,{signal:life.signal,capture:true});
  let index=-1,key='hello',token=0,request=0,line=null,started=0,target=null,point=null;
  let saved,hit=false,said=false,finished=false,truckStart=null,stepTime=0,prevLetter=-1;
  const audioFiles=new Map();
  const pref='excavate.bill.spelling';
  let spell=true, cueFrame=0, cue='', letterTimes=null, voiceStart=null;
  try{ spell=localStorage.getItem(pref)!=='off'; }catch{}
  const mouse=()=>window.excavatePointer ? window.excavatePointer==='mouse' : !matchMedia('(pointer: coarse)').matches;
  const yesButton=panel.querySelector('.yes'),noButton=panel.querySelector('.no');
  function showCue(choice){
    if(choice===cue)return;
    cue=choice;
    yesButton.classList.toggle('cue',cue==='yes');
    noButton.classList.toggle('cue',cue==='no');
  }
  function cueChoices(){
    if(!line || key!=='hello' || finished)return;
    showCue(invitationChoice(audio.ctx.currentTime-voiceStart));
    cueFrame=requestAnimationFrame(cueChoices);
  }
  function displayPreference(){
    card.classList.toggle('plain',!spell && key!=='done');
    for(const el of [panel,card]){
      const b=el.querySelector('.spelling');
      b.setAttribute('aria-checked',String(spell));
      b.textContent=(el===panel?'Spelling  ':'Spelling\n')+(spell?'On':'Off');
    }
  }
  for(const el of [panel,card]){
    el.querySelector('.spelling').onclick=()=>{
      spell=!spell;
      try{ localStorage.setItem(pref,spell?'on':'off'); }catch{}
      displayPreference();
      if(index>=0 && !hit) replay();
    };
  }
  displayPreference();

  function stop(){
    token++;cancelAnimationFrame(cueFrame);showCue('');voiceStart=null;
    if(line){
      line.onended=null;line.stop();line.disconnect();line=null;
      audio.setVolume(audio.volume);
    }
  }
  function speak(){
    stop();
    const id=token,click=mouse(),take=narration(key,click,spell);
    if(lesson[index] && !hit)caption.textContent=instruction(lesson[index][1],click);
    for(const b of letters.children)b.classList.remove('now');
    said=false;started=performance.now();prevLetter=-1;
    letterTimes=spell ? take.letters||lesson[index]?.[2] : null;
    const ctx=audio.ctx;
    if(!audio.ready||!ctx||audio.muted||audio.volume<=.01||ctx.state!=='running'){
      said=true;return;
    }
    if(!audioFiles.has(take.file))audioFiles.set(take.file,fetch(take.file)
      .then(r=>{if(!r.ok)throw Error('voice');return r.arrayBuffer();})
      .then(b=>ctx.decodeAudioData(b)));
    audioFiles.get(take.file).then(buffer=>{
      if(token!==id || finished)return;
      const src=ctx.createBufferSource(),gain=ctx.createGain();
      line=src;src.buffer=buffer;gain.gain.value=.95*audio.volume;
      audio.fadeAll(audio.volume*.19,.09);
      src.connect(gain).connect(audio.limiter);
      src.onended=()=>{
        if(token!==id)return;
        line=null;src.disconnect();gain.disconnect();audio.setVolume(audio.volume);said=true;
        showCue('');
      };
      started=performance.now();voiceStart=ctx.currentTime;
      src.start(voiceStart,take.offset,take.duration ?? buffer.duration-take.offset);
      if(key==='hello')cueChoices();
    }).catch(()=>{if(token===id){audioFiles.delete(take.file);said=true;}});
  }
  function replay(){
    audio.unlock();
    const id=token;
    Promise.resolve(audio.ctx?.resume()).catch(()=>{}).then(()=>{if(!finished&&id===token)speak();});
  }
  function finish(){
    if(finished)return;
    finished=true;stop();life.abort();cancelAnimationFrame(request);
    panel.close();panel.remove();card.remove();hand.remove();style.remove();
    input.lesson=null;
    if(saved){
      setGround(saved.ground,false);input.setBrush(saved.brush);
      if(index<6 || saved.framed)restoreCamera();
      toolbar.show(input.sel,input.brushR);toolbar.setTucked(saved.tucked);
    }
    input.hooks.wake();
  }
  function restoreCamera(){
    cam.target.copy(saved.target);cam.follow=null;cam.vel.set(0,0,0);
    cam.span=saved.span;cam.view=saved.view;cam.perspective=saved.perspective;layoutCamera();
  }
  function step(){
    index++;hit=false;said=false;target=null;truckStart=null;
    stepTime=performance.now();
    key=lesson[index]?.[0]||'done';card.dataset.step=key;
    displayPreference();
    const done=key==='done';
    card.classList.toggle('good',done);
    counter.textContent=done?'Bill’s crew  ★':'Bill’s crew  •  '+(index+1)+' / '+lesson.length;
    caption.textContent=done?'You did it! What will you build next?':lesson[index][1];
    letters.setAttribute('aria-label',key);
    letters.innerHTML=[...key.toUpperCase()].map(c=>'<b aria-hidden="true">'+c+'</b>').join('');
    const quit=card.querySelector('.quit');
    if(done){
      quit.innerHTML=yes;quit.setAttribute('aria-label','Finish and play');
      hand.hidden=true;
    }else{
      if(key==='truck'){
        restoreCamera();
        // At depot zoom the fingertip hit areas overlap the entire lane.
        // Frame this practice exercise before asking for a tap on the pickup.
        if(compact()){
          saved.framed=true;
          cam.view='close';cam.perspective=false;cam.span=50;
          cam.target.copy(truck.root.position);
          cam.target.x+=Math.sin(truck.heading)*9;
          cam.target.z+=Math.cos(truck.heading)*9;
          layoutCamera();
        }
        toolbar.group('All');jobRing.jobOf.set(truck,'move');
      }
      if(key==='move')point=null;
      if(key==='bucket')setGround(0,false);
      target=key==='truck'?toolbar.machineButtons.get(truck):toolbar.buttons.get(key);
      if(target)toolbar.mobile?.view(key==='truck'?'fleet':'tools');
      if(target)target.scrollIntoView({block:'nearest',inline:'nearest'});
      hand.className=target?'up':key==='dig'?'drag':key==='pour'?'hold':'';
      hand.hidden=false;
    }
    speak();
  }
  function acted(action,w){
    if(hit || action!==key || key==='done')return;
    if(w && (key==='sand'||key==='dig'))point=w.clone();
    if(key==='move')truckStart=truck.root.position.clone();
    hit=true;hand.hidden=true;
    card.classList.add('good');caption.textContent=key==='move'?'Watch your truck go!':'Nice work!';
  }
  // A fingertip can select a vehicle up to 40 CSS pixels away. Search
  // along the departure lane using the same hit tests as the game.
  const compact=()=>toolbar.mobile?.compact.matches;
  const dockTop=()=> (compact()?toolbar.mobile.dock:toolbar.el).getBoundingClientRect().top;
  function routeHint(){
    const sx=Math.sin(truck.heading),sz=Math.cos(truck.heading);
    const y0=card.getBoundingClientRect().bottom+26;
    const y1=dockTop()-(compact()?35:127);
    for(const d of [15,18,21,24,27,30])for(const side of [0,5,-5,10,-10]){
      const p=truck.root.position.clone();
      p.x+=sx*d+sz*side;p.z+=sz*d-sx*side;
      p.y=input.sand.heightAt(p.x,p.z);
      const [x,y]=input.screenOf(p);
      if(x<36||x>innerWidth-36||y<y0||y>y1)continue;
      if(input.machineAt(x,y) || document.elementFromPoint(x,y)!==canvas)continue;
      if(input.hose?.hitPoints().some(q=>{const [u,v]=input.screenOf(q);return Math.hypot(x-u,y-v)<47;}))continue;
      return p;
    }
    return null;
  }
  listen(window,'resize',()=>{ if(key==='move'&&!hit)point=null; });
  function mark(){
    let x=innerWidth*.5,y=innerHeight*.46;
    if(target){
      const r=target.getBoundingClientRect();
      x=r.left+r.width/2;y=r.top+r.height/2;
    }else{
      if(key==='move' && !point)point=routeHint();
      if(point){
        const p=point.clone();p.y=input.sand.heightAt(p.x,p.z);p.project(camera);
        x=(1+p.x)*innerWidth*.5;y=(1-p.y)*innerHeight*.5;
      }
      const top=card.getBoundingClientRect().bottom+28;
      const bottom=dockTop()-(key==='move'&&!compact()?132:35);
      y=Math.max(top,Math.min(Math.max(top,bottom),y));
      if(key==='dig')x-=Math.min(65,innerWidth*.12);
    }
    x=Math.min(innerWidth-30,Math.max(30,x));
    hand.style.setProperty('--dx',key==='dig'?Math.min(130,innerWidth*.24)+'px':'0px');
    hand.style.transform='translate('+Math.round(x)+'px,'+Math.round(y)+'px)';
  }
  function update(now){
    if(finished)return;
    if(lesson[index]){
      const timings=letterTimes||[];
      const t=voiceStart===null ? (said?(now-started)/1000:-1) : audio.ctx.currentTime-voiceStart;
      let active=-1;
      for(let i=0;i<timings.length;i++)if(t>=timings[i] && t<timings[i]+.46)active=i;
      if(active!==prevLetter){
        for(let j=0;j<letters.children.length;j++)letters.children[j].classList.toggle('now',active===j);
        prevLetter=active;
      }
      if(!hit)mark();
      if(hit && !input.ptrs.size && (said || now-stepTime>10000) && now-stepTime>520){
        if(!truckStart || truck.root.position.distanceTo(truckStart)>.22)step();
        else if(now-stepTime>8500){
          truckStart=null;hit=false;hand.hidden=false;
          card.classList.remove('good');caption.textContent='Try another clear spot.';
        }
      }
    }else if(said && now-stepTime>7600)finish();
    if(!finished)request=requestAnimationFrame(update);
  }
  function begin(){
    stop();panel.close();panel.remove();
    saved={ground:input.bucketMat,brush:input.brushR,tucked:toolbar.tucked,
      target:cam.target.clone(),span:cam.span,view:cam.view,perspective:cam.perspective};
    toolbar.setTucked(false);input.setBrush(.88);
    cam.view='close';cam.perspective=false;cam.span=17;cam.vel.set(0,0,0);cam.follow=null;
    cam.target.x=8;cam.target.z=6;layoutCamera();
    select(null);
    input.lesson=acted;
    document.body.append(card,hand);
    card.querySelector('.again').onclick=replay;
    card.querySelector('.quit').onclick=finish;
    // Only the indicated control or the live ground is needed in a lesson.
    // Leave release events alone so long presses and drags finish normally.
    const guard=e=>{
      if(card.contains(e.target)||key==='done')return;
      if(!hit && (target?target.contains(e.target):e.target===canvas)){
        if(e.type!=='pointerdown'||target||!input.machineAt(e.clientX,e.clientY))return;
      }
      e.preventDefault();e.stopImmediatePropagation();
    };
    listen(document,'pointerdown',guard);listen(document,'click',guard);
    document.addEventListener('wheel',e=>{if(e.target===canvas){e.preventDefault();e.stopImmediatePropagation();}},{passive:false,capture:true,signal:life.signal});
    audio.unlock();step();
    if(audio.ctx?.state!=='running')replay();
    request=requestAnimationFrame(update);
  }
  function show(){
    document.body.append(panel);panel.showModal();
    const speaker=panel.querySelector('.again');
    speaker.onclick=replay;
    if(!audio.ctx || audio.ctx.state!=='running'){
      const label=document.createElement('span');
      label.textContent='Hear Bill';speaker.append(label);
      speaker.style.fontSize='13px';
    }
    panel.querySelector('.yes').onclick=begin;
    panel.querySelector('.no').onclick=finish;
    panel.oncancel=e=>{e.preventDefault();finish();};
    listen(window,'keydown',e=>{
      if(e.key==='Escape'){e.preventDefault();finish();}
      e.stopImmediatePropagation();
    });
    if(audio.ctx?.state==='running')speak();
    else{
      audio.unlock();
      if(audio.ctx)audio.ctx.resume().then(()=>{if(!finished&&index<0&&!line)speak();}).catch(()=>{});
    }
  }
  const mode=document.createElement('small');
  mode.style.cssText='display:block;font-size:12px;color:#68523f;margin:1px 0 7px';
  mode.textContent=document.getElementById('build-badge').textContent;
  panel.querySelector('h2').before(mode);
  const pick=document.getElementById('pickSandbox');
  if(pick)listen(pick,'click',()=>audio.unlock());
  const ready=()=>{
    if(!document.getElementById('title')&&!document.getElementById('grow'))show();
    else requestAnimationFrame(ready);
  };
  ready();
}
