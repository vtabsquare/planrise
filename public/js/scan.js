// All image work stays on the device. Directions are relative to the first wall.
import { stack, stairFault } from './building.js';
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

// The flights of a staircase in a space of this width and length, going up towards y = 0. `up` tells which way a flight climbs.
function stairFlights(shape, width, length) {
  const long = Math.min(2.6,length); if (length<1.3 || width<.75) return null;
  if (shape==='u') {
    const all = Math.min(1.9,width*.72), one = (all-.08)/2; if (width<1.55) return null;
    const top = one*.85, run = Math.max(1,long-top);
    return [{ x1: 0, x2: one, y1: top, y2: top+run, along: 1, up: -1 },{ x1: one+.08, x2: all, y1: top, y2: top+run, along: 1, up: 1 }];
  }
  if (shape==='l') {
    const one = Math.min(.9,Math.max(.7,Math.min(width,length)*.36)); if (width<one+1.1 || length<one+1.1) return null;
    return [{ x1: 0, x2: one, y1: one, y2: one+Math.min(2.2,length-one), along: 1, up: -1 },{ x1: one, x2: one+Math.min(2,width-one-.1), y1: 0, y2: one, along: 0, up: 1 }];
  }
  return [{ x1: 0, x2: Math.min(.95,Math.max(.75,width*.42)), y1: 0, y2: long, along: 1, up: -1 }];
}

// Rotates one upper floor's rooms by `rot` clockwise 90° turns (swapping width/depth on odd turns)
// so a floor filmed without a shared compass lines up with Floor 1 instead of hanging perpendicularly.
function rotateFloor(rooms, indices, rot) {
  if (!rot) return rooms;
  const set = new Set(indices);
  return rooms.map((r, i) => {
    if (!set.has(i)) return r;
    let { side, offset = 0, width, depth } = r;
    let tags = (r.tags || []).map((t) => ({ ...t }));
    for (let step = 0; step < rot; step++) {
      if (side < 4) {
        offset = side % 2 ? -offset : offset;
        side = (side + 1) % 4;
      }
      [width, depth] = [depth, width];
      tags = tags.map((t) => (t.side < 4 ? { ...t, fraction: t.side % 2 ? 1 - t.fraction : t.fraction, side: (t.side + 1) % 4 } : t));
    }
    return { ...r, side, offset, width, depth, tags };
  });
}

function alignUpperFloors(rawRooms) {
  let rooms = rawRooms, boxes = arrange(rooms);
  const maxFloor = Math.max(...boxes.map((b) => b.floor));
  if (maxFloor < 1) return { rooms, boxes };
  const area = (q) => Math.max(0, q.x2 - q.x1) * Math.max(0, q.y2 - q.y1);
  const hitArea = (a, b) => Math.max(0, Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1)) * Math.max(0, Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1));
  const rectOf = (b) => ({ x1: b.x, y1: b.y, x2: b.x + b.w, y2: b.y + b.h });
  const boxOf = (list) => ({
    x1: Math.min(...list.map((b) => b.x)), y1: Math.min(...list.map((b) => b.y)),
    x2: Math.max(...list.map((b) => b.x + b.w)), y2: Math.max(...list.map((b) => b.y + b.h)),
  });
  const f0 = boxes.filter((b) => b.floor === 0), f0Rects = f0.map(rectOf), b0 = boxOf(f0);
  const scoreFor = (candBoxes, indices, entryIdx) => {
    const ff = indices.map((i) => candBoxes[i]), bf = boxOf(ff);
    const overX = bf.x1 < b0.x1 - 0.05 || bf.x2 > b0.x2 + 0.05;
    const overY = bf.y1 < b0.y1 - 0.05 || bf.y2 > b0.y2 + 0.05;
    const dx = overX ? (b0.x1 + b0.x2) / 2 - (bf.x1 + bf.x2) / 2 : 0;
    const dy = overY ? (b0.y1 + b0.y2) / 2 - (bf.y1 + bf.y2) / 2 : 0;
    const shifted = (b) => ({ x1: b.x + dx, y1: b.y + dy, x2: b.x + b.w + dx, y2: b.y + b.h + dy });
    let bboxOver = 0, roomOver = 0;
    for (const b of ff) {
      const p = shifted(b), a = area(p);
      bboxOver += Math.max(0, a - hitArea(p, b0));
      roomOver += Math.max(0, a - f0Rects.reduce((s, q) => s + hitArea(p, q), 0));
    }
    const upStair = shifted(candBoxes[entryIdx]), lowStair = rectOf(candBoxes[rooms[entryIdx].parent]);
    const stairOverlap = hitArea(upStair, lowStair);
    const stairMiss = Math.max(0, area(upStair) - stairOverlap);
    const stairTarget = Math.min(area(upStair), area(lowStair));
    return { bboxOver: round(bboxOver), stairMiss: round(stairMiss), stairOverlap: round(stairOverlap), stairTarget: round(stairTarget), roomOver: round(roomOver) };
  };
  for (let f = 1; f <= maxFloor; f++) {
    const indices = boxes.map((b, i) => (b.floor === f ? i : -1)).filter((i) => i >= 0);
    const entryIdx = indices.find((i) => rooms[i].side === 4);
    if (entryIdx === undefined) continue;
    const stairLinked = Boolean(rooms[entryIdx].hasStairs || rooms[rooms[entryIdx].parent]?.hasStairs);
    const allChecked = indices.every((i) => rooms[i].checked === true);
    if (!stairLinked || allChecked) continue;
    const base = scoreFor(boxes, indices, entryIdx);
    // Keep the original orientation when it already fits inside Floor 1 with strong stair overlap.
    if (base.bboxOver <= 0.05 && base.stairOverlap >= base.stairTarget * 0.5) continue;
    let best = { rot: 0, score: base, rooms, boxes };
    for (const rot of [1, 2, 3]) {
      const candRooms = rotateFloor(rooms, indices, rot);
      let candBoxes;
      try { candBoxes = arrange(candRooms); } catch { continue; }
      const score = scoreFor(candBoxes, indices, entryIdx);
      const better = score.bboxOver < best.score.bboxOver - 0.05
        || (Math.abs(score.bboxOver - best.score.bboxOver) <= 0.05 && (
          score.stairMiss < best.score.stairMiss - 0.05
          || (Math.abs(score.stairMiss - best.score.stairMiss) <= 0.05 && score.roomOver < best.score.roomOver - 0.05)
        ));
      if (better) best = { rot, score, rooms: candRooms, boxes: candBoxes };
    }
    rooms = best.rooms; boxes = best.boxes;
  }
  return { rooms, boxes };
}

// Coalesce collinear wall runs so partial shared walls render only once.
export function buildProject(rawRooms) {
  if (!rawRooms.length) throw Error('Capture a room first.');
  const { rooms, boxes } = alignUpperFloors(rawRooms), floors = [];
  const ox = Math.min(...boxes.map(q=>q.x)) - 1, oy = Math.min(...boxes.map(q=>q.y)) - 1;
  const X = x => round((x-ox)*50), Y = y => round((y-oy)*50);
  for (let f=0; f<=Math.max(...boxes.map(b=>b.floor)); f++) {
    const plan = emptyPlan(), lines = new Map(), openings = [];
    plan.scaleSet = rooms.filter((_,i)=>boxes[i].floor===f).every(r=>r.estimated!==true||r.checked===true);
    if (f) {
      const f0 = boxes.filter((b) => b.floor === 0), ff = boxes.filter((b) => b.floor === f);
      const boxOf = (list) => ({
        x1: Math.min(...list.map((b) => b.x)), y1: Math.min(...list.map((b) => b.y)),
        x2: Math.max(...list.map((b) => b.x + b.w)), y2: Math.max(...list.map((b) => b.y + b.h)),
      });
      const b0 = boxOf(f0), bf = boxOf(ff);
      const overX = bf.x1 < b0.x1 - 0.05 || bf.x2 > b0.x2 + 0.05;
      const overY = bf.y1 < b0.y1 - 0.05 || bf.y2 > b0.y2 + 0.05;
      // Align X and Y independently: keep shared outer walls flush when one axis already fits,
      // and center only the overhanging axis so upper-floor rooms never float in mid-air.
      plan.align = {
        x: X(overX ? (bf.x1 + bf.x2) / 2 : 0),
        y: Y(overY ? (bf.y1 + bf.y2) / 2 : 0),
        bx: X(overX ? (b0.x1 + b0.x2) / 2 : 0),
        by: Y(overY ? (b0.y1 + b0.y2) / 2 : 0),
      };
    }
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
  // A staircase wherever the video showed one: from the room below into the room above that is connected with "floor above".
  // Homes scanned room by room have no such mark and stay as they are.
  const shiftOf = (f) => { const l = floors[f].plan.align; return l ? { x: (l.bx-l.x)/50, y: (l.by-l.y)/50 } : { x: 0, y: 0 }; };
  // A lower staircase is drawn on the floor above as well, marked `down`, so that both plans show it. The 3D home has it once.
  const above = (stairs, f) => {
    const al = floors[f].plan.align ?? { x: 0, y: 0, bx: 0, by: 0 }, dx = al.x-al.bx, dy = al.y-al.by, was = floors[f-1].plan.align, ax = was ? was.bx-was.x : 0, ay = was ? was.by-was.y : 0;
    return stairs.map((v) => ({ ...v, id: newId('s'), down: true, x1: round(v.x1+ax+dx), y1: round(v.y1+ay+dy), x2: round(v.x2+ax+dx), y2: round(v.y2+ay+dy), start: { x: round(v.start.x+ax+dx), y: round(v.start.y+ay+dy) } }));
  };
  const hit = (p, q) => Math.min(p.x2,q.x2)-Math.max(p.x1,q.x1)>.02 && Math.min(p.y2,q.y2)-Math.max(p.y1,q.y1)>.02;
  // The floor in front of the end (1) or the start (-1) of a flight.
  const beyond = (q, way) => { const d = q.up*way>0; return q.along ? { x1: q.x1, x2: q.x2, y1: d ? q.y2 : q.y1-.65, y2: d ? q.y2+.65 : q.y1 } : { y1: q.y1, y2: q.y2, x1: d ? q.x2 : q.x1-.65, x2: d ? q.x2+.65 : q.x1 }; };
  boxes.forEach((b,i) => {
    if (!i || rooms[i].side!==4) return;
    const p = rooms[i].parent, low = boxes[p];
    if (!rooms[p].hasStairs && !rooms[i].hasStairs) return;
    const a = shiftOf(low.floor), c = shiftOf(b.floor), dx = c.x-a.x, dy = c.y-a.y, gap = .29;
    const under = { x1: low.x+gap, y1: low.y+gap, x2: low.x+low.w-gap, y2: low.y+low.h-gap };
    const both = { x1: Math.max(under.x1,b.x+dx+gap), y1: Math.max(under.y1,b.y+dy+gap), x2: Math.min(under.x2,b.x+dx+b.w-gap), y2: Math.min(under.y2,b.y+dy+b.h-gap) };
    // Nobody can use a door with stairs in front of it, on either floor.
    const doors = boxes.flatMap((q) => !q.link || ![low.floor,b.floor].includes(q.floor) ? [] : [q]).map((q) => {
      const l = q.link, u = q.floor===b.floor, mid = (l.lo+l.hi)/2+(u ? (l.vertical ? dy : dx) : 0), at = l.at+(u ? (l.vertical ? dx : dy) : 0);
      return l.vertical ? { x1: at-.8, x2: at+.8, y1: mid-.5, y2: mid+.5 } : { x1: mid-.5, x2: mid+.5, y1: at-.8, y2: at+.8 };
    });
    const plan = floors[low.floor].plan, wanted = [rooms[p].stairShape,rooms[i].stairShape].find((v) => ['straight','l','u'].includes(v)) ?? 'straight';
    const taken = plan.stairs.map((v) => ({ x1: v.x1/50+ox-.3, x2: v.x2/50+ox+.3, y1: v.y1/50+oy-.3, y2: v.y2/50+oy+.3 })); // the stairs that arrive here
    const lower = { x1: low.x+.07, y1: low.y+.07, x2: low.x+low.w-.07, y2: low.y+low.h-.07 }, upper = { x1: b.x+dx+.07, y1: b.y+dy+.07, x2: b.x+dx+b.w-.07, y2: b.y+dy+b.h-.07 };
    const inside = (q, r) => q.x1>r.x1-.01 && q.x2<r.x2+.01 && q.y1>r.y1-.01 && q.y2<r.y2+.01, found = [];
    for (const shape of new Set([wanted,'straight'])) for (const area of [both,under]) {
      const w = area.x2-area.x1, h = area.y2-area.y1;
      for (const along of h>=w ? [1,0] : [0,1]) for (const free of [.5,0]) for (const flip of [0,1]) for (const right of [0,1]) for (const end of [0,1]) {
        const W = along ? w : h, H = along ? h : w, flights = stairFlights(shape, W, H-2*free); if (!flights) continue;
        const long = Math.max(...flights.map((q) => q.y2));
        const set = flights.map((q) => {
          let { x1,x2,y1,y2,up } = q, way = q.along;
          if (right) { [x1,x2] = [W-x2,W-x1]; if (!way) up = -up; }
          const y0 = end ? H-free-long : free; [y1,y2] = [y1+y0,y2+y0];
          if (flip) { [y1,y2] = [2*y0+long-y2,2*y0+long-y1]; if (way) up = -up; }
          if (!along) { [x1,x2,y1,y2] = [y1,y2,x1,x2]; way = 1-way; }
          return { x1: x1+area.x1, x2: x2+area.x1, y1: y1+area.y1, y2: y2+area.y1, along: way, up };
        });
        const first = beyond(set[0],-1), last = beyond(set.at(-1),1);
        const cost = (inside(last,upper) ? 0 : 20)+(inside(first,lower) ? 0 : 20)+doors.filter((t) => set.some((v) => hit(v,t))).length*2+taken.filter((t) => [...set,first].some((v) => hit(v,t))).length*6+(shape===wanted ? 0 : 5);
        found.push({ cost, set });
      }
    }
    // The likely places are tried in the finished building, best first, until people can walk up.
    let best = null;
    for (const { set } of found.sort((p,q) => p.cost-q.cost).slice(0,10)) {
      const q = set[0], start = { x: X(q.along ? (q.x1+q.x2)/2 : q.up>0 ? q.x1 : q.x2), y: Y(q.along ? (q.up>0 ? q.y1 : q.y2) : (q.y1+q.y2)/2) };
      const stairs = set.map((v) => ({ id: newId('s'), x1: X(v.x1), y1: Y(v.y1), x2: X(v.x2), y2: Y(v.y2), along: v.along, steps: Math.max(5,Math.min(18,Math.round((v.along ? v.y2-v.y1 : v.x2-v.x1)/.25))), start }));
      best ??= stairs; const plans = floors.slice(0,b.floor+1).map((v) => v.plan);
      plans[low.floor] = { ...plan, stairs: [...plan.stairs,...stairs] }; plans[b.floor] = { ...plans[b.floor], stairs: above(stairs,b.floor) };
      if (!stairFault(stack(plans),low.floor)) { best = stairs; break; }
    }
    if (best) { plan.stairs.push(...best); floors[b.floor].plan.stairs.push(...above(best,b.floor)); }
  });
  return {name:'Captured home',floors,scan:{
    rooms:rooms.map((r,i)=>({name:r.name,views:r.shots?.filter(Boolean).length??0,expected:i?28:26,
      measured:r.checked===true,mode:r.mode||'guided'}))
  }};
}
