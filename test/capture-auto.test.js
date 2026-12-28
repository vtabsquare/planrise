import test from 'node:test';
import assert from 'node:assert/strict';
import {findGuidedPasses,floorDistances,openingCandidates,rectifyWall,estimateDraft} from '../public/js/scan-auto.js';
import {localAdvice,validatedAdvice} from '../public/js/scan-advisor.js';
import {buildProject} from '../public/js/scan.js';
import {stack} from '../public/js/building.js';
import {pack,unpack} from '../public/js/store.js';
const room=(patch={})=>({name:'Room 1',type:'other',width:5,depth:4,height:2.7,cameraHeight:1.45,fov:58,manual:true,estimated:true,offset:0,parent:0,side:1,tags:[],shots:[],...patch});

test('three visually repeating sweeps are found, static footage does not claim coverage',()=>{
  const samples=Array.from({length:176},(_,i)=>{
    const t=i/4, pass=t<13?0:t<26?1:2, angle=(t-pass*13)/12*Math.PI*2;
    const hash=Array.from({length:96},(_,j)=>Math.round(45*Math.sin(angle+j*.26)+pass*18*Math.cos(j*.13)));
    return {time:t,hash};
  });
  const found=findGuidedPasses(samples,44);
  assert.equal(found.length,3);
  assert.ok(Math.abs(found[0].to-12)<.5);
  assert.equal(findGuidedPasses(samples.map(s=>({...s,hash:Array(96).fill(0)})),44).length,0);
});
test('camera height and actual downward seams create metric dimensions, unaligned frames do not',()=>{
  const r=room();
  for(const [j,dist] of [2,2.5,2,2.5].entries()){
    const a=Math.atan(r.cameraHeight/dist),line=.5+.5*Math.tan(a-40*Math.PI/180)/Math.tan(29*Math.PI/180);
    r.shots[16+2*j]={line,pitch:-40,fov:58,origin:'Auto sweep'};
  }
  const fit=estimateDraft(r);assert.equal(r.width,5);assert.equal(r.depth,4);assert.ok(fit);
  r.shots[18].origin='Unaligned';assert.equal(floorDistances(r.shots),null);
});
test('wall opening suggestions identify a door and window, reject small wall ornaments',()=>{
  const wall=(kind)=>{
    const width=180,height=120,data=new Uint8ClampedArray(width*height*4);
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      const i=4*(y*width+x),rect=kind==='door'?x>=25&&x<57&&y>=24:x>=55&&x<120&&y>=18&&y<67;
      const decoration=x>=145&&x<155&&y>=25&&y<42;
      const c=rect?[70,100,135]:decoration?[60,70,80]:[195,188,175];data.set([...c,255],i);
    }
    return {width,height,data,span:5,wallHeight:2.7};
  };
  assert.deepEqual(openingCandidates(wall('door'),2).map(t=>t.type),['door']);
  assert.deepEqual(openingCandidates(wall('window'),0).map(t=>t.type),['window']);
});
test('prompt changes sizes, room kind, openings and finishes, then produces an editable project',async()=>{
  const r=room({tags:[{type:'window',side:0,fraction:.5,size:2,suggested:true},{type:'door',side:2,fraction:.2,size:.8,suggested:true}]});
  const a=localAdvice('living room 5 x 4 m, ceiling 2.7 m, add window front wall, add door back wall towards the left, use oak flooring, paint walls sage green',r);
  const q=validatedAdvice(r,a.patch);
  assert.equal(q.type,'living');assert.equal(q.floor,'oak');assert.ok(q.wall);assert.equal(q.tags.length,2);assert.equal(q.tags[1].fraction,.2);
  const p=await unpack(pack(buildProject([q])));
  const [L]=stack(p.floors.map(f=>f.plan));assert.equal(L.rooms.length,1);assert.equal(L.rooms[0].type,'living');assert.equal(p.floors[0].plan.openings.length,2);assert.equal(p.scan.rooms[0].measured,false);
  assert.equal(validatedAdvice(r,{width:99},{vision:true}).width,5);
  assert.throws(()=>validatedAdvice(r,{width:100}),/width/);
  assert.throws(()=>validatedAdvice(r,{tags:[{type:'window',side:9,size:1,fraction:.5}]}),/invalid/);
  const ft=localAdvice('room 16 ft by 12 ft, ceiling 9 ft',r).patch;assert.equal(ft.width,4.88);assert.equal(ft.depth,3.66);assert.equal(ft.height,2.74);
});
test('overlapping machine-suggested openings cannot block the entire preview',()=>{
  const a=room({tags:[{type:'door',side:2,fraction:.4,size:.9},{type:'window',side:2,fraction:.4,size:1.2,suggested:true}]});
  const p=buildProject([a]);assert.equal(p.floors[0].plan.openings.length,1);
});

