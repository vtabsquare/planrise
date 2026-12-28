// All image work stays on the device. Directions are relative to the first wall.
import { emptyPlan, newId, ROOM_TYPES } from './model.js';

const rad = Math.PI / 180;
export const wrap = a => ((a % 360) + 360) % 360;
export const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
export const sides = ['Front', 'Right', 'Back', 'Left'];
export const bands = ['Level', 'Up 40°', 'Down 40°'];
export const pitches = [0, 40, -40, 90, -90];
export const pitchOf = i => pitches[i < 24 ? Math.floor(i / 8) : i - 21];
export const label = i => i < 24 ? bands[Math.floor(i / 8)] + ' · ' + (i % 8 * 45) + '° · ' +
  ['front', 'front right', 'right', 'back right', 'back', 'back left', 'left', 'front left'][i % 8] :
  ['Straight up', 'Straight down', 'Approach', 'Look back'][i - 24];

// Apply the W3C Z-X-Y orientation to the back camera (-Z), including landscape.
export function pose({ alpha, beta, gamma }) {
  if (![alpha, beta, gamma].every(Number.isFinite)) return null;
  const b = beta * rad, g = gamma * rad;
  const x = -Math.sin(g), y = Math.sin(b) * Math.cos(g), z = -Math.cos(b) * Math.cos(g);
  return { yaw: wrap(Math.atan2(x, y) / rad - alpha), pitch: Math.asin(clamp(z, -1, 1)) / rad };
}
export function aim(p, zero, i) {
  if (!p || zero == null || i >= 26) return null;
  const turn = i >= 24 ? 0 : wrap(i % 8 * 45 - (p.yaw - zero) + 180) - 180;
  const tilt = pitchOf(i) - p.pitch;
  return { turn, tilt, ready: Math.abs(turn) <= 9 && Math.abs(tilt) <= 8 };
}

// Normalised luminance signature and a robust horizontal floor boundary candidate.
// The row needs support across the image. Furniture edges can fool it, so it stays editable.
export function inspect({ data, width: w, height: h }) {
  const lum = new Float32Array(w * h), hash = Array(12 * 8).fill(0), n = hash.slice();
  let total = 0, detail = 0, best = 0, seam = null;
  for (let y = 0; y < h; y++) {
    let score = 0;
    for (let x = 0; x < w; x++) {
      const i = y * w + x, k = Math.floor(y * 8 / h) * 12 + Math.floor(x * 12 / w);
      const l = lum[i] = (data[i*4] + 2 * data[i*4+1] + data[i*4+2]) / 4;
      total += l; hash[k] += l; n[k]++;
      if (x && y) detail += Math.abs(l - lum[i-1]) + Math.abs(l - lum[i-w]);
      if (y > h * .08 && y < h * .93 && y >= 2 && x > w * .1 && x < w * .9)
        score += Math.min(32, Math.abs(l - lum[i-2*w]));
    }
    if (score > best) { best = score; seam = (y - .5) / h; }
  }
  const avg = total / (w*h);
  const warning = avg < 18 ? 'Too dark' : avg > 243 ? 'Too bright' : detail / (w*h) < 2 ? 'Little detail' : '';
  return { warning, hash: hash.map((s,i) => Math.round(s/n[i] - avg)), line: best > w*5 ? seam : null };
}
export function similar(a,b) {
  return a.reduce((sum,v,i) => sum + Math.abs(v - b[i]), 0) / a.length < 3;
}

// A rectilinear view from an equirectangular 2:1 frame. Project through a 72° vertical lens.
export function projectSphere(src, dst, yaw, pitch) {
  const a = yaw*rad, b = pitch*rad, c = Math.cos(b), s = Math.sin(b);
  const { width:w, height:h } = dst, scale = 2 * Math.tan(36*rad) / h;
  for (let j=0; j<h; j++) {
    const y = (h/2 - j - .5)*scale, z = c - y*s, v = s + y*c;
    for (let i=0; i<w; i++) {
      const x = (i + .5 - w/2)*scale;
      const u = ((a + Math.atan2(x,z)) / (2*Math.PI) + 2.5) % 1;
      const t = .5 - Math.atan2(v,Math.hypot(x,z)) / Math.PI;
      const p = 4 * (Math.floor(u*src.width) + Math.min(src.height-1,Math.floor(t*src.height))*src.width);
      const k = 4 * (j*w+i);
      dst.data[k]=src.data[p]; dst.data[k+1]=src.data[p+1]; dst.data[k+2]=src.data[p+2]; dst.data[k+3]=255;
    }
  }
}

// Project floor seams onto a horizontal plane, then scale with a measured room width.
// The camera must stay in one spot during this pass. Absolute camera height cancels.
export function measure(shots, width, fov) {
  const lengths = [16,18,20,22].map(i => {
    const q = shots[i];
    if (!Number.isFinite(q?.line)) return NaN;
    const a = -q.pitch * rad + Math.atan((2*q.line - 1)*Math.tan((q.fov || fov)*rad/2));
    return a > 5*rad && a < 82*rad ? 1/Math.tan(a) : NaN;
  });
  if (!lengths.every(Number.isFinite) || !(width > 0)) return null;
  const [f,r,b,l] = lengths, depth = width*(f+b)/(r+l);
  return { depth, x: l/(l+r), y: f/(f+b) };
}

const round = n => Math.round(n*1000)/1000;
const check = (n, min, max, msg) => { if (!Number.isFinite(n) || n<min || n>max) throw Error(msg); };
export function arrange(rooms) {
  const boxes = [];
  for (const [i,r] of rooms.entries()) {
    check(r.width, 1, 30, 'Enter a measured width from 1 to 30 m.');
    check(r.depth, 1, 30, 'Check the depth or enter a measurement from 1 to 30 m.');
    check(r.height, 2.3, 6, 'Use a ceiling height between 2.3 and 6 m.');
    check(r.offset, -30, 30, 'Use an offset within 30 m.');
    const w = round(r.width+.14), h = round(r.depth+.14), p = boxes[r.parent], side = r.side;
    let x = 0, y = 0, floor = 0, link;
    if (i) {
      if (!p || !Number.isInteger(side) || side < 0 || side > 4) throw Error('Select an earlier room and a connection.');
      x = p.x; y = p.y; floor = p.floor;
      if (side === 4) {
        floor++;
        if (boxes.some(q=>q.floor===floor)) throw Error('Connect to an existing room on that floor.');
        if (floor >= 12) throw Error('This project supports up to 12 floors.');
      } else {
        const vertical = side % 2;
        x += vertical ? (side===1 ? p.w : -w) : r.offset;
        y += vertical ? r.offset : (side===2 ? p.h : -h);
        const lo = Math.max(vertical ? y : x, vertical ? p.y : p.x);
        const hi = Math.min(vertical ? y+h : x+w, vertical ? p.y+p.h : p.x+p.w);
        if (hi-lo < .94) throw Error('These rooms need more shared wall for a doorway. Adjust the offset.');
        link = { vertical, at: [p.y,p.x+p.w,p.y+p.h,p.x][side], lo, hi, type:r.passage?'opening':'door', fraction:.5, size:r.passage?hi-lo-.2:.9 };
      }
    }
    const q = { x:round(x), y:round(y), w,h,floor,link };
    for (const b of boxes.filter(b=>b.floor===floor))
      if (Math.min(b.x+b.w,x+w)-Math.max(b.x,x)>.001 && Math.min(b.y+b.h,y+h)-Math.max(b.y,y)>.001)
        throw Error('Rooms overlap on floor '+(floor+1)+'. Change the connection or offset.');
    boxes.push(q);
  }
  for (const k of ['x','y']) if (Math.max(...boxes.map(q=>q[k]+(k==='x'?q.w:q.h)))-Math.min(...boxes.map(q=>q[k]))>80)
    throw Error('This scan exceeds 80 m. Split it into separate projects.');
  return boxes;
}

// Coalesce collinear wall runs so partial shared walls render only once.
export function buildProject(rooms) {
  if (!rooms.length) throw Error('Capture a room first.');
  const boxes = arrange(rooms), floors = [];
  const ox = Math.min(...boxes.map(q=>q.x)) - 1, oy = Math.min(...boxes.map(q=>q.y)) - 1;
  const X = x => round((x-ox)*50), Y = y => round((y-oy)*50);
  for (let f=0; f<=Math.max(...boxes.map(b=>b.floor)); f++) {
    const plan = emptyPlan(), lines = new Map(), openings = [];
    plan.scaleSet = rooms.filter((_,i)=>boxes[i].floor===f).every(r=>r.estimated!==true||r.checked===true);
    if (f) plan.align = {x:X(0),y:Y(0),bx:X(0),by:Y(0)};
    const key = (vertical, at) => vertical+'_'+round(at);
    let first = true;
    boxes.forEach(({ x,y,w,h,floor,link },i) => {
      if (floor!==f) return;
      const r=rooms[i];
      if (first) { plan.wallHeight=r.height; first=false; }
      plan.rooms.push({ id:newId('r'), x:X(x+w/2), y:Y(y+h/2), type:Object.hasOwn(ROOM_TYPES,r.type)?r.type:'other', name:r.name.replace(/[<>]/g,'').slice(0,40), ...(r.floor?{floor:r.floor}:{}), ...(r.wall?{wall:r.wall}:{}) });
      if (link) openings.push(link);
      for (let side=0;side<4;side++) {
        const vertical=side%2, at=[y,x+w,y+h,x][side], lo=vertical?y:x, hi=lo+(vertical?h:w), k=key(vertical,at);
        if (!lines.has(k)) lines.set(k,[]);
        lines.get(k).push({vertical,at,lo,hi});
        for (const tag of r.tags.filter(t=>t.side===side)) openings.push({vertical,at,lo,hi,...tag});
      }
    });
    for (const [k, parts] of lines) {
      const runs=[];
      for (const p of parts.sort((a,b)=>a.lo-b.lo)) {
        const last=runs.at(-1);
        if (last && p.lo<=last.hi+.001) last.hi=Math.max(last.hi,p.hi);
        else runs.push({...p});
      }
      for (const {vertical,at,lo,hi} of runs) {
        const wall={id:newId('w'),x1:X(vertical?at:lo),y1:Y(vertical?lo:at),x2:X(vertical?at:hi),y2:Y(vertical?hi:at),t:7};
        plan.walls.push(wall);
        for (const o of openings.filter(o=>key(o.vertical,o.at)===k && o.lo>=lo-.001 && o.hi<=hi+.001).sort((a,b)=>Number(!!a.suggested)-Number(!!b.suggested))) {
          const size=Math.min(o.size,o.hi-o.lo-.2);
          const pos=clamp(o.lo+o.fraction*(o.hi-o.lo),o.lo+.1+size/2,o.hi-.1-size/2)-lo;
          const other=plan.openings.find(t=>t.wall===wall.id && Math.abs(t.pos/50-pos)<(t.width/50+size)/2+.03);
          if (other) {
            if (o.suggested || (other.type===o.type && Math.abs(other.pos/50-pos)<.2)) continue;
            throw Error('Two openings overlap. Remove the duplicate or change the room offset.');
          }
          plan.openings.push({ id:newId('o'),wall:wall.id,type:o.type,pos:pos*50,width:size*50,...(o.type==='door'?{hinge:0,side:1}:{}) });
        }
      }
    }
    floors.push({name:'Floor '+(f+1),plan,image:null});
  }
  return {name:'Captured home',floors,scan:{
    rooms:rooms.map((r,i)=>({name:r.name,views:r.shots?.filter(Boolean).length??0,expected:i?28:26,
      measured:r.checked===true,mode:r.mode||'guided'}))
  }};
}
