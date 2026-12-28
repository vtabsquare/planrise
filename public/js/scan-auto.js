// Guided footage processing. A loop is evidence of a sweep, never proof of
// camera pose; the user can correct the pass timestamps and room dimensions.
const RAD=Math.PI/180;
export const difference=(a,b)=>a.hash.reduce((s,x,i)=>s+Math.abs(x-b.hash[i]),0)/a.hash.length;
export function findGuidedPasses(samples,duration) {
  if(samples.length<12 || duration<3)return [];
  // Prefer a return near the initial view after substantial scene change.
  const at=t=>samples[Math.max(0,Math.min(samples.length-1,Math.round(t/(samples[1].time-samples[0].time))))];
  const dt=samples[1].time-samples[0].time;
  const diversity=(s,e)=>{
    const a=Array.from({length:8},(_,i)=>at(s+(e-s)*i/8));
    return a.slice(1).reduce((n,q)=>n+difference(a[0],q),0)/7;
  };
  let first=null;
  for(let j=Math.ceil(Math.max(2.5,duration*.12)/dt);j<samples.length-2;j++){
    const t=samples[j].time;
    if(t>Math.min(50,duration*.88))break;
    const dist=difference(samples[0],samples[j]);
    const spread=diversity(0,t);
    if(dist>13 || spread<10 || dist>spread*.62)continue;
    if(difference(samples[0],samples[j-1])<dist || difference(samples[0],samples[j+1])<dist)continue;
    first={from:0,to:t,score:dist,spread};break;
  }
  if(!first)return [];
  const passes=[first], period=first.to;
  // The next level/up/down turns have similar duration and a short pause to tilt.
  for(let k=1;k<3;k++){
    const prior=passes[k-1];let best=null;
    for(let i=Math.round(prior.to/dt)+1;i<samples.length-5;i++){
      const from=samples[i].time,gap=from-prior.to;
      if(gap>Math.max(2.5,period*.25))break;
      for(let j=Math.max(i+4,Math.round((from+period*.82)/dt));j<samples.length;j++){
        const to=samples[j].time, len=to-from;
        if(len>period*1.18)break;
        const close=difference(samples[i],samples[j]), spread=diversity(from,to);
        if(close>14||spread<10||close>spread*.7)continue;
        const score=close+Math.abs(len-period)*1.6+Math.abs(gap-Math.min(1,period*.08))*1.4;
        if(!best||score<best.score)best={from,to,score,spread};
      }
    }
    if(!best)break;
    passes.push(best);
  }
  return passes.map(({from,to})=>({from,to}));
}

export function floorDistances(shots, height=1.45, fov=58){
  if(!(height>=.8&&height<=2.2))return null;
  const distances=[16,18,20,22].map(i=>{
    const q=shots[i];if(q?.line==null||q.origin==='Unaligned')return NaN;
    const a=-q.pitch*RAD+Math.atan((2*q.line-1)*Math.tan((q.fov||fov)*RAD/2));
    return a>5*RAD&&a<82*RAD?height/Math.tan(a):NaN;
  });
  if(!distances.every(Number.isFinite))return null;
  const [front,right,back,left]=distances,width=right+left,depth=front+back;
  return width>=1&&width<=30&&depth>=1&&depth<=30?{width,depth,x:left/width,y:front/depth,distances}:null;
}

// Sample wall face from a rectilinear shot or spherical image. Floor and ceiling
// are parallel, the camera is level, and each bearing faces a rectangular wall.
export function rectifyWall(image, side, box, height, fov=72, heading=null) {
  const width=180,h=120, rgb=new Uint8ClampedArray(width*h*4);
  const span=side%2?box.depth:box.width, origin=(side%2?box.y:box.x)*span;
  const dist=box.distances[side], cam=box.cameraHeight||1.45;
  for(let j=0;j<h;j++)for(let i=0;i<width;i++){
    const horiz=((i+.5)/width*span-origin)*(side>=2?-1:1), z=(1-(j+.5)/h)*height-cam;
    let u,v;
    if(heading!==null){
      u=((side*90+heading+Math.atan2(horiz,dist)/RAD+540)%360)/360;
      v=.5-Math.atan2(z,Math.hypot(horiz,dist))/Math.PI;
    }else{
      const t=Math.tan(fov*RAD/2);
      u=.5+horiz/dist/(2*t*image.width/image.height);v=.5-z/dist/(2*t);
    }
    if(u<0||u>=1||v<0||v>=1)continue;
    const a=4*(Math.floor(v*image.height)*image.width+Math.floor(u*image.width)),b=4*(j*width+i);
    rgb[b]=image.data[a];rgb[b+1]=image.data[a+1];rgb[b+2]=image.data[a+2];rgb[b+3]=255;
  }
  return {width,height:h,data:rgb,span,wallHeight:height};
}
// Rectangular colour regions on the wall are possible openings. Keep only
// reasonably sized, rectangular components with door/window-like proportions.
function candidates({data,width:w,height:h,span,wallHeight},side,threshold){
  const histogram=new Map();
  for(let y=4;y<h-4;y++)for(let x=4;x<w-4;x++){
    const i=4*(y*w+x);if(!data[i+3])continue;
    const k=[data[i],data[i+1],data[i+2]].map(v=>Math.floor(v/20)).join(',');
    histogram.set(k,(histogram.get(k)||0)+1);
  }
  if(!histogram.size)return [];
  const bg=[...histogram].sort((a,b)=>b[1]-a[1])[0][0].split(',').map(v=>+v*20+10);
  const pixels=w*h, seen=new Uint8Array(pixels), out=[];
  for(let k=0;k<pixels;k++){
    const o=k*4,delta=Math.hypot(data[o]-bg[0],data[o+1]-bg[1],data[o+2]-bg[2]);
    if(data[o+3]&&delta>threshold)seen[k]=1;
  }
  for(let i=0;i<pixels;i++){
    if(seen[i]!==1)continue;
    let loX=w,hiX=0,loY=h,hiY=0,n=0,stack=[i];seen[i]=2;
    for(let j=0;j<stack.length;j++){
      const p=stack[j],x=p%w,y=(p-x)/w;
      loX=Math.min(loX,x);hiX=Math.max(hiX,x);loY=Math.min(loY,y);hiY=Math.max(hiY,y);n++;
      for(const q of [x>0?p-1:-1,x<w-1?p+1:-1,y>0?p-w:-1,y<h-1?p+w:-1])if(q>=0&&seen[q]===1){seen[q]=2;stack.push(q);}
    }
    const a=hiX-loX+1,b=hiY-loY+1,wm=a/w*span,hm=b/h*wallHeight,bottom=(h-hiY-1)/h*wallHeight, top=wallHeight-loY/h*wallHeight;
    if(n/(a*b)<.62||wm<.54||wm>3.5||hm<.6||hm>wallHeight*.94||loX<2||hiX>w-3||loY<2)continue;
    let type=bottom<.26&&hm>=1.65&&hm/wm>1.3&&top>1.8?'door':bottom>.38&&bottom<1.65&&hm>.7&&wm>.75&&top>1.65&&hm/wm<1.75?'window':null;
    if(type)out.push({type,side,fraction:(loX+hiX+1)/(2*w),size:+wm.toFixed(2),suggested:true});
  }
  return out.slice(0,4);
}

export function openingCandidates(rect,side){
  const found=[];
  for(const t of [37,29,48])for(const q of candidates(rect,side,t)){
    const match=found.find(o=>o.type===q.type&&Math.abs(o.fraction-q.fraction)*rect.span<(o.size+q.size)*.35);
    if(match){if(q.size>match.size&&q.size<match.size*1.4)Object.assign(match,q);}
    else if(!found.some(o=>Math.abs(o.fraction-q.fraction)*rect.span<(o.size+q.size)*.45))found.push(q);
  }
  return found.slice(0,4);
}

export const safeSize=(n,alt)=>Number.isFinite(n)&&n>=1&&n<=30?Math.round(n*100)/100:alt;
export function estimateDraft(r) {
  const fitted=floorDistances(r.shots,r.cameraHeight,r.fov);
  if(fitted){r.width=safeSize(fitted.width,4);r.depth=safeSize(fitted.depth,4);r.estimated=true;r.manual=true;r.fit=fitted;}
  else {r.width=safeSize(r.width,4);r.depth=safeSize(r.depth,4);r.estimated=true;r.manual=true;r.fit=null;}
  return fitted;
}


// Use overlapping diagonal views when a cardinal phone frame cuts off a door
// near a corner. Every wall pixel is sampled from the closest recorded bearing.
export function rectifyPhoneWall(images,side,box,height,fov=58){
  const width=180,h=120,data=new Uint8ClampedArray(width*h*4);
  const span=side%2?box.depth:box.width, origin=(side%2?box.y:box.x)*span,dist=box.distances[side],cam=box.cameraHeight||1.45;
  const t=Math.tan(fov*RAD/2);
  for(let j=0;j<h;j++)for(let i=0;i<width;i++){
    const horiz=((i+.5)/width*span-origin)*(side>=2?-1:1),z=(1-(j+.5)/h)*height-cam;
    const theta=side*90+Math.atan2(horiz,dist)/RAD;
    const k=((Math.round(theta/45)%8)+8)%8, img=images[k];
    if(!img)continue;
    const delta=(((theta-k*45+180)%360+360)%360-180)*RAD;
    const zcam=Math.hypot(horiz,dist)*Math.cos(delta);
    const u=.5+Math.tan(delta)/(2*t*img.width/img.height),v=.5-z/zcam/(2*t);
    if(u<0||u>=1||v<0||v>=1)continue;
    const p=4*(Math.floor(v*img.height)*img.width+Math.floor(u*img.width)),q=4*(j*width+i);
    data[q]=img.data[p];data[q+1]=img.data[p+1];data[q+2]=img.data[p+2];data[q+3]=255;
  }
  return{width,height:h,data,span,wallHeight:height};
}
