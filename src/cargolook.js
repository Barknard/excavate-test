import * as THREE from 'three';
import { getGravelTex, getRockTex, getSoilTex } from './terraintex.js';
import {surfaceMaps,strataGLSL,scanByKind} from './strata.js';
import { earthMaps, pourGrain } from './earthlook.js';
import { GROUND } from './materials.js';
export { cargoTypes } from './materials.js';

export function cargoMaterial(heap=null) {
  const m = new THREE.MeshPhongMaterial({vertexColors:true, specular:0x625e58, shininess:12});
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
        #ifdef FLOWING
          // Include height so a vertical ribbon has grain along its length.
          vBed += vec2(.6,.8)*position.y;
        #endif
      `);
    shader.fragmentShader = links + `
      uniform sampler2D uGravelTex, uRockTex, uSoilTex, uContact;
      uniform vec2 uBedSize,uOrigin;
      uniform float uScanLevel, uScansReady;
      uniform sampler2D uSandPhoto, uClodPhoto, uSandNormal, uClodNormal;
      ${pourGrain}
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
      vec4 rk=texture2D(uRockTex,vBed*freq+uOrigin+.04*warp);
      // Same stone IDs, pores and grain spacing as the terrain, anchored to the tool.
      vec3 tint=gravelTint(gv)*mix(.55,1.,gv.r);
      vec3 rock=mix(vec3(.84,.86,.90),vec3(1.14,1.09,1.03),rk.g)*mix(.45,1.,rk.r);
      // Fragments of different masonry tones in mixed demolition spoil.
      float debris=vFamily.y*(1.-smoothstep(.565,.63,freq));
      diffuseColor.rgb*=mix(vec3(1.),rubbleTint(rk.g),nearBed*debris);
      float fine=sl.g-.5;
      // Tiny grains and the aggregate in paste stay below a centimetre.
      float sandOrPaste=clamp(1.-vFamily.x-vFamily.y-vFamily.z-vCargo.x,0.,1.);
      diffuseColor.rgb *= 1. + nearBed*(vFamily.x*(tint-1.) + vFamily.y*(rock-1.) +
        vFamily.z*(.12*fine-.06) + vCargo.x*(.32*sl.r-.26) + .1*fine*vCargo.z);
      vec2 relief=(gv.ba-.5)*(1.3*vFamily.x+.36*vFamily.z)+(rk.ba-.5)*1.55*vFamily.y+
        (sl.ba-.5)*vCargo.z*(.35+.3*vCargo.x);
      float paste = vSurface.w, chips = vFamily.z+.63*vFamily.y;
      float clods=clamp(vCargo.x-.61*paste,0.,1.);
      diffuseColor.rgb *= 1.+nearBed*(clods*(sl.r-.73)*.72 + paste*(gv.r-.74)*.24*(1.-smoothstep(.85,1.,paste)));
      vec2 pebble = (vBed*freq+uOrigin+.045*warp)*14.;
      pouredTexture(bed,pebble,gradX,gradY,gv,nearBed,sandOrPaste,paste,chips,
        vSurface.y,vSurface.z,vCargo.y,diffuseColor.rgb,relief);
      depositScan(bed,gradX,gradY,vec4(vCargo.xy,vSurface.yz),vFamily,paste,vCargo.w,
        nearBed,0.,warp.x+.5,diffuseColor.rgb,relief);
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
      specularStrength = pourSheen(vCargo.y,paste,vCargo.w,sl.r);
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
  geo.setAttribute('mineralLayer',new THREE.InstancedBufferAttribute(new Uint8Array(n),1).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('recipe',new THREE.InstancedBufferAttribute(new Float32Array(n*4),4).setUsage(THREE.DynamicDrawUsage));
  const mat=new THREE.MeshLambertMaterial({vertexColors:true});
  mat.onBeforeCompile=s=>{
    Object.assign(s.uniforms,surfaceMaps);
    s.vertexShader='attribute vec4 piece, recipe; attribute float mineralLayer; varying vec4 vChip;\n'+s.vertexShader.replace('#include <beginnormal_vertex>',`
      #include <beginnormal_vertex>
      if(recipe.w>1.5 && piece.w==0.) objectNormal=normalize(vec3(position.x,position.y/recipe.w,position.z));
    `).replace('#include <begin_vertex>',`
      float parcel=fract(float(gl_InstanceID)*.61803399+piece.x*6.13+piece.z*3.63);
      vChip=vec4(position+vec3(parcel*8.,piece.z,parcel*11.),mineralLayer);
      vec3 transformed = position;
      if(recipe.w>1.5) transformed.x -= .16*transformed.y;
      transformed.y *= recipe.w;
      if(piece.w>0.){
        transformed.xz*=vec2(.65+.7*parcel,1.35-.7*parcel);
        transformed.z+=transformed.x*(parcel-.5)*.5;
      }
      transformed = piece.w==0. ? transformed*recipe.x : transformed*(piece.w*recipe.y)+piece.xyz*recipe.z;`);
    s.fragmentShader=strataGLSL+'varying vec4 vChip;\n'+s.fragmentShader.replace('#include <color_fragment>',`
      #include <color_fragment>
      // Dapple individual grains in their own moving frame.
      vec2 grainUV=(vChip.xy+.51*vChip.z)*.13;
      vec2 dx=dFdx(grainUV),dy=dFdy(grainUV);
      if(uBedReady>.5){
        vec4 sampleGrain=fieldSample(grainUV,vChip.w,dx,dy);
        diffuseColor.rgb*=clamp(1.+1.5*sampleGrain.r,.42,1.63);
      }`);
  };
  return new THREE.InstancedMesh(geo,mat,n);
}
export function streamRecipe(mesh,i,kind,wet,mpm=false) {
  const a=stream[kind]||stream[0], w=Math.min(1,wet);
  const factor=mpm ? Math.min(2,(GROUND[kind]?.grain||1)*1.46) : 1;
  const cohesion=a[2]>.6 ? w*.19 : 0;
  mesh.geometry.attributes.mineralLayer.setX(i,scanByKind[kind]);
  mesh.geometry.attributes.recipe.setXYZW(i,(a[0]+cohesion)*factor,a[1]*factor,(a[2]-cohesion)*factor,a[3]);
}
