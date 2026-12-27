import test from 'node:test';
import assert from 'node:assert/strict';
import { inspect, pose, similar, measure, projectSphere, aim, pitchOf, buildProject } from '../public/js/scan.js';
import { stack } from '../public/js/building.js';
import { pack, unpack } from '../public/js/store.js';
const room=(props={})=>({ width:4,depth:5,height:2.7,offset:0,name:'Living',type:'living',parent:0,side:1,tags:[],...props });

test('back camera orientation handles wraparound, landscape, pitch and poles',()=>{
  assert.equal(pose({alpha:null,beta:0,gamma:0}),null);
  assert.equal(pose({alpha:0,beta:90,gamma:0}).yaw,0);
  assert.equal(pose({alpha:0,beta:0,gamma:-90}).yaw,90);
  assert.ok(aim({yaw:1,pitch:1},359,0).ready);
  for(let i=0;i<26;i++){
    assert.ok(aim({yaw:i%8*45,pitch:pitchOf(i)},0,i).ready);
    if(i<24) assert.ok(!aim({yaw:i%8*45+35,pitch:pitchOf(i)},0,i).ready);
  }
  assert.equal(aim({yaw:0,pitch:0},0,26),null);
});
test('rejects blank frames and matches duplicates, detects a horizontal seam',()=>{
  const q={width:120,height:90,data:new Uint8ClampedArray(120*90*4)};
  assert.ok(inspect(q).warning);
  q.data.fill(165);q.data.fill(50,120*4*54);
  const a=inspect(q);
  assert.ok(Math.abs(a.line-.6)<.015);
  assert.ok(similar(a.hash,inspect(q).hash));
  assert.ok(!similar(a.hash,inspect({...q,data:q.data.slice().reverse()}).hash));
});
test('spherical projection samples cardinal bearings, zenith, nadir',()=>{
  const q={width:200,height:100,data:new Uint8ClampedArray(80000)}, out={width:1,height:1,data:new Uint8ClampedArray(4)};
  for(let i=0;i<20000;i++){q.data[i*4]=i%200;q.data[i*4+1]=Math.floor(i/200);}
  for(const [yaw,pitch,x,y] of [[0,0,100,50],[90,0,150,50],[180,0,0,50],[270,0,50,50],[0,90,100,0],[0,-90,100,99]]){
    projectSphere(q,out,yaw,pitch);
    assert.deepEqual([...out.data],[x,y,0,255]);
  }
});
test('projection recovers a 4 by 6 metre room even off centre and fails closed for missing evidence',()=>{
  const shots=[];
  [2,3,4,1].forEach((distance,i)=>{shots[16+2*i]={pitch:-40,line:.5+.5*Math.tan(Math.atan(1.5/distance)-40*Math.PI/180)/Math.tan(35*Math.PI/180)};});
  const fit=measure(shots,4,70);
  assert.ok(Math.abs(fit.depth-6)<.001);
  assert.ok(Math.abs(fit.x-.25)<.001);
  shots[18].line=null;
  assert.equal(measure(shots,4,70),null);
});
test('partially shared walls, openings and room labels survive export and reload',async()=>{
  for(let side=0;side<4;side++){
    const p=buildProject([room(),room({width:3,depth:3,name:'Study',type:'office',side,offset:.45,tags:[{side,type:'window',fraction:.5,size:1.2}]})]);
    const copy=await unpack(pack(p));
    const [L]=stack(copy.floors.map(f=>f.plan));
    assert.equal(L.rooms.length,2);
    assert.deepEqual(L.rooms.map(r=>r.name).sort(),['Living','Study']);
    assert.equal(L.geo.walls.length,7);
    assert.equal(L.geo.walls.flatMap(w=>w.openings).length,2);
    assert.ok(!pack(p).includes('shots'));
  }
});
test('stacked floors align and invalid dimensions, collisions and disjoint connections fail',()=>{
  const p=buildProject([room(),room({side:4})]);
  assert.equal(stack(p.floors.map(f=>f.plan)).length,2);
  assert.throws(()=>buildProject([room({width:NaN})]),/width/);
  assert.throws(()=>buildProject([room(),room(),room()]),/overlap/);
  assert.throws(()=>buildProject([room(),room({offset:20})]),/shared wall/);
});

test('raster floor seams drive the project geometry',()=>{
  const shots=[];
  [2.3,1.75,2.7,2.25].forEach((distance,i)=>{
    const y=Math.round(90*(.5+.5*Math.tan(Math.atan(1.4/distance)-40*Math.PI/180)/Math.tan(29*Math.PI/180)));
    const data=new Uint8ClampedArray(120*90*4);
    data.fill(191);data.fill(84,y*120*4);
    shots[16+2*i]={pitch:-40,...inspect({width:120,height:90,data})};
  });
  const {depth}=measure(shots,4,58);
  assert.ok(Math.abs(depth-5)<.17);
  const p=buildProject([room({depth})]);
  assert.ok(Math.abs(stack([p.floors[0].plan])[0].rooms[0].area-20)<1);
});
