import * as THREE from 'three';
import { MAP_X0, MAP_Z0, MAP_X1, MAP_Z1 } from './chunks.js';

// Snapshot the opaque scene once, only when a water mesh is actually drawn.
// Each Preserve tile shares the same material. Keep the basic path on small
// GPUs and at high resolutions, and never read any pixels back to the CPU.
export function attachWaterOptics(material) {
  const u = material.uniforms;
  u.uWake = {value:Array.from({length:4},()=>new THREE.Vector4())};
  u.uCount = {value:0};
  u.uBed = {value:null};
  u.uCrowns = {value:null};
  u.uWoodland = {value:false};
  u.uCrownBounds = {value:new THREE.Vector4(MAP_X0,MAP_Z0,1/(MAP_X1-MAP_X0),1/(MAP_Z1-MAP_Z0))};
  u.uFrame = {value:new THREE.Vector2()};
  u.uRefraction = {value:false};
  let frame = -1;
  material.onBeforeRender = renderer => {
    if (frame === renderer.info.render.frame) return;
    frame = renderer.info.render.frame;
    const size = renderer.getDrawingBufferSize(u.uFrame.value);
    const enabled = u.uRefraction.value && size.x*size.y<=3900000 && !renderer.getRenderTarget();
    const old = u.uBed.value;
    if (old && (!enabled || old.image.width!==size.x || old.image.height!==size.y)) {
      old.dispose();
      u.uBed.value=null;
    }
    if (!enabled) { size.set(0,0); return; }
    if (!u.uBed.value) {
      const tex = new THREE.FramebufferTexture(size.x,size.y);
      tex.magFilter = tex.minFilter = THREE.LinearFilter;
      u.uBed.value = tex;
    }
    renderer.copyFramebufferToTexture(u.uBed.value);
  };
  material.addEventListener('dispose',()=>u.uBed.value?.dispose());
}

// Only the closest visible work needs a surface wake. The current and
// the sediment underneath still come from the ground solver.
export function waterWakes(u,cam,sand,fleet,animals,enabled) {
  const list=u.uWake.value;
  let n=0;
  u.uCount.value=0;
  if(!enabled || cam.span>38) return;
  const reach=(cam.span*.85+3)**2;
  for (const m of fleet) {
    if(!m.v || !m._spd || m._spd<.09) continue;
    const {x,z}=m.root.position;
    if((cam.target.x-x)**2+(cam.target.z-z)**2>reach || sand.sample(sand.w,x,z)<.035) continue;
    const v=Math.sign(m.v)*Math.min(1.25,m._spd);
    list[n++].set(x,z,Math.sin(m.heading)*v,Math.cos(m.heading)*v);
    if(n===list.length) break;
  }
  if(animals && n<list.length) for(const a of animals) {
    if(!a.swim || a.v<.06 || (cam.target.x-a.x)**2+(cam.target.z-a.z)**2>reach) continue;
    const v=Math.min(.3,a.v*.46);
    list[n++].set(a.x,a.z,a.dx*v,a.dz*v);
    if(n===list.length) break;
  }
  u.uCount.value=n;
}

// Input and output are linear light. The screen copy contains sRGB bytes.
export const optics = `
  vec3 V = isOrthographic ? vec3(viewMatrix[0].z,viewMatrix[1].z,viewMatrix[2].z)
                           : normalize(-vV*mat3(viewMatrix));
  vec3 L = normalize(uSunDir);
  float facing = clamp(dot(N,V),0.,1.);
  float waterline = smoothstep(.004,.027,d);
  float path = d / sqrt(.4375+.5625*facing*facing);
  float turb = clamp(vSed.a * (1.4 + .38*hWave),0.,1.);
  // Shallow beds show through, with shorter wavelengths reaching deeper.
  vec3 transmit = exp(-path*vec3(3.95,2.15,1.84)-turb*2.4);
  float absorb = 1.-dot(transmit,vec3(.35,.45,.20));
  vec3 body = mix(vec3(.006,.047,.058),vec3(.036,.152,.123),exp(-path*1.75));
  body = mix(body,vSed.rgb*.78,turb);
  vec3 c = body;
  float a = mix(.07,.98,absorb);
  float sun = smoothstep(.04,.46,L.y)*(1.-.82*uWeather.z);
  float shallow = smoothstep(.015,.14,d)*(1.-smoothstep(.3,1.2,d))*(1.-turb);
  float lightNet = 0.;
  if(shallow>.01) {
    // Two differently scaled wave fields focus light on the actual streambed.
    vec2 q = vP.xz*.36 + slope*.07 + uTime*vec2(.021,-.012);
    lightNet = texture2D(uWaterTex,q).a + texture2D(uWaterTex,q.yx*1.51+uTime*.035).a;
    lightNet *= shallow * sun * (.13+.45*smoothstep(.28,.69,low.b)) * (1.-.55*moving);
  }
  if (uFrame.x>0.) {
    vec2 bend = (mat3(viewMatrix)*vec3(N.x,0.,N.z)).xy;
    // Convert the displacement from pixels to texture space.
    vec2 uv = (gl_FragCoord.xy - bend*min(24.,uFrame.y*.055)*smoothstep(0.,.31,d))/uFrame;
    vec3 bed = sRGBTransferEOTF(texture2D(uBed,uv)).rgb;
    bed *= (vec3(.8,.91,.88)+vec3(.94,1.,.77)*lightNet);
    c = bed*transmit + body*(1.-transmit)*uTint;
    a = 1.;
  } else c = (body + vec3(.18,.22,.17)*lightNet)*uTint;

  vec3 R = reflect(-V,N);
  float fresnel = .021+.979*pow(1.-facing,5.);
  // Broad reflected sky bands break into streaks on the tilted facets.
  vec2 skyUV = R.xz/max(.23,R.y+.24)*.52+vP.xz*.011+uTime*.003;
  float cloud = smoothstep(.42,.69,texture2D(uWaterTex,skyUV).b);
  vec3 sky = mix(vec3(.71,.83,.87),vec3(.16,.39,.61),smoothstep(.06,.94,R.y));
  sky = mix(sky,vec3(.85,.9,.92),cloud*.61)*uSkyCol;
  float mirror = min(.96,fresnel+.013+.23*abs(1.-R.y));
  if (uWoodland) {
    vec2 origin=(vP.xz-uCrownBounds.xy)*uCrownBounds.zw;
    vec2 ray=R.xz/max(.18,R.y)*uCrownBounds.zw;
    float woods=max(texture2D(uCrowns,origin+ray*2.14).r,texture2D(uCrowns,origin+ray*3.45).g);
    sky=mix(sky,vec3(.018,.067,.027)*(.42+low.b),woods);
    mirror=mix(mirror,min(1.,mirror+.36),woods);
  }
  c = mix(c, sky*uTint, mirror);
  vec3 H = normalize(L+V);
  float spec = max(dot(N,H),0.);
  // A distant pixel covers many ripples. Bound their shared highlight,
  // particularly on shallow banks and nearly still sloping triangles.
  float footprint = length(fwidth(vP.xz));
  float resolve = 1.-smoothstep(.018,.14,footprint);
  float glint = (pow(spec,185.)*(.07+.53*resolve) + pow(spec,32.)*.065)*sun
                * smoothstep(.016,.16,d)*(.46+.54*low.b);
  c += vec3(1.,.94,.78)*glint*uTint;

  // Local Froude number and shear pick out riffles and turbulent edges.
  float fr = sp*2.222/sqrt(9.81*max(.036,d));
  float shear = length(fwidth(vF))/max(.02,length(fwidth(vP.xz)));
  float rapid = smoothstep(.62,1.87,fr)*smoothstep(.19,.81,sp);
  float eddy = smoothstep(.23,1.35,shear)*smoothstep(.035,.24,sp);
  float grade=length(face.xz);
  float aeration = max(rapid*(.18+.82*smoothstep(.06,.49,grade)),eddy*.42);
  float bubbles = mix(w0.a,w1.a,k1)+.37*w2.a;
  float crest = hWave+.18*bubbles+.1*max(0.,slope.x+slope.y);
  float white = aeration*smoothstep(.66-.085*aeration,.82-.072*aeration,crest);
  white *= (.22+.6*resolve)*(1.-.44*turb)*smoothstep(.02,.11,d);
  if(sp>.085){
    // Follow the simulated current over riffles. Overlapping phases
    // reset the scrolling coordinates without a visible texture jump.
    float swift=smoothstep(.085,.88,sp)*smoothstep(.01,.095,d);
    vec2 current=vF/max(.45,sp);
    // Break up the tiled crest pattern before advection. Rotate the
    // second octave so a long straight reach never aligns both grids.
    vec2 warp=vec2(low.b-.5,low.r-low.g);
    vec2 riverUV=vP.xz*vec2(.239,.267)+.31*warp+.049*vP.y;
    vec2 broad=mat2(.071,.046,-.046,.071)*vP.xz;
    vec4 pools=texture2D(uWaterTex,broad-.083*current+.13*warp);
    vec2 drift=current*(.39+.47*min(1.,sp));
    vec4 run0=texture2D(uWaterTex,riverUV-drift*t0);
    vec4 run1=texture2D(uWaterTex,riverUV+vec2(.39,.67)-drift*t1);
    vec4 run=mix(run1,run0,k0);
    float lace=smoothstep(.52,.76,.51*run.b+.17*w2.b+.32*pools.b+.09*run.a+.043*hWave);
    float streak=smoothstep(.57,.89,run.r*.69+run.g*.31+.15*run.a);
    vec3 water=mix(vec3(.012,.13,.17),vec3(.073,.34,.38),.63*run.b+.27*low.b);
    c=mix(c,water,swift*.72*(1.-.8*turb));
    float breakup=smoothstep(.32,.69,pools.b+.22*(w2.b-.5));
    white=white*(.43+.55*breakup)+swift*(.036*streak+aeration*
      (.34*lace+.19*streak*breakup+.092*bubbles))*(.4+.6*resolve);
    a=max(a,swift*.86);
  }
  c = mix(c,vec3(.73,.87,.91)*uTint,clamp(white,0.,.68));
  c += uTint*vec3(.37,.46,.45)*trails;
  a = max(a,max(white,max(glint,mirror)));
  vec3 lamp = lampResponse(vV,normalize(mat3(viewMatrix)*N),.96);
  c += lamp*vec3(1.,.73,.48)*(.32+fresnel+.53*max(0.,hWave-.38))*(1.-.47*turb);
  a = max(a,min(.7,dot(lamp,vec3(.25))));
  gl_FragColor = vec4(c,clamp(a*waterline,0.,1.));
`;
