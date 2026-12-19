import * as T from 'three';

// CC0 scan provenance, physical scale and channels in ROADWORK.md.
// Load pairs progressively. Only one WebGL sampler and one mip chain are
// needed by all receiving surfaces, including the instanced particle batches.
const names=["rock_ground","river_small_rocks","mud_cracked_dry_03","asphalt_01","sand_02","forest_floor","brown_mud_03","gravel_stones"];
import {KIND} from './materials.js';
// Match mineral detail on separately moving fragments and parcel streams.
export const scanByKind=new Uint8Array(20).fill(4);
for(const [names,layer] of [
  [['rock','redrock','rubble','crushedstone','roadbase'],0],[['cobbles'],1],
  [['clay','greyclay'],2],[['asphalt'],7],[['peat'],5],
  [['soil','grass','mud'],6],[['gravel'],7]
])for(const key of names)scanByKind[KIND[key]]=layer;
const size=640;
export const surfaceMaps={uBedScans:{value:null},uBedReady:{value:0}};
let task;
export function prepareScans(){
  if(task)return task;
  return task=build().catch(error=>console.warn('Using procedural grains',error));
}
async function build(){
  const data=new Uint8Array(size*size*names.length*4);
  const canvas=document.createElement('canvas');canvas.width=canvas.height=size;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  const load=async file=>{
    const image=new Image();image.src='./media/ground/'+file+'.webp';
    await image.decode();
    ctx.drawImage(image,0,0);
    return ctx.getImageData(0,0,size,size).data;
  };
  const pending=names.map(name=>Promise.all([load(name+'_Diffuse'),load(name+'_nor_gl')]).catch(()=>null));
  let count=0;
  for(let i=0;i<names.length;i++){
    const pair=await pending[i];if(!pair)continue;
    const [rgb,normal]=pair;
    let lum=0,chroma=0;
    for(let k=0;k<rgb.length;k+=4){
      lum+=rgb[k]*.26+rgb[k+1]*.64+rgb[k+2]*.10;
      chroma+=rgb[k]-rgb[k+2];
    }
    lum/=size*size;chroma/=size*size;
    // A neutral mean preserves the material's physical wet/dry palette.
    // RGB and normal maps are matched and vertically flipped together.
    for(let y=0;y<size;y++){
      let o=((i+1)*size-1-y)*size*4;
      for(let k=y*size*4,end=k+size*4;k<end;k+=4){
        const l=rgb[k]*.26+rgb[k+1]*.64+rgb[k+2]*.10;
        data[o++]=Math.min(255,Math.round(128*l/Math.max(1,lum)));
        data[o++]=Math.max(0,Math.min(255,128+2*(rgb[k]-rgb[k+2]-chroma)));
        data[o++]=normal[k];data[o++]=normal[k+1];
      }
    }
    pending[i]=null;count++;
    await new Promise(done=>setTimeout(done,0));
  }
  if(!count)return;
  const tex=new T.DataArrayTexture(data,size,size,names.length);
  tex.wrapS=tex.wrapT=T.RepeatWrapping;
  tex.minFilter=T.LinearMipmapLinearFilter;tex.magFilter=T.LinearFilter;
  tex.generateMipmaps=true;tex.needsUpdate=true;
  surfaceMaps.uBedScans.value=tex;surfaceMaps.uBedReady.value=1;
  window.dispatchEvent(new Event('earthready'));
}

export const strataGLSL=`
uniform highp sampler2DArray uBedScans;
uniform float uBedReady;
vec4 fieldSample(vec2 uv,float layer,vec2 dx,vec2 dy){
  vec4 f=textureGrad(uBedScans,vec3(uv,layer),dx,dy);
  return f.a+f.b+f.r>0.?f-vec4(.502):vec4(0.);
}
// Vary the blend with a low frequency field. Rotate a second footprint
// and rotate its normals back, so the lighting stays attached to the bed.
void depositScan(vec2 p,vec2 dx,vec2 dy,vec4 recipe,vec3 family,float paste,
                 float wet,float amount,float pack,float variation,inout vec3 rgb,inout vec2 grain){
  if(uBedReady<.5 || amount<.007 || paste>.80)return;
  float clod=recipe.x,grit=recipe.y,rounding=recipe.z,fibre=recipe.w;
  float layer=4., width=.72, depth=.66, gain=1.9;
  if(family.x>.5){
    layer=rounding>.75?1.:rounding>.28?7.:0.;
    width=rounding>.75?1.35:rounding>.28?.87:grit>.8?1.13:.73;
    depth=1.28;gain=1.92;
  }else if(family.y>.5){
    layer=0.;width=1.42;depth=1.52;gain=1.95;
  }else if(family.z>.5){
    // Exposed hot mix has a broken, open mineral skeleton.
    // After rolling it reads as fine bonded pavement.
    layer=pack>.48?3.:7.;width=pack>.48 ? .85 : .46;depth=1.42;gain=3.6;
  }else if(fibre>.55){
    layer=5.;width=.55;depth=1.64;gain=1.88;
  }else if(paste>.4 || clod>.81){
    layer=6.;width=paste>.4?1.15:.59;depth=1.34;gain=1.62;
  }else if(clod>.62){
    layer=2.;width=1.12;depth=.95;gain=2.65;
    amount*=1.-.93*smoothstep(.20,.73,wet);
  }else{
    width=grit>.32?1.05:clod>.30?.32:.56;
    gain=grit>.32?4.8:3.8;depth=1.14;
    if(grit<.07)amount*=.48;
  }
  mat2 turn=mat2(.6,.8,-.8,.6);
  vec2 uv=p/width;
  vec4 a=fieldSample(uv,layer,dx/width,dy/width);
  if(amount>.18){
    vec4 b=fieldSample(turn*uv+vec2(.31,.56),layer,turn*dx/width,turn*dy/width);
    b.ba=b.ba*turn;
    float weight=smoothstep(.27,.72,variation+.13*sin(p.x*1.73-p.y*.88));
    a=mix(a,b,weight)*inversesqrt(1.-2.*weight*(1.-weight));
  }
  float ao=clamp(1.+a.r*gain,.31,1.81);
  // Fine ripples of overlapping dry sand falls. No view- or time-based noise.
  if(layer==4. && grit>.08 && clod<.25){
    float dry=(1.-smoothstep(.08,.56,wet))*(1.-pack);
    float bands=sin(dot(p,vec2(13.7,22.3))+4.3*variation+1.7*sin(3.4*p.x+sin(5.1*p.y)));
    ao*=1.+dry*(.057*bands+.14*a.r);
    a.ba+=dry*bands*vec2(.035,.058);
  }
  vec3 tint=vec3(1.+.47*a.g,1.+.04*a.g,1.-.55*a.g);
  rgb*=mix(vec3(1.),ao*tint,amount*(1.-.20*pack));
  grain-=a.ba*depth*amount*(1.-.55*pack)*(1.-.32*wet);
}
`;
