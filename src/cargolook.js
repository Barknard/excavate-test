import * as THREE from 'three';
import { getGravelTex, getRockTex, getSoilTex } from './terraintex.js';
import { earthMaps } from './earthlook.js';
import { GROUND, GRADES } from './materials.js';

// Clod coverage, grain relief and surface texture strength. Keep the
// simulation's colour, including the red/grey clays and the two rock types.
const profiles = {
  soil:[.86,.3,1], clay:[.73,.12,.55], 'grey clay':[.73,.12,.55],
  peat:[1,.55,.94], silt:[.44,.06,.42], mud:[.96,.14,.55],
  snow:[0,.04,.16], concrete:[.24,.08,.31], 'asphalt emulsion':[0,0,.04],
  asphalt:[.08,.35,.64], 'coarse sand':[.08,.46,.82], sand:[.03,.16,.54],
  gravel:[.06,.86,1], 'road base':[.32,.56,.89], 'crushed stone':[.03,.92,1],
  cobbles:[0,1,1], rubble:[.38,1,1], rock:[.06,.81,.94], 'red rock':[.06,.81,.94]
};
// Texture repeats follow the same physical spacing as the pieces. The
// atlases have 14 gravel cells and eight fractured faces across each tile.
export const cargoTypes = GROUND.map((g,i) => [
  ...(profiles[g.name] || profiles.soil), +(g.texture===2),
  +(g.texture===6 || g.texture===7), +(g.texture===9 && g.name!=='asphalt emulsion'),
  GRADES[i].frequency, g.texture===2?GRADES[i].round:0,
  g.name==='peat'?1:g.name==='soil'||g.name==='grass'?.18:0, GRADES[i].yieldShare
]);

export function cargoMaterial(heap=null) {
  const m = new THREE.MeshPhongMaterial({vertexColors:true, specular:0x8a8278, shininess:28});
  m.userData.shade={value:null};
  m.userData.origin={value:new THREE.Vector2()};
  m.onBeforeCompile = shader => {
    shader.uniforms.uContact=m.userData.shade;
    shader.uniforms.uOrigin=m.userData.origin;
    shader.uniforms.uBedSize={value:heap ? new THREE.Vector2(heap.w,heap.l) : new THREE.Vector2()};
    Object.assign(shader.uniforms, earthMaps(), {
      uGravelTex:{value:getGravelTex()}, uRockTex:{value:getRockTex()}, uSoilTex:{value:getSoilTex()}
    });
    const links = 'varying vec4 vSurface; varying vec3 vFamily; varying vec4 vCargo; varying vec2 vBed;\n';
    shader.vertexShader = links + 'attribute vec4 surfaceLook; attribute vec3 families; attribute vec4 cargo;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', `#include <begin_vertex>
        vSurface = surfaceLook; vFamily = families; vCargo = cargo;
        vBed = position.xz;
      `);
    shader.fragmentShader = links + `
      uniform sampler2D uGravelTex, uRockTex, uSoilTex, uContact;
      uniform vec2 uBedSize,uOrigin;
      uniform float uScanLevel, uScansReady;
      uniform sampler2D uSandPhoto, uClodPhoto, uSandNormal, uClodNormal;
    ` + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      vec2 warp=texture2D(uSoilTex,vBed*.16+uOrigin).rg-.5;
      vec2 bed=vBed+uOrigin+.062*warp;
      vec2 sandUV = bed / 2.55;
      vec2 soilUV = mat2(.8,.6,-.6,.8)*bed*.5;
      vec2 gradX = dFdx(bed), gradY = dFdy(bed);
      float nearBed = 1.-smoothstep(.025,.095,max(length(gradX),length(gradY)));
      float detail = nearBed * uScansReady * vCargo.z * (1.-.74*vFamily.y-vFamily.z);
      vec4 sl=texture2D(uSoilTex,bed*.38);
      float freq=max(.3,vSurface.x);
      vec4 gv=texture2D(uGravelTex,vBed*freq+uOrigin+.045*warp);
      vec4 fleck=texture2D(uSoilTex,bed*1.95);
      vec4 fibre=texture2D(uSoilTex,mat2(.43,.9,-.9,.43)*bed*vec2(.61,4.2));
      vec4 rk=texture2D(uRockTex,vBed*freq+uOrigin+.04*warp);
      // Same stone IDs, pores and grain spacing as the terrain, anchored to the tool.
      vec3 stTone=gv.g<.25 ? vec3(.80,.87,.98) : gv.g<.55 ? vec3(1.13,1.07,.94) :
                  gv.g<.8 ? vec3(.72,.72,.76) : vec3(1.20,1.17,1.12);
      vec3 tint=mix(vec3(.68,.66,.64),stTone,gv.r)*mix(.55,1.,gv.r);
      vec3 rock=mix(vec3(.84,.86,.90),vec3(1.14,1.09,1.03),rk.g)*mix(.45,1.,rk.r);
      // Fragments of different masonry tones in mixed demolition spoil.
      float debris=vFamily.y*(1.-smoothstep(.565,.63,freq));
      vec3 masonry=rk.g<.27 ? vec3(1.28,.69,.52) : rk.g<.58 ? vec3(.62,.69,.76) : vec3(1.36,1.31,1.19);
      diffuseColor.rgb*=mix(vec3(1.),masonry,nearBed*debris);
      float fine=sl.g-.5;
      // Tiny grains and the aggregate in paste stay below a centimetre.
      vec4 chipsFine=texture2D(uGravelTex,bed*3.65);
      float sandOrPaste=clamp(1.-vFamily.x-vFamily.y-vFamily.z-vCargo.x,0.,1.);
      diffuseColor.rgb*=1.+sandOrPaste*nearBed*(.54*(fleck.g-.5)+.23*(chipsFine.r-.78))*(1.-smoothstep(.86,1.,vSurface.w));
      diffuseColor.rgb *= 1. + nearBed*(vFamily.x*(tint-1.) + vFamily.y*(rock-1.) +
        vFamily.z*(.12*fine-.06) + vCargo.x*(.32*sl.r-.26) + .1*fine*vCargo.z);
      vec2 relief=(gv.ba-.5)*(1.3*vFamily.x+.36*vFamily.z)+(rk.ba-.5)*1.55*vFamily.y+
        (sl.ba-.5)*vCargo.z*(.35+.3*vCargo.x);
      float paste = vSurface.w, chips = vFamily.z+.63*vFamily.y;
      float clods=clamp(vCargo.x-.61*paste,0.,1.);
      diffuseColor.rgb *= 1.+nearBed*(clods*(sl.r-.73)*.72 + paste*(gv.r-.74)*.24*(1.-smoothstep(.85,1.,paste)));
      float mottling = (fleck.g-.5)*(.31+.45*vCargo.y) + (fleck.r-.74)*.23;
      diffuseColor.rgb *= 1.+nearBed*(mottling*(1.-paste)+chips*(gv.r-.82)*.66+
        vSurface.z*(1.18*(fibre.r-.67)+.81*(fibre.g-.48)));
      relief += (fleck.ba-.5)*(.24+.43*vCargo.y)*(1.-paste);
      relief += (gv.ba-.5)*chips*.68;
      relief += (chipsFine.ba-.5)*.38*sandOrPaste*(1.-paste);
      // Rounded pebbles have softened shoulders and shadow between pieces.
      vec2 pebble = (vBed*freq+uOrigin+.045*warp)*14.;
      vec2 baseCell=floor(pebble), cell=fract(pebble), offset=vec2(0.);
      float best=4., second=4., stoneID=0.;
      if (vSurface.y>.01 && nearBed>.01) {
        for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++) {
          vec2 site=vec2(float(i),float(j)), p=baseCell+site;
          vec2 seed=fract(sin(vec2(dot(p,vec2(17.41,39.6)),dot(p,vec2(47.13,13.73))))*43758.545);
          vec2 df=cell-site-.14-.72*seed;
          float d=dot(df,df);
          if (d<best) {second=best; best=d; offset=df; stoneID=seed.x;}
          else second=min(second,d);
        }
        float shoulder=smoothstep(.0,.19,second-best);
        float amount=nearBed*vSurface.y;
        diffuseColor.rgb*=mix(1.,(.77+stoneID*.54)*(.46+.68*shoulder),amount);
        relief=mix(relief,offset*1.53+.17*(gv.ba-.5),amount);
      }
      if (uBedSize.x>0.) {
        vec2 at=vBed/uBedSize+vec2(.5,0.);
        float ao=texture2D(uContact,at).r;
        float loose=clamp(vFamily.x+vFamily.y,0.,1.);
        diffuseColor.rgb *= mix(.93, .63,loose)*mix(.11,1.,ao);
        relief *= 1.-.53*loose;
      }
      vec2 grit = vec2(0.);
      if (detail > .01) {
        vec3 sand = textureGrad(uSandPhoto,sandUV,gradX/2.55,gradY/2.55).rgb / vec3(.69,.64,.59);
        vec2 sx=mat2(.8,.6,-.6,.8)*gradX*.5, sy=mat2(.8,.6,-.6,.8)*gradY*.5;
        vec3 soil = textureGrad(uClodPhoto,soilUV,sx,sy).rgb / vec3(.35,.25,.167);
        float tone = dot(mix(sand,soil,vCargo.x),vec3(.27,.58,.15));
        diffuseColor.rgb *= mix(1.,clamp(1.+(tone-1.)*2.12,.23,1.88),detail);
        if (uScanLevel>.5) grit = mix(textureGrad(uSandNormal,sandUV,gradX/2.55,gradY/2.55).xy,textureGrad(uClodNormal,soilUV,sx,sy).xy,vCargo.x)-.5;
      }
    `).replace('#include <specularmap_fragment>', `
      #include <specularmap_fragment>
      // Dry grains only scatter light. Damp sheen breaks up between stones.
      specularStrength = .009 + .014*vCargo.y + (.19+.39*paste)*pow(clamp(vCargo.w,0.,1.),2.)*(.4+.6*sl.r);
    `).replace('#include <normal_fragment_maps>', `
      #include <normal_fragment_maps>
      // Reconstruct the local grain direction on a tilted bed or curled bucket.
      vec3 localGrit = vec3(grit.x*.8+grit.y*.6,0.,grit.x*.6-grit.y*.8);
      vec3 tangentX = dFdx(-vViewPosition)*gradY.y - dFdy(-vViewPosition)*gradX.y;
      float detBed = gradX.x*gradY.y-gradX.y*gradY.x;
      if (abs(detBed)>1e-10 && dot(tangentX,tangentX)>1e-18) {
        vec3 tx = normalize(tangentX)*sign(detBed);
        vec3 tz = cross(tx,normal);
        vec2 grain = nearBed*relief + localGrit.xz*detail*2.12*(1.-.48*vCargo.w);
        normal = normalize(normal - tx*grain.x - tz*grain.y);
      }
    `);
  };
  m.customProgramCacheKey = () => 'excavate-graded';
  return m;
}

// One physics parcel can represent fines, a handful of chips or one large
// fragment. Keep all of its detail together in the existing instanced draw.
const streamShapes={
  // centre radius, small grains, scatter, vertical aspect
  sand:[.22,.145,.85,1], 'coarse sand':[.22,.145,.73,.9], silt:[.37,.23,1.04,.94],
  soil:[.43,.155,.78,.78], peat:[.47,.16,.79,.56], snow:[.5,.18,.83,.85],
  gravel:[.24,.123,.68,.84], cobbles:[.39,.09,.43,.79], 'crushed stone':[.27,.13,.64,.68],
  'road base':[.35,.21,.97,.76], rock:[.41,.105,.56,.69], 'red rock':[.42,.11,.57,.66],
  rubble:[.42,.12,.53,.52], asphalt:[.38,.145,.65,.76],
  clay:[.53,.14,.54,.68], 'grey clay':[.55,.14,.53,.67], mud:[.56,.17,.49,.86],
  concrete:[.93,.16,.88,2.35], 'asphalt emulsion':[3.98,.36,1.13,4.3]
};
const stream=GROUND.map(g=>streamShapes[g.name]||streamShapes.soil);
export function streamMesh(n) {
  const pos=[],norm=[],part=[],colors=[];
  const main=new THREE.IcosahedronGeometry(1,0), chip=new THREE.OctahedronGeometry(1);
  for(let k=0;k<=16;k++){
    const a=(k?chip:main).attributes;
    const y=(k-.5)/8-1, radius=Math.sqrt(Math.max(0,1-y*y)), phi=k*2.39996;
    const d=.49+.46*(k*7%17)/16, size=k ? .58+.69*(k*11%17)/16 : 0;
    const shade=k ? .65+.59*(k*13%17)/16 : .96;
    for(let j=0;j<a.position.count;j++){
      const x=a.position.getX(j), z=a.position.getZ(j), h=a.position.getY(j);
      pos.push(x+.16*h,h,z*.88-.13*x);
      norm.push(a.normal.getX(j),a.normal.getY(j),a.normal.getZ(j));
      part.push(d*Math.cos(phi)*radius,d*y,d*Math.sin(phi)*radius,size);
      colors.push(shade,shade,shade);
    }
  }
  main.dispose();chip.dispose();
  const geo=new THREE.BufferGeometry();
  for(const [name,v,w] of [['position',pos,3],['normal',norm,3],['piece',part,4],['color',colors,3]])
    geo.setAttribute(name,new THREE.Float32BufferAttribute(v,w));
  geo.setAttribute('recipe',new THREE.InstancedBufferAttribute(new Float32Array(n*4),4).setUsage(THREE.DynamicDrawUsage));
  const mat=new THREE.MeshLambertMaterial({vertexColors:true});
  mat.onBeforeCompile=s=>{
    s.vertexShader='attribute vec4 piece, recipe; varying vec3 vChip;\n'+s.vertexShader.replace('#include <beginnormal_vertex>',`
      #include <beginnormal_vertex>
      if(recipe.w>1.5 && piece.w==0.) objectNormal=normalize(vec3(position.x,position.y/recipe.w,position.z));
    `).replace('#include <begin_vertex>',`
      vChip = position;
      vec3 transformed = position;
      if(recipe.w>1.5) transformed.x -= .16*transformed.y;
      transformed.y *= recipe.w;
      transformed = piece.w==0. ? transformed*recipe.x : transformed*(piece.w*recipe.y)+piece.xyz*recipe.z;`);
    s.fragmentShader='varying vec3 vChip;\n'+s.fragmentShader.replace('#include <color_fragment>',`
      #include <color_fragment>
      // Dapple individual grains in their own moving frame.
      diffuseColor.rgb *= .78 + .39*fract(sin(dot(floor((vChip.xy+.51*vChip.z)*12.),vec2(12.9898,78.233)))*43758.5453);`);
  };
  return new THREE.InstancedMesh(geo,mat,n);
}
export function streamRecipe(mesh,i,kind,wet,mpm=false) {
  const a=stream[kind]||stream[0], w=Math.min(1,wet);
  const factor=mpm ? Math.min(2,(GROUND[kind]?.grain||1)*1.46) : 1;
  const cohesion=a[2]>.6 ? w*.19 : 0;
  mesh.geometry.attributes.recipe.setXYZW(i,(a[0]+cohesion)*factor,a[1]*factor,(a[2]-cohesion)*factor,a[3]);
}
