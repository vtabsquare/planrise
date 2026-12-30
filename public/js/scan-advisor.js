// The capture assistant edits a structured room draft. It never claims
// measurements from a prompt or image unless the user provides them.
import { ROOM_TYPES, FLOORINGS } from './model.js';
import { buildProject,clamp } from './scan.js';

const numeric='(\\d+(?:\\.\\d+)?)',unit='(m(?:eters?|etres?)?|ft|feet|foot|inches?|in|cm|mm|\')?';
const metres=(n,u)=>+n*({cm:.01,mm:.001,in:.0254,inch:.0254,inches:.0254,ft:.3048,feet:.3048,foot:.3048,"'":.3048}[u]||1);
const round=n=>Math.round(n*100)/100;
const roomKinds={
  open:/\b(open[\s-]*(?:plan|kitchen|living)|great\s*room|living[\s,&]+(?:and\s+)?dining)\b/,
  living:/\b(living\s*room|lounge|drawing\s*room|family\s*room|sitting\s*room|tv\s*room|sun\s*room|conservatory|hall)\b/,
  bedroom:/\b(master\s*bed(?:room)?|bed(?:room)?|guest\s*(?:bed)?room|kids?\s*room|nursery|maid'?s?\s*room|servant'?s?\s*room)\b/,
  kitchen:/\b((?:modular|wet|dry)\s*kitchen|kitchen(?:ette)?|scullery)\b/,
  bathroom:/\b(bath(?:room)?|en[\s-]*suite|toilet|washroom|restroom|wc|powder\s*room|cloakroom|shower\s*room|wet\s*room)\b/,
  dining:/\b(dining(?:\s*(?:room|area))?|breakfast\s*(?:nook|area))\b/,
  office:/\b((?:home\s*)?office|study(?:\s*room)?|library|work\s*(?:space|room)|studio|craft\s*room|hobby\s*room)\b/,
  hallway:/\b(corridor|hallway|passage(?:way)?|foyer|lobby|entry(?:way)?|mud\s*room|landing|vestibule)\b/,
  garage:/\b(garage|parking|car\s*(?:port|park|porch)|workshop|shed)\b/,
  storage:/\b(stor(?:age|e\s*room)|(?:walk[\s-]*in\s*)?(?:closet|wardrobe)|dressing\s*(?:room|area)|utility(?:\s*room)?|laundry(?:\s*room)?|pantry|larder|cellar|loft|attic)\b/,
  outdoor:/\b(balcony|patio|(?:roof\s*)?terrace|rooftop|deck|porch|verandah?|sit[\s-]*out|portico|court\s*yard|garden|gazebo)\b/,
};
const sideOf=t=>/\b(front|north)\b/.test(t)?0:/\b(right|east)\b/.test(t)?1:/\b(back|rear|south)\b/.test(t)?2:/\b(left|west)\b/.test(t)?3:null;
export function localAdvice(input,r){
  const text=input.toLowerCase().replace(/[’′]/g,"'").replace(/\bmetres?\b|\bmeters?\b/g,'m');
  const patch={},notes=[],changes=[];
  let m=new RegExp(numeric+'\\s*'+unit+'\\s*(?:x|×|by)\\s*'+numeric+'\\s*'+unit,'i').exec(text);
  if(m){patch.width=round(metres(m[1],m[2]||m[4]));patch.depth=round(metres(m[3],m[4]||m[2]));changes.push('width and depth');}
  for(const [field,word] of [['width','(?:width|wide)'],['depth','(?:depth|length|long)'],['height','(?:ceiling(?: height)?|wall height|height)']]){
    const a=new RegExp('\\b'+word+'\\s*(?:is|to|of|=|:)??\\s*'+numeric+'\\s*'+unit).exec(text);
    if(a){patch[field]=round(metres(a[1],a[2]));changes.push(field);}
  }
  for(const [kind,re] of Object.entries(roomKinds))if(re.test(text)){patch.type=kind;patch.name=ROOM_TYPES[kind];changes.push('room type');break;}
  const renamed=/\b(?:rename|name|call) (?:this |the )?room (?:to |as )?["']?([^,;."]{1,40})/.exec(input);
  if(renamed){patch.name=renamed[1].trim().replace(/["']$/,'');changes.push('room name');}
  for(const f of Object.keys(FLOORINGS))if(new RegExp('\\b'+f+'\\b').test(text)&&/floor|flooring/.test(text)){patch.floor=f;changes.push('floor finish');break;}
  const palette={white:'#f4f1e9',ivory:'#f1ece2',beige:'#e6d5bd',grey:'#dedfe0',gray:'#dedfe0',green:'#c3d1bd',sage:'#bbcdbb',blue:'#cadbe7',cream:'#f2e5cc'};
  for(const [name,c] of Object.entries(palette))if(new RegExp('\\b'+name+'\\b').test(text)&&/wall|paint/.test(text)){patch.wall=c;changes.push('wall finish');break;}
  let tags=r.tags.map(t=>({...t})),touched=false;
  for(const part of text.split(/[,;]|\band\b/)){
    const kind=/\bwindows?\b/.test(part)?'window':/\bdoors?\b/.test(part)?'door':/\b(arch|opening|passage)\b/.test(part)?'opening':null;
    if(!kind)continue;
    // A side followed by "wall" is preferred; e.g. back wall towards the left.
    const wall=/\b(front|right|back|rear|left|north|east|south|west)\s+wall\b/.exec(part);
    const side=sideOf(wall?wall[1]:part);
    if(/\b(remove|delete|no)\b/.test(part)){
      const old=tags.length;tags=tags.filter(t=>t.type!==kind||(side!==null&&t.side!==side));if(tags.length!==old){touched=true;changes.push('removed '+kind);}continue;
    }
    if(!/\b(add|put|place|move|set|make|has|have|with|change)\b/.test(part)&&side===null)continue;
    if(side===null){notes.push('Specify which wall for the '+kind+'.');continue;}
    let fraction=/\b(towards|near|on) (?:the )?left\b/.test(part)?.2:/\b(towards|near|on) (?:the )?right\b/.test(part)?.8:.5;
    // Positions refer to the floor plan, along the wall in increasing coordinates.
    const width=new RegExp(numeric+'\\s*'+unit+'\\s*(?:wide|width)').exec(part);
    const length=width?round(metres(width[1],width[2])):kind==='door'?.9:1.2;
    const old=tags.find(t=>t.type===kind&&t.side===side&&(t.suggested||Math.abs(t.fraction-fraction)<.3));
    if(old){old.fraction=fraction;old.size=length;delete old.suggested;}else tags.push({type:kind,side,fraction,size:length});
    touched=true;changes.push(kind+' on '+['front','right','back','left'][side]+' wall');
  }
  if(touched)patch.tags=tags;
  if(/\b(sofa|bed|desk|furniture|wardrobe|table|modern|minimalist)\b/.test(text))notes.push('Use the studio Assistant after opening the plan to arrange furniture or request interior design changes.');
  return {patch,reply:changes.length?'Updated '+[...new Set(changes)].join(', ')+'. '+notes.join(' '):notes.join(' ')||'Try “living room 5 x 4 m, ceiling 2.7 m, add a window on front wall” or “make walls sage green and floor oak”.'};
}
export function validatedAdvice(r,patch,{vision=false}={}){
  if(!patch||typeof patch!=='object'||Array.isArray(patch))throw Error('The assistant returned no usable changes.');
  const next={...r,tags:r.tags.map(t=>({...t}))};
  const dim=(key,min,max)=>{
    if(!vision&&patch[key]!=null){
      const v=Number(patch[key]);if(!Number.isFinite(v)||v<min||v>max)throw Error('Check '+key+' in metres.');next[key]=round(v);next.manual=true;
    }
  };
  dim('width',1,30);dim('depth',1,30);dim('height',2.3,6);
  if(typeof patch.name==='string'&&patch.name.trim())next.name=patch.name.replace(/[<>\x00-\x1f]/g,'').trim().slice(0,40)||r.name;
  if(Object.hasOwn(ROOM_TYPES,patch.type)&&patch.type!=='void')next.type=patch.type;
  if(Object.hasOwn(FLOORINGS,patch.floor))next.floor=patch.floor;
  if(typeof patch.wall==='string'&&/^#[a-f\d]{6}$/i.test(patch.wall))next.wall=patch.wall;
  if(Array.isArray(patch.tags)){
    if(patch.tags.length>30)throw Error('Too many suggested openings.');
    const normalized=patch.tags.map(t=>{
      if(!t||!['window','door','opening'].includes(t.type)||!Number.isInteger(t.side)||t.side<0||t.side>3||!Number.isFinite(t.fraction)||!Number.isFinite(t.size)||t.size<.45||t.size>6)throw Error('An opening has an invalid size or position.');
      return {type:t.type,side:t.side,fraction:clamp(t.fraction,0,1),size:t.size,...(vision||t.suggested?{suggested:true}:{})};
    });
    next.tags=vision?[...next.tags.filter(t=>!t.suggested),...normalized]:normalized;
  }
  // Dimensions from a request are reported as user-provided estimates until checked.
  next.checked=false;
  return next;
}

