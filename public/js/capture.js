import { ROOM_TYPES } from './model.js';
import { findGuidedPasses, floorDistances, rectifyWall, rectifyPhoneWall, openingCandidates, estimateDraft } from './scan-auto.js';
import { localAdvice, validatedAdvice } from './scan-advisor.js';
import { aim, pose, inspect, similar, measure, arrange, buildProject, projectSphere, clamp, label, bands, sides, pitchOf } from './scan.js';

const escape = text => String(text).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const btn = (id, text, primary=false) => '<button type="button" id="sc-'+id+'" class="'+(primary?'primary':'')+'">'+text+'</button>';
const options = (list, current) => list.map((t,i)=>'<option value="'+i+'" '+(+current===i?'selected':'')+'>'+escape(t)+'</option>').join('');
const num = (id,title,value,min,max) => '<label>'+title+'<input id="sc-'+id+'" type="number" inputmode="decimal" step="any" min="'+min+'" max="'+max+'" value="'+value+'"></label>';
const makeCanvas = (w,h) => Object.assign(document.createElement('canvas'),{width:w,height:h});
const fresh = i => ({name:'Room '+(i+1),type:'other',width:'',depth:'',height:2.7,cameraHeight:1.45,fov:58,offset:0,parent:i-1,side:1,shots:[],tags:[],manual:false});
const total = i => i ? 28 : 26;
const count = r => r.shots.filter(Boolean).length;
const missing = (r,i) => Array.from({length:total(i)},(_,k)=>k).find(k=>!r.shots[k]);
const nextFrame = () => new Promise(resolve=>requestAnimationFrame(resolve));

// The video engine: loaded only when the server has it switched on (VIDEO_ENGINE=on). Without it nothing below changes.
let loadedEngine;
const loadEngine=()=>loadedEngine??=Promise.all(['keyframes','pose','geometry','segmenter','transcribe','fusion','scorer','contactSheet','client','clarify'].map(n=>import('./video-engine/'+n+'.js'))).then(l=>Object.assign({},...l)).catch(e=>{loadedEngine=null;throw e;});

export function createCapture(apply, capabilities=()=>({})) {
  const d=document.createElement('dialog');
  d.id='scan'; d.setAttribute('aria-label','Guided 360° capture');
  document.body.append(d);
  const $=id=>d.querySelector('#sc-'+id);
  const click=(id,fn)=>{ $(id).onclick=fn; };
  const warn=msg=>{ if ($('error')) $('error').textContent=msg; };
  let rooms=[], index=0, r, slot, file, fileId=0, url, stream, video, batch, orientation, zero, timer, stable, token=0;
  let recorder, movieURL, capturing=false, sourceTime=0, auto=false, waiting=false;
  const engineOn=()=>Boolean(capabilities().videoEngine);
  let aiCheck=true,hearing=null;
  try{aiCheck=localStorage.getItem('planrise-video-ai')!=='off';}catch{}
  const feet=m=>+(m/.3048).toFixed(1);
  const mayAsk=()=>engineOn()&&capabilities().fix&&aiCheck;
  const aiRow=()=>engineOn()&&capabilities().fix?'<label><input type="checkbox" id="sc-ai" '+(aiCheck?'checked':'')+'> Let AI find the rooms. One sheet of up to 30 small pictures from the video, and its sound if you speak in it, are sent to Google, which may use them to improve its products. The video itself is not sent. Without this the app works on your device only.</label>':'';
  const bindAi=()=>{if($('ai'))$('ai').onchange=e=>{aiCheck=e.target.checked;try{localStorage.setItem('planrise-video-ai',aiCheck?'on':'off');}catch{}};};
  function releaseMovie() {
    if (movieURL) URL.revokeObjectURL(movieURL);
    movieURL=null;
  }
  function stop() {
    token++; batch?.controller?.abort(); if(batch?.restore)batch.restore(); batch=null; capturing=false; waiting=false; auto=false;
    clearInterval(timer); window.removeEventListener('deviceorientation',motion);
    if (recorder?.state==='recording') recorder.stop();
    recorder=null; hearing?.stop(); hearing=null;
    stream?.getTracks().forEach(t=>t.stop()); stream=null;
    if (video) {
      if (url && Number.isFinite(video.currentTime)) sourceTime=video.currentTime;
      video.pause(); video.srcObject=null; video.removeAttribute('src'); video.load(); video=null;
    }
    if (url) URL.revokeObjectURL(url);
    url=null; zero=null; orientation=null;
  }
  let clarifyQueue=[],clarifyMod=null,clarifyDismissed=false,rearrangeHistory=[],rearrangeNote='',rearrangeMoved=-1;
  function close() { stop(); file=null; sourceTime=0; lastLayoutAttempt=null; clarifyQueue=[]; clarifyDismissed=false; rearrangeHistory=[]; rearrangeNote=''; rearrangeMoved=-1; releaseMovie(); d.close(); d.replaceChildren(); }
  d.oncancel=e=>{e.preventDefault();close();};
  window.addEventListener('pagehide',()=>{ if (d.open) close(); });
  document.addEventListener('visibilitychange',()=>{
    if (document.hidden && (stream || batch || waiting)) { stop(); start(); warn('Capture paused. Saved views are still here. Restart the camera or reopen the video.'); }
  });
  function page(title,html) {
    d.innerHTML='<header><div><small>VTAB SPACEWALK &nbsp; / &nbsp; 360° CAPTURE</small><h2>'+title+'</h2></div>'+btn('close','Close')+'</header><div id="sc-error" role="alert"></div>'+html;
    click('close',close); d.scrollTop=0;
  }
  function start() {
    stop();
    page('Build from video',`
      <div class="sc-intro"><div>${engineOn()?`<h3>The whole home in one video</h3>
      <ol><li>Start at the front door. Walk slowly through every room, in one go, for up to 3 minutes. Hold the phone upright at chest height.</li>
      <li>Stop in each room and turn slowly once, so that every wall, door and window is seen. Lights on, doors open.</li>
      <li>Say the room and its size as you enter: “Master bedroom, 10 by 16 feet, on the left of the living room”. The first number goes left to right on the plan, the second top to bottom. A size that you say is used exactly.</li>
      <li>For more floors, film the stairs as you go up, and say “first floor”.</li></ol>
      ${mayAsk()?'':'<p>Without AI the app only splits the video into rooms. Check their names, sizes and connections yourself.</p>'}`:''}<h3>${engineOn()?'Or one room at a time':'One room at a time'}</h3>
      <p>Stand near the centre, face a wall and keep your phone upright at the same height. Use the rear 1× lens and good lighting. Keep the same front direction in every room.</p>
      <ol><li>Turn slowly clockwise, pausing every 45° for walls and corners.</li>
      <li>Repeat angled up and down by 40°. Include ceiling and floor joins. Finish straight up and straight down.</li>
      <li>For connected rooms, film both sides of the doorway or stair landing. Stop moving before using the screen. Capture alcoves and L-shaped spaces as connected sections.</li></ol>
      <p>Use overlapping views. Cover hidden areas from another position as a new section. Stay clear of steps and obstacles.</p></div>
      <div class="sc-card"><h3>Choose a source</h3>
      ${btn('file','Choose a video',true)}${btn('camera','Film with this camera')}
      <input hidden type="file" id="sc-upload" accept="video/*,.mov,.mp4,.webm">
      <ul class="sc-rules"><li>${engineOn()?'One video of the whole home, or one for each room':'One video for each room'}</li><li>MP4, MOV or WebM, up to 3 minutes</li><li>${capabilities().video?'Up to 64 MB to process it on the server, or any size on this device':'Any size: it is read on this device'}</li><li>Good light, slow turns, and no zoom</li></ul>
      ${file?btn('reuse','Continue with this video'):''}
      <p>Use a separate guided clip per room or reuse a 360° clip at a new room position. Choose reliable server processing or private on-device processing. No microphone is requested${engineOn()?', unless you switch on voice cues while filming':''}.</p>
      <p>On-device analysis keeps video and stills in this tab. Reliable server analysis temporarily processes the uploaded clip and deletes it after extraction. Only the resulting project is saved on this device. Record with permission.</p>${aiRow()}</div></div>
      <p>Measure the inside width of each room. Check the estimated depth before building. This is a rectangular layout draft for visualisation.</p>
      <div class="sc-row">${rooms.map((q,i)=>'<button data-room="'+i+'" aria-pressed="'+(i===index)+'">'+escape(q.name)+' · '+count(q)+'/'+total(i)+'</button>').join('')}</div>
      <div class="sc-row">${count(r)?btn('review','Review room',true):''}${rooms.some(count)?btn('tour','View photos'):''}${rooms.length>1?btn('remove','Remove last room'):''}${btn('reset','Clear scan')}</div>`);
    d.querySelectorAll('[data-room]').forEach(b=>b.onclick=()=>{index=+b.dataset.room;r=rooms[index];start();});
    bindAi();
    click('camera',()=>source(true)); click('file',()=>$('upload').click());
    $('upload').onchange=e=>{const f=e.target.files?.[0];if(f&&!f.type.startsWith('video/')&&!/\.(mp4|mov|webm|m4v)$/i.test(f.name))return warn('Choose a video: MP4, MOV or WebM.');if(f){fileId++;file=f;sourceTime=0;source(false,true);}};
    if(file) click('reuse',()=>source(false));
    if($('review')) click('review',review);
    if($('tour')) click('tour',()=>tour(count(r)?index:rooms.findIndex(count),0,start));
    if($('remove')) click('remove',()=>{ if(confirm('Remove the last room and its captured views?')){rooms.pop();index=rooms.length-1;r=rooms[index];start();} });
    click('reset',()=>{ if(confirm('Clear all scan photos and room measurements in this tab? Existing studio projects will stay saved.')){rooms=[];file=null;lastLayoutAttempt=null;clarifyQueue=[];clarifyDismissed=false;rearrangeHistory=[];rearrangeNote='';rearrangeMoved=-1;releaseMovie();launch();} });
  }
  function launch(f,existing=false) {
    if (!rooms.length) { index=0; r=fresh(0); rooms.push(r); }
    if (!d.open) d.showModal();
    if(f){fileId++;file=f;sourceTime=0;source(false,true);}else if(existing&&count(r))review();else start();
  }
  function motion(e) { orientation=pose(e); if(orientation) orientation.time=performance.now(); }
  function currentPose() {return orientation && performance.now()-orientation.time<1200 ? orientation : null;}
  function guide() {
    const p=currentPose(), a=aim(p,zero,slot);
    if (!$('bearing')) return;
    $('bearing').textContent=slot>=26?'Move to the threshold. Capture each side while stationary.':
      !p?'Manual alignment · match the selected direction.':
      !a?'Face the front wall at eye level. Set 0° to enable guidance.':
      a.ready?'On target · hold steady':[(Math.abs(a.turn)>9?('Turn '+(a.turn>0?'right ':'left ')+Math.round(Math.abs(a.turn))+'°'):''),
      (Math.abs(a.tilt)>8?('Tilt '+(a.tilt>0?'up ':'down ')+Math.round(Math.abs(a.tilt))+'°'):'')].filter(Boolean).join(' · ');
    $('bearing').classList.toggle('aligned',!!a?.ready);
    if (!a?.ready || !auto || batch || r.shots[slot] || video.readyState<2) {stable=0;return;}
    if(!stable) stable=performance.now();
    if(performance.now()-stable>650) saveFrame(true);
  }
  function select(i) {slot=i; stable=0;warn('');grid();}
  function grid() {
    $('target').textContent=label(slot);
    $('progress').textContent=count(r)+' / '+total(index)+' saved';
    $('shots').innerHTML=bands.map((b,j)=>'<div class="sc-band"><b>'+b+'</b>'+Array.from({length:8},(_,k)=>cell(8*j+k,k*45+'°')).join('')+'</div>').join('')+
      '<div class="sc-row">'+Array.from({length:total(index)-24},(_,k)=>cell(k+24,label(k+24))).join('')+'</div>';
    function cell(i,text) {
      const q=r.shots[i];
      return '<button data-slot="'+i+'" aria-pressed="'+(i===slot)+'" aria-label="'+label(i)+(q?' saved':' missing')+'" class="'+(q?'done':'')+'">'+(q?(q.warning?'! ':'✓ '):'')+text+'</button>';
    }
    $('shots').querySelectorAll('button').forEach(b=>b.onclick=()=>{
      if(batch)return;
      select(+b.dataset.slot);
      const q=r.shots[slot];
      if(q && url && q.fileId===fileId && q.time!=null) video.currentTime=q.time;
    });
    $('snap').textContent=r.shots[slot]?'Retake this view':'Save view';
    $('finish').disabled=!count(r);
    const q=r.shots[slot];
    $('previous').hidden=!q; if(q) $('previous').src=q.src;
    $('how').textContent=slot>=26?(slot===26?'From the previous room, face the connection.':'From inside this room, face back through the connection.'):
      slot>=24?'From the same position, point the camera '+label(slot).toLowerCase()+'.':
      'Keep the same centre. Match the angle above. '+(slot%2?'Include the corner.':'Face the wall squarely.');
    if(missing(r,index)==null) $('how').textContent='All targets have a view. Check alignment, overlap and flagged frames in review.';
    if(stream) guide();
  }
  async function source(live,automatic=false) {
    stop(); releaseMovie(); const ticket=token; waiting=true;
    const serverOption=!live&&capabilities().video;
    if(serverOption)automatic=false; // request explicit consent before uploading private footage
    slot=missing(r,index)??0;
    page(escape(r.name),`
      <div class="sc-work"><div class="sc-media">
        <div class="sc-row"><strong id="sc-target"></strong><span id="sc-progress"></span></div>
        <div class="sc-lens"><video muted playsinline ${live?'':'controls'}></video><img id="sc-previous" alt="Saved view" hidden></div>
        <div id="sc-bearing">${live?'Starting camera…':'Use playback to find each direction.'}</div>
        <div class="sc-row">${btn('snap','Save view',true)}${btn('finish','Review room')}${btn('back','Sources')}</div>
        <p id="sc-how"></p>
      </div><div class="sc-control">
        ${!live?`<div class="sc-row">${serverOption?btn('serverAnalyze','Process video on server',true):''}${btn('analyse',serverOption?'Analyze on this device':'Analyze video and build draft',!serverOption)}<select id="sc-kind" aria-label="Video format"><option value="auto">Auto detect format</option><option value="sphere">Stitched 360°</option><option value="phone">Guided phone turns</option></select></div><p id="sc-reading" aria-live="polite">${serverOption?'Recommended: server processing extracts frames even if browser playback fails. The clip is temporarily uploaded to SpaceWalk and deleted after analysis (up to 64 MiB, 3 minutes per room). Choose on-device for private footage'+(engineOn()?', and for one video of the whole home':'')+'.':''}</p>`:''}
        <div id="sc-shots"></div>
        ${live?`<div class="sc-row">${btn('zero','Set front 0°')}<label><input type="checkbox" id="sc-auto"> Auto-save on target</label></div>
        <p>Face the first wall to set the reference. If motion access is unavailable, select and save each angle manually. Repeat after a camera restart.</p>
        ${engineOn()?'<label><input type="checkbox" id="sc-voice"> Use voice narration cues (optional)</label><p id="sc-heard" role="status">Say things like “living room, 5 by 4 metres, window on the front wall”. This uses the microphone, and your browser may send the sound to its maker to turn it into text.</p>':''}
        <div class="sc-row">${window.MediaRecorder?btn('record','Record silent clip'):''}<a id="sc-download" hidden>Save clip</a></div><p>Saving views works without recording. Optional clips stop after 3 minutes. Save before leaving this screen.</p>`:
        `<details open><summary>Extract a 360° sweep</summary><p>For one constant-speed revolution, mark its start and end in the player. Begin facing the front. Check all eight results and retake uneven turns.</p>
        <div class="sc-row"><select aria-label="Pass" id="sc-band">${options(bands,0)}</select><label><input type="checkbox" id="sc-reverse"> Turned left</label></div>
        <div class="sc-fields">${num('in','Start (s)',0,0,99999)}${num('out','End (s)','',0,99999)}</div>
        <div class="sc-row">${btn('from','Set start')}${btn('to','Set end')}${btn('sweep','Extract 8 views')}</div></details>
        <details><summary>Stitched 360° camera video</summary><p>For a level 2:1 equirectangular clip only. Pause near the centre of a room. Choose the front wall at the same bearing in each room.</p><label>Front direction <input type="range" id="sc-heading" min="-180" max="180" value="0"></label><canvas id="sc-viewport" width="320" height="240" hidden></canvas>${btn('sphere','Extract all 26 angles')}</details>
        <div class="sc-row">${btn('cancel','Cancel extraction')}<span id="sc-status" role="status"></span></div>`}
      </div></div>`);
    video=d.querySelector('video');video.muted=true;video.playsInline=true;
    click('back',start);click('finish',()=>{if(!batch)review();});click('snap',()=>saveFrame(false));
    grid(); $('snap').disabled=true;
    const ready=()=>{
      if(ticket!==token||!video||video.readyState<2||video.seeking)return;
      waiting=false;if(!batch)$('snap').disabled=false;
      if(automatic&&!live){
        // loadeddata may fire while the browser is still completing its initial seek.
        setTimeout(()=>{if(ticket===token&&automatic&&video?.readyState>=2&&!video.seeking){automatic=false;autoRead();}},80);
      }
    };
    video.onloadeddata=video.oncanplay=ready;
    video.onerror=()=>{ if(ticket===token){waiting=false;if(serverOption){warn('Browser playback is unavailable. Use Process video on server.');}else{start();warn('Could not decode this video. Try an H.264 MP4 or the rear camera.');}} };
    try {
      if(live) {
        const sensor=window.DeviceOrientationEvent;
        try { if(sensor?.requestPermission) sensor.requestPermission().catch(()=>{}); } catch { /* manual alignment */ }
        if(!navigator.mediaDevices?.getUserMedia) throw Error('unavailable');
        const s=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720}}});
        if(ticket!==token){s.getTracks().forEach(t=>t.stop());return;}
        stream=s; video.srcObject=s;
        s.getVideoTracks()[0].onended=()=>{if(ticket===token){start();warn('Camera disconnected. Saved views are kept.');}};
        await video.play(); if(ticket!==token)return;
        window.addEventListener('deviceorientation',motion);
        timer=setInterval(guide,150);
        click('zero',()=>{const p=currentPose(); if(!p || Math.abs(p.pitch)>12)return warn('Hold the phone level and allow motion access, or use manual capture.');zero=p.yaw;warn('');guide();});
        $('auto').onchange=e=>{auto=e.target.checked;stable=0;};
        if($('record')) click('record',()=>record(ticket));
        if($('voice'))$('voice').onchange=e=>listen(e.target,ticket);
      } else {
        $('cancel').hidden=true;
        const v=video; url=URL.createObjectURL(file);
        v.onloadedmetadata=()=>{if(ticket!==token)return;if(sourceTime>.05&&sourceTime<v.duration)v.currentTime=sourceTime;if(Number.isFinite(v.duration))$('out').value=+v.duration.toFixed(3);};
        v.src=url;
        const angle=$('heading'), viewport=$('viewport');
        const preview=()=>{
          if(ticket!==token || v.readyState<2 || Math.abs(v.videoWidth/v.videoHeight-2)>.06 || !angle.closest('details').open)return;
          const c=makeCanvas(960,480).getContext('2d',{willReadFrequently:true});c.drawImage(v,0,0,960,480);
          const ctx=viewport.getContext('2d',{willReadFrequently:true}), frame=ctx.createImageData(320,240);
          projectSphere(c.getImageData(0,0,960,480),frame,+angle.value,0);
          ctx.putImageData(frame,0,0);viewport.hidden=false;
        };
        angle.oninput=()=>{v.pause();preview();};
        angle.closest('details').ontoggle=preview;
        v.onseeked=()=>{ready();preview();};v.onpause=preview;
        click('from',()=>{$('in').value=v.currentTime.toFixed(3);});click('to',()=>{$('out').value=v.currentTime.toFixed(3);});
        click('sweep',()=>extract(false));click('sphere',()=>extract(true));click('cancel',()=>{if(batch){batch.cancelled=true;batch.controller?.abort();}});
        click('analyse',()=>autoRead());if(serverOption)click('serverAnalyze',()=>autoRead(true));
      }
    }catch(e){ if(ticket===token){start();warn('Camera unavailable. Check browser permission or choose a video.');} }
  }
  // Voice is off until the user switches it on, and stops with the camera.
  async function listen(box,ticket){
    hearing?.stop();hearing=null;if(!box.checked)return;
    const room=r,note=$('heard');let e;try{e=await loadEngine();}catch{box.checked=false;return;}
    if(ticket!==token||!box.checked)return;
    const live=e.createLiveTranscriber({onSegment:s=>{(room.voice??=[]).push(s);room.fused=false;if(note.isConnected)note.textContent='Heard: “'+s.text+'”';},onEnd:()=>{box.checked=false;hearing=null;if(note.isConnected)note.textContent='The browser stopped listening. You can type the same words after the video, under Architect assistant.';}});
    if(!live.supported){box.checked=false;note.textContent='This browser cannot turn speech into text. You can type the same words later, under Architect assistant.';return;}
    hearing=live;live.start();
  }
  // Another look at the views by the engine: lines of floor and ceiling, doubtful openings, and how sure all this is.
  async function engineRead(e,room,turn,alive){
    const images=await Promise.all(Array.from({length:26},(_,i)=>room.shots[i]?pixelsOfShot(room.shots[i]):null));if(!alive())return;
    const out=await e.analyzeInWorker({images,shots:room.shots.slice(0,26).map(q=>q&&{line:q.line,pitch:q.pitch,fov:q.fov}),cameraHeight:room.cameraHeight,height:room.height,fov:room.fov,aligned:room.mode!=='unaligned'});if(!alive())return;
    out.quality.forEach((q,i)=>{if(q&&room.shots[i])room.shots[i].quality=q;});
    for(const [i,line] of Object.entries(out.lines))if(room.shots[i])room.shots[i].line=line;
    // A panorama always shows the full turn.
    room.engine={geometry:out.geometry,openings:out.openings,walls:out.walls,pose:room.mode==='panorama'?{loopClosed:true,confidence:1}:turn};
    return out;
  }
  async function hear(room){
    if(!room.voice?.length||room.fused)return;const e=await loadEngine();
    const {draft,used,voiceSummary}=e.fuseTranscriptWithRoom(room,room.voice,null,localAdvice);room.fused=true;room.voiceSummary=voiceSummary;if(!used)return;
    const next={type:draft.type,name:draft.name,floor:draft.floor,wall:draft.wall,tags:draft.tags,width:draft.width,depth:draft.depth,height:draft.height};
    for(const k of Object.keys(next))if(next[k]===undefined||next[k]==='')delete next[k];
    Object.assign(room,validatedAdvice(room,next));
  }
  // Only for a room that the app is unsure of, and beside the finished draft: nothing waits for it.
  async function askEngine(room){
    if(!room.engine||room.engine.asked||!mayAsk())return;room.engine.asked=true;
    try{
      const e=await loadEngine(),{score,reasons}=e.scoreDraft({shots:room.shots,geometry:room.engine.geometry,openings:room.engine.openings,pose:room.engine.pose,voiceClues:room.voice?.length??0});
      room.engine.score=score;if(score>=(capabilities().videoThreshold??.8))return;
      const loose=room.mode==='unaligned',sheet=e.buildContactSheet(room.engine.walls,{candidates:room.engine.openings,ratio:room.engine.geometry?.source==='default'?0:room.engine.geometry?.ratio??0,names:loose?['VIEW 1','VIEW 2','VIEW 3','VIEW 4']:undefined});
      if(room.engine.note)room.engine.note('AI is checking this room. You can go on.');
      const got=await e.analyzeWithVideoEngine({contactSheet:sheet,meta:{type:room.type,ratio:room.engine.geometry?.ratio,voice:room.voiceSummary,candidates:room.engine.openings.map(({type,side,fraction,conf})=>({type,side,fraction,conf}))}});
      if(room.engine.note)room.engine.note(got.source==='local-fallback'&&!['ai_disabled','admin_disabled'].includes(got.reason)?'AI could not check this room now. The draft was made on this device.':'');
      if(!got.patch)return;const patch={...got.patch};delete patch.width;delete patch.depth;delete patch.height;delete patch.name;
      if(loose&&Array.isArray(patch.tags)){const hasDoor=room.tags.some(t=>t.type==='door');patch.tags=!hasDoor?patch.tags.filter(t=>t.type==='door'&&(t.conf??0)>=.75).slice(0,2):undefined;if(!patch.tags?.length)delete patch.tags;} // keep high-confidence doors when room has none
      if(patch.type&&room.type!=='other')delete patch.type;if(room.floor)delete patch.floor;if(room.wall)delete patch.wall; // what the user chose stays
      room.engine.offer={patch,reply:got.reply??'',reasons};if(d.open&&r===room&&$('layout'))offerBanner();
    }catch(e){console.error(e);room.engine.note?.('');}
  }
  function offerBanner(){
    const g=r.engine,box=$('engine');if(!box)return;box.replaceChildren();
    if(g?.undo){const back=Object.assign(document.createElement('button'),{type:'button',textContent:'Undo',onclick(){Object.assign(r,g.undo);g.undo=null;review();}});box.append('The AI suggestions are in the draft. ',back);return;}
    if(!g?.offer)return;const {patch,reply}=g.offer,l=[];
    if(patch.type)l.push('room type: '+ROOM_TYPES[patch.type].toLowerCase());if(patch.floor)l.push('floor: '+patch.floor);if(patch.wall)l.push('wall colour');if(patch.tags)l.push(patch.tags.length?patch.tags.map(t=>t.type+' on the '+sides[t.side].toLowerCase()+' wall').join(', '):'no doors or windows seen');
    if(!l.length){g.offer=null;return;}
    const p=document.createElement('p');p.textContent='AI looked at this room and suggests '+l.join('; ')+'.'+(reply?' “'+reply+'”':'');
    const button=(text,main,onclick)=>Object.assign(document.createElement('button'),{type:'button',textContent:text,className:main?'primary':'',onclick}),row=document.createElement('div');row.className='sc-row';
    row.append(button('Apply',true,()=>{try{const next=validatedAdvice(r,patch,{vision:true});buildProject(rooms.map(q=>q===r?next:q));const {type,floor,wall,tags,checked}=r;g.undo={type,floor,wall,tags,checked};g.offer=null;Object.assign(r,next);review();}catch(e){g.offer=null;box.textContent='These suggestions do not fit this room, so nothing was changed. '+e.message;}}),button('Dismiss',false,()=>{g.offer=null;offerBanner();}));
    box.append(p,row);
  }
  function record(ticket) {
    if(recorder?.state==='recording'){recorder.stop();return;}
    try {
      releaseMovie();$('download').hidden=true;
      const rec=recorder=new MediaRecorder(stream,{videoBitsPerSecond:2500000}), chunks=[];
      rec.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
      const timeout=setTimeout(()=>{if(rec.state==='recording')rec.stop();},180000);
      rec.onstop=()=>{
        clearTimeout(timeout);if(ticket!==token||rec!==recorder)return;
        $('record').textContent='Record silent clip';
        if(!chunks.length)return warn('No video recorded.');
        movieURL=URL.createObjectURL(new Blob(chunks,{type:rec.mimeType}));
        Object.assign($('download'),{hidden:false,href:movieURL,download:'room-'+(index+1)+(rec.mimeType.includes('mp4')?'.mp4':'.webm')});
      };
      rec.start(1000); $('record').textContent='Stop recording';
    }catch{warn('Clip recording is unavailable. You can still save individual views.');}
  }
  function read(i,sphere=null) {
    if(!sphere&&(!video?.videoWidth||video.readyState<2||video.seeking)) throw Error('Wait for a clear frame to load.');
    const k= Math.min(1,640/Math.max(video?.videoWidth||1,video?.videoHeight||1));
    const c=sphere?makeCanvas(432,324):makeCanvas(Math.round(video.videoWidth*k),Math.round(video.videoHeight*k));
    const ctx=c.getContext('2d',{willReadFrequently:true});
    if(sphere) {
      const rect=ctx.createImageData(c.width,c.height);
      projectSphere(sphere,rect,i%8*45+sphere.heading,pitchOf(i));ctx.putImageData(rect,0,0);
    } else ctx.drawImage(video,0,0,c.width,c.height);
    const t=makeCanvas(120,90).getContext('2d',{willReadFrequently:true});
    t.drawImage(c,0,0,120,90);
    const result=inspect(t.getImageData(0,0,120,90));
    const duplicate=r.shots.findIndex((q,j)=>q && j!==i && similar(q.hash,result.hash));
    if(duplicate!==-1) result.warning='Looks like '+label(duplicate);
    const p=currentPose(), a=aim(p,zero,i);
    if(a && !a.ready) result.warning='Off target';
    return {...result,src:c.toDataURL('image/jpeg',.81),pitch:a?.ready?p.pitch:pitchOf(i),fov:sphere?72:null,
      origin:sphere?'Spherical':a?.ready?'Sensor':'Manual',time:stream?null:video?.currentTime??0,fileId:stream?null:fileId};
  }
  function saveFrame(automatic) {
    if(batch||capturing)return;
    capturing=true;
    try {
      if(url) video.pause();
      const q=read(slot);
      if(q.warning && (automatic || !confirm(q.warning+'. Save and flag for review?'))) {
        if(automatic){auto=false;$('auto').checked=false;}
        return warn(q.warning+'. Adjust the view and try again.');
      }
      r.checked=false;r.shots[slot]=q;
      const next=missing(r,index);
      if(next==null && auto) {auto=false;$('auto').checked=false;}
      select(next??slot);
    } catch(e){warn(e.message);}finally{capturing=false;}
  }
  // Clips that a browser recorded, also the ones saved here, carry no length. Going to the very end makes the browser work it out.
  async function findLength(v) {
    if(v.duration!==Infinity)return;
    await new Promise(done=>{const check=()=>{if(Number.isFinite(v.duration))end();},end=()=>{clearTimeout(late);v.removeEventListener('durationchange',check);done();},late=setTimeout(end,6000);v.addEventListener('durationchange',check);v.currentTime=1e7;});
    await seek(v,0);
  }
  function seek(v,t) {
    if(Math.abs(v.currentTime-t)<.001&&!v.seeking&&v.readyState>=2)return Promise.resolve();
    return new Promise((resolve,reject)=>{
      const done=()=>{clearTimeout(timeout);v.removeEventListener('seeked',done);resolve();};
      const timeout=setTimeout(()=>{v.removeEventListener('seeked',done);reject(Error('Video seek timed out. Try a shorter MP4.'));},9000);
      v.addEventListener('seeked',done);
      try{v.currentTime=t;}catch(e){clearTimeout(timeout);v.removeEventListener('seeked',done);reject(e);}
    });
  }
  async function extract(spherical) {
    if(batch || video.readyState<2 || video.seeking) return warn('Wait for video playback to be ready.');
    const v=video, band=+$('band').value, from=+$('in').value, to=+$('out').value, reverse=$('reverse').checked;
    if(!spherical && (!Number.isFinite(v.duration)||from<0||to-from<1||to>v.duration+.01))return warn('Mark a complete turn within the clip, at least one second long.');
    if(spherical && Math.abs(v.videoWidth/v.videoHeight-2)>.06)return warn('Use a stitched 2:1 panorama, or extract ordinary sweeps instead.');
    const ids=Array.from({length:spherical?26:8},(_,j)=>spherical?j:8*band+(reverse?(8-j)%8:j));
    if(ids.some(i=>r.shots[i])&&!confirm('Replace saved views in this pass?'))return;
    const job=batch={}; v.pause();v.controls=false;warn('');
    $('cancel').hidden=false;$('finish').disabled=true;$('snap').disabled=true;
    let pano,done=0,skipped=0,flagged=0;
    try {
      if(spherical) {
        const w=Math.min(2048,v.videoWidth),h=Math.floor(w/2);
        const c=makeCanvas(w,h).getContext('2d',{willReadFrequently:true});c.drawImage(v,0,0,w,h);pano=c.getImageData(0,0,w,h);
        if(!pano.data[3]&&!pano.data[(w*h/2|0)*4+3])throw Error('No visible frame. Play and pause the video before extracting.');
        pano.heading=+$('heading').value;
        r.pano={src:c.canvas.toDataURL('image/jpeg',.88),heading:pano.heading};
      }
      for(const [j,i] of ids.entries()) {
        if(batch!==job||job.cancelled)break;
        $('status').textContent='Reading '+(j+1)+' / '+ids.length;
        if(!spherical)await seek(v,from+(to-from)*j/8);
        await nextFrame();
        if(batch!==job||job.cancelled)break;
        const q=read(i,pano);
        if(q.warning)flagged++;
        if(!spherical)q.origin='Timed';
        r.checked=false;r.shots[i]=q;done++;
      }
    } catch(e){if(batch===job)warn(e.message);}
    finally {
      if(batch===job) {
        batch=null;v.controls=true;$('cancel').hidden=true;$('snap').disabled=false;
        $('status').textContent=(job.cancelled?'Stopped. ':'')+done+' saved · '+skipped+' skipped · '+flagged+' flagged';
        if(!spherical)$('band').value=Math.min(2,band+1);
        slot=missing(r,index)??0;grid();
      }
    }
  }

  // Some decoders publish seeked before the frame is usable by the 2D canvas.
  // Retry explicit seeks and presentation before treating a frame as unavailable.
  async function visibleFrame(v,t,w=120,h=90) {
    const end=Math.max(0,v.duration-.05);
    const c=makeCanvas(w,h).getContext('2d',{willReadFrequently:true});
    const draw=()=>{
      c.clearRect(0,0,w,h);c.drawImage(v,0,0,w,h);
      const p=c.getImageData(0,0,w,h);
      return p.data[3]||p.data[(Math.floor(w*h/2))*4+3]?p:null;
    };
    await seek(v,Math.min(end,Math.max(.045,t)));
    let frame=draw();if(frame)return frame;
    for(let retry=0;retry<3;retry++){
      await new Promise(resolve=>setTimeout(resolve,35));
      frame=draw();if(frame)return frame;
      await seek(v,Math.min(end,Math.max(.045,t)+(retry+1)*.08));
      frame=draw();if(frame)return frame;
      if(typeof createImageBitmap==='function')try {
        const bitmap=await createImageBitmap(v);c.clearRect(0,0,w,h);c.drawImage(bitmap,0,0,w,h);bitmap.close();
        const p=c.getImageData(0,0,w,h);if(p.data[3]||p.data[Math.floor(w*h/2)*4+3])return p;
      }catch{}
    }
    throw Error('The browser could not access a decoded frame. Use an H.264 MP4 in Chrome or Edge and try again.');
  }
  // Decode a continuous pass where the browser supports frame callbacks.
  // Fill any missed sample positions by seeking, rather than inventing frames.
  async function scanFrames(v,length,step,alive,update) {
    const times=[];for(let t=0;t<length-.04;t+=step)times.push(t);
    const slots=new Array(times.length),errors=new Array(times.length).fill(Infinity),scale=Math.min(1,480/Math.max(v.videoWidth,v.videoHeight)),w=Math.round(v.videoWidth*scale),h=Math.round(v.videoHeight*scale);
    if(typeof v.requestVideoFrameCallback==='function'){
      const rate=v.playbackRate,c=makeCanvas(120,90).getContext('2d',{willReadFrequently:true}),full=makeCanvas(w,h).getContext('2d',{willReadFrequently:true});
      let cb,timeout,done,finished=false;
      const finish=()=>{if(finished)return;finished=true;clearTimeout(timeout);v.pause();if(cb!=null)v.cancelVideoFrameCallback(cb);v.removeEventListener('ended',finish);done?.();};
      try{
        await seek(v,.045);if(!alive())return [];
        await new Promise(resolve=>{
          done=resolve;
          timeout=setTimeout(finish,Math.min(90000,Math.max(10000,length/1.75*1000+7000)));
          v.addEventListener('ended',finish);
          const observe=(_,meta)=>{
            if(finished)return;if(!alive())return finish();
            const t=meta.mediaTime,i=Math.round(t/step);
            if(i>=0&&i<slots.length&&Math.abs(t-times[i])<Math.min(.23,step*.8)&&Math.abs(t-times[i])<errors[i]){
              c.clearRect(0,0,120,90);c.drawImage(v,0,0,120,90);const p=c.getImageData(0,0,120,90);
              if(p.data[3]||p.data[(120*45)*4+3]){full.drawImage(v,0,0,w,h);slots[i]={...inspect(p),time:times[i],actual:t,src:full.canvas.toDataURL('image/jpeg',.82)};errors[i]=Math.abs(t-times[i]);}
            }
            if(i%8===0)update('Reading video · '+Math.min(99,Math.round(t/length*100))+'%');
            cb=v.requestVideoFrameCallback(observe);
          };
          cb=v.requestVideoFrameCallback(observe);
          v.playbackRate=2;v.play().catch(finish);
        });
      }catch{}finally{finish();v.playbackRate=rate;}
    }
    let misses=0;
    const full=makeCanvas(w,h).getContext('2d',{willReadFrequently:true}),small=makeCanvas(120,90).getContext('2d',{willReadFrequently:true});
    for(let i=0;i<times.length;i++){
      if(!alive())return [];
      if(!slots[i]&&misses<3)try{
        const frame=await visibleFrame(v,times[i],w,h);if(!alive())return [];
        full.putImageData(frame,0,0);small.drawImage(full.canvas,0,0,120,90);
        slots[i]={...inspect(small.getImageData(0,0,120,90)),time:times[i],actual:v.currentTime,src:full.canvas.toDataURL('image/jpeg',.82)};misses=0;
      }catch{misses++;}
      if(i%8===0){update('Finding complete turns · '+Math.min(99,Math.round(times[i]/length*100))+'%');await nextFrame();}
    }
    // A missing frame is not evidence of orientation. Preserve actual images,
    // but only attempt loop inference on a sufficiently complete sample.
    const available=slots.filter(Boolean);
    if(available.length<slots.length){
      const present=slots.slice();
      for(let i=0;i<slots.length;i++)if(!slots[i]&&present[i-1]&&present[i+1]){
        slots[i]={...present[i-1],time:times[i],inferred:true};
      }
      if(slots.filter(Boolean).length!==slots.length||slots.filter(x=>x?.inferred).length>slots.length*.1)return available;
    }
    return slots;
  }
  // The right directions and the sharpest frames close to them. Only these are read in full size.
  async function chooseViews(engine,v,samples,passes,requests,alive,update){
    const turns=passes.map((p,k)=>engine.viewsOfTurn(samples,p,r.fov,[0,40,-40][k])),near=t=>samples.reduce((a,s)=>Math.abs(s.time-t)<Math.abs(a.time-t)?s:a);
    const chosen=requests.map(q=>{const [i,t]=q,s=(i<24&&turns[Math.floor(i/8)]?.views[i%8])||near(t);q[1]=s.actual;return s;});
    await engine.readFrames(v,[...new Set(chosen)].sort((a,b)=>a.actual-b.actual),{alive,update});
    if(!passes.length){const parts=engine.segmentWalkthrough(samples,samples.map(s=>engine.detectWallEdges({data:s.small,width:s.width,height:s.height})),r.voice??[]);r.manyRooms=parts.length>1;}else r.manyRooms=false;
    const closed=turns.filter(q=>q.loopClosed);return {loopClosed:closed.length>0&&closed.length===turns.length,confidence:closed.length?closed.reduce((n,q)=>n+q.confidence,0)/closed.length:0};
  }
  // Automatically splits a single whole-home walkthrough video into connected room drafts.
  let lastLayoutAttempt=null;
  const WHY={daily_request_cap:'The AI limit for today is used up',daily_token_cap:'The AI limit for today is used up',rpm_cap:'The AI is asked too often this minute',too_many:'Too many AI requests this hour',queue_busy:'The AI is busy with other homes',no_connection:'There was no connection to the AI',no_views:'The AI answer did not fit the video',no_plan:'The AI answer did not give a plan that fits together',empty_layout:'The AI found no rooms in the video',unreadable_answer:'The AI answer could not be read'};
  // Whole-home narrated walkthrough reconstruction:
  // sends ONE timestamped 5x4 storyboard across the full video + optional 8kHz mono WAV voice audio
  // so Gemini hears every spoken room name & exact size and maps all distinct rooms in ONE call.
  async function analyzeWholeHomeStoryboard(engine,v,samples,audio,length,alive,update){
    lastLayoutAttempt=null;
    if(!mayAsk()||!samples?.length)return null;
    try{
      update(audio?'Listening to your voice narration and scanning all rooms…':'Scanning all rooms across the video…');
      // Pick 20 brightest/sharpest frames for short clips (< 70 s), or 30 frames (6x5) for longer/multi-storey tours.
      const totalSlots=length>=70?30:20,picks=[];
      for(let i=0;i<totalSlots;i++){
        const from=Math.floor(i*samples.length/totalSlots),to=Math.max(from+1,Math.floor((i+1)*samples.length/totalSlots));
        const slice=samples.slice(from,to);
        const best=slice.reduce((a,b)=>((b.quality?.exposure??100)*.6+(b.quality?.score??.5)*80>(a.quality?.exposure??100)*.6+(a.quality?.score??.5)*80?b:a),slice[0]);
        if(best&&!picks.includes(best))picks.push(best);
      }
      const needDecode=picks.filter(s=>!s.src).sort((a,b)=>a.actual-b.actual);
      if(needDecode.length)await engine.readFrames(v,needDecode,{alive,update});
      if(!alive())return null;
      const sheet=await engine.buildTimelineSheet(picks,{durationSec:length});
      if(!sheet||!alive())return null;
      update(audio?'Matching your spoken rooms and sizes with the video…':'Identifying rooms and connections…');
      const got=await askLayout(engine,{sheet,audio,picks,length},alive,update);
      if(got.reason)lastLayoutAttempt={sheet,audio,picks,length,reason:got.reason};
      return got.rooms??null;
    }catch(e){console.error(e);return null;}
  }
  // Asks for the rooms and then for the turns between them. Gives the room drafts, or why there are none.
  async function askLayout(engine,{sheet,audio,picks,length},alive,update){
    const got=await engine.analyzeLayoutWithVideoEngine({contactSheet:sheet,audio,meta:{durationSec:+length.toFixed(1),voice:r.voiceSummary||undefined}});
    if(!alive())return {};
    if(!got?.layout?.rooms?.length)return {reason:got?.reason||'provider_unavailable'};
    let infoRooms=engine.enterFromBelow(got.layout.rooms),orientNote='',aiQuestions=[],orientObj=null,orientFailed=false;
    if(infoRooms.length>=2)try{
      update('Checking turns, storeys and door directions…');
      const oriented=await engine.orientLayoutWithVideoEngine({contactSheet:sheet,rooms:got.layout.rooms,transcript:got.layout.transcript||''});
      if(!alive())return {};
      if(oriented?.rooms?.length===infoRooms.length){
        // Resolve minor AI edge overlaps (e.g. wider child room beside a corner) by sliding offset before validating.
        const turned=engine.resolveRoomOverlaps(engine.enterFromBelow(oriented.rooms)).rooms;
        buildProject(turned.map((rm,k)=>({...fresh(k),...rm,height:r.height,cameraHeight:r.cameraHeight,fov:r.fov,shots:[{src:'x',hash:Array(96).fill(0)}]})));
        infoRooms=turned;orientNote=oriented.orientNote||'';aiQuestions=oriented.questions??[];orientObj=oriented.orient??null;
      }else orientFailed=true;
    }catch(e){console.error(e);orientFailed=true;}
    infoRooms=engine.resolveRoomOverlaps(infoRooms).rooms;
    const frames=picks.filter(s=>s.src),at=s=>s.actual??s.time;
    const drafts=infoRooms.map((info,k)=>{
      const q=fresh(k),lo=info.startSec??0,hi=info.endSec??length;
      Object.assign(q,{name:info.name,type:info.type,width:info.width,depth:info.depth,height:r.height,fov:r.fov,cameraHeight:r.cameraHeight,
        parent:k?info.parent:-1,side:k?info.side:1,offset:k?(info.offset??0):0,passage:Boolean(info.passage),decoder:'On device',mode:'unaligned',manyRooms:false,
        estimated:true,manual:true,checked:false,measuredFromVoice:Boolean(info.measured),
        autoSplit:infoRooms.length>=2?{index:k+1,total:infoRooms.length,from:lo,to:hi}:null,
        segment:{startSec:lo,endSec:hi,reasons:audio?['voice','storyboard']:['storyboard'],shapeHint:'rect'},
        engine:{asked:true,layoutNote:got.layout.note||'',transcript:got.layout.transcript||'',orientNote}});
      if(info.floorLevel>0)q.floorLevel=info.floorLevel;
      for(const key of ['hasStairs','stairShape','floor','wall'])if(info[key])q[key]=info[key];
      // Frames from the time in this room, or else the two nearest.
      let mine=frames.filter(s=>at(s)>=lo-1.5&&at(s)<=hi+1.5);
      if(!mine.length){const mid=(lo+hi)/2;mine=[...frames].sort((a,b)=>Math.abs(at(a)-mid)-Math.abs(at(b)-mid)).slice(0,2);}
      mine.slice(0,8).forEach((s,i)=>{const {luma,small,...view}=s;q.shots[i]={...view,pitch:pitchOf(i),fov:null,origin:'Auto split',fileId,warning:''};});
      // The door to the previous room is drawn by the connection itself.
      const back=k&&info.side<4?(info.side+2)%4:-1;
      if(info.tags?.length)q.tags=info.tags.filter(t=>!(t.type==='door'&&t.side===back));
      return q;
    });
    if(drafts.some(q=>!count(q)))return {reason:'no_views'};
    try{buildProject(drafts);}catch(e){console.error(e);return {reason:'no_plan'};}
    clarifyMod=engine;clarifyDismissed=false;rearrangeHistory=[];rearrangeNote='';rearrangeMoved=-1;
    clarifyQueue=drafts.length>=2?engine.buildClarifyQuestions(drafts,{aiQuestions,transcript:got.layout.transcript||'',orient:orientObj,orientFailed}):[];
    return {rooms:drafts};
  }
  async function autoSplitRooms(engine,v,samples,alive,update,skipAi=false){
    const edges=samples.map(s=>s.small?engine.detectWallEdges({data:s.small,width:s.width,height:s.height}):null);
    const parts=engine.segmentWalkthrough(samples,edges,r.voice??[]);
    if(parts.length<2)return null;
    const buckets=engine.splitSamplesBySegments(samples,parts);
    if(buckets.length<2)return null;
    update('Detected '+buckets.length+' rooms in one video · preparing layout…');
    const links=engine.inferRoomConnections(buckets,r.voice??[]);
    const picked=buckets.map(b=>engine.pickSegmentViews(b.samples,8));
    const unique=[...new Set(picked.flat())].filter(s=>!s.src).sort((a,b)=>a.actual-b.actual);
    if(unique.length)await engine.readFrames(v,unique,{alive,update});
    if(!alive())return null;
    const baseHeight=r.height,baseFov=r.fov,baseCam=r.cameraHeight,voice=r.voice??[];
    const built=[];
    for(let k=0;k<buckets.length;k++){
      if(!alive())return null;
      const b=buckets[k],link=links[k],q=fresh(k);
      q.height=baseHeight;q.fov=baseFov;q.cameraHeight=baseCam;
      q.parent=link.parent;q.side=link.side;q.offset=link.offset;q.passage=link.passage;
      q.decoder='On device';q.mode='unaligned';q.manyRooms=false;q.estimated=true;q.checked=false;
      q.segment={startSec:b.segment.startSec,endSec:b.segment.endSec,reasons:b.segment.reasons,shapeHint:b.segment.shapeHint};
      q.autoSplit={index:k+1,total:buckets.length,from:b.segment.startSec,to:b.segment.endSec};
      q.voice=voice.filter(t=>t.startSec>=b.segment.startSec-2&&t.startSec<=b.segment.endSec+2);
      const views=picked[k].filter(s=>!s.inferred&&s.src);
      for(let i=0;i<views.length&&i<8;i++){
        const {luma,small,...view}=views[i];
        q.shots[i]={...view,pitch:pitchOf(i),fov:null,origin:'Auto split',fileId,warning:view.warning||''};
      }
      if(!count(q))continue;
      update('Building room '+(k+1)+' of '+buckets.length+'…');
      try{await engineRead(engine,q,{loopClosed:false,confidence:.45},alive);}catch(e){console.error(e);}
      estimateDraft(q);
      try{await hear(q);}catch(e){console.error(e);}
      built.push(q);
    }
    if(built.length<2)return null;
    // One-shot whole-home AI check (only when storyboard call did not already run).
    // Never lock roomCount so brief connecting Halls are discovered instead of dropped.
    if(!skipAi&&mayAsk()){
      try{
        update('Identifying rooms and layout connections…');
        const sheet=await engine.buildWholeHomeSheet(built);
        if(!alive())return null;
        const meta={
          segments:built.map(q=>({from:q.segment?.startSec,to:q.segment?.endSec,voice:q.voiceSummary})),
          voice:built.map(q=>q.voiceSummary).filter(Boolean).join('; ').slice(0,240)||undefined,
        };
        const got=await engine.analyzeLayoutWithVideoEngine({contactSheet:sheet,meta});
        if(!alive())return null;
        if(got?.layout?.rooms?.length===built.length){
          const candidate=built.map((q,k)=>{
            const info=got.layout.rooms[k],next={...q,tags:q.tags.map(t=>({...t}))};
            if(q.type==='other'&&info.type&&info.type!=='other')next.type=info.type;
            if(/^Room \d+$/.test(q.name)&&info.name)next.name=info.name;
            if(!q.checked){next.width=info.width;next.depth=info.depth;next.estimated=true;next.manual=true;}
            if(!q.floor&&info.floor)next.floor=info.floor;
            if(!q.wall&&info.wall)next.wall=info.wall;
            if(k>0){next.parent=info.parent;next.side=info.side;next.offset=0;next.passage=Boolean(info.passage);}
            if(Array.isArray(info.tags)&&info.tags.length){
              const connSide=k>0&&info.side<4?(info.side+2)%4:-1;
              const extra=info.tags.filter(t=>!(t.type==='door'&&t.side===connSide));
              next.tags=[...next.tags.filter(t=>!t.suggested),...extra];
            }
            next.engine={...(next.engine||{}),asked:true,layoutNote:got.layout.note||''};
            return next;
          });
          // Verify the returned topology produces a valid, non-overlapping floorplan.
          buildProject(candidate);
          return candidate;
        }
      }catch(e){console.error(e);}
    }
    for(const q of built)q.engine={...(q.engine||{}),asked:false};
    return built;
  }
  async function pixelsOfShot(q) {
    const img=new Image();img.src=q.src;await img.decode();
    const c=makeCanvas(img.width,img.height).getContext('2d',{willReadFrequently:true});c.drawImage(img,0,0);return c.getImageData(0,0,img.width,img.height);
  }
  async function autoRead(onServer=false){
    if(batch||!video||(!onServer&&video.readyState<2))return warn('Wait for the video to load.');
    if(onServer&&(!file||file.size>64*1024*1024))return warn('Choose a video up to 64 MiB for server processing, or analyze on this device.');
    const v=video, mode=$('kind').value, spherical=mode==='sphere'||(mode==='auto'&&Math.abs(v.videoWidth/v.videoHeight-2)<.06);
    if(!onServer&&spherical&&Math.abs(v.videoWidth/v.videoHeight-2)>.06)return warn('A stitched panorama must have a 2:1 frame. Choose guided phone footage.');
    const prior={...r,tags:r.tags.slice()},old=r.shots,current=r,job=batch={restore:()=>Object.assign(current,prior),controller:new AbortController()};
    const alive=()=>batch===job&&!job.cancelled&&r===current;
    const update=t=>{if(alive()){$('reading').textContent=t;$('status').textContent=t;$('progress').textContent=t;}};
    v.pause();v.controls=false;$('cancel').hidden=false;$('snap').disabled=true;$('finish').disabled=true;$('analyse').disabled=true;if($('serverAnalyze'))$('serverAnalyze').disabled=true;warn('');
    // Temporarily sample into a fresh buffer. Preserve the previous scan if cancelled.
    r.shots=[];r.pano=null;lastLayoutAttempt=null;
    let pano=null,engine=null,turn=null;r.engine=null;
    try {
      if(engineOn())try{engine=await loadEngine();}catch(e){console.error(e);}
      if(!onServer)await findLength(v);
      if(!alive())return;
      if(onServer){
        update('Uploading and decoding video securely…');
        const req=await fetch('api/video/decode?format='+encodeURIComponent(mode)+'&time='+encodeURIComponent(v.currentTime||0),{
          method:'POST',headers:{'Content-Type':'application/octet-stream','X-PlanRise-Video':'decode'},body:file,signal:job.controller.signal
        });
        const result=await req.json().catch(()=>({}));if(!req.ok)throw Error(result.error||'Server decoding failed. Try on-device processing.');
        if(!alive())return;
        r.decoder='Server';
        if(result.mode==='panorama'){
          update('Projecting all 26 panorama views…');
          pano=await pixelsOfShot({src:result.panorama});pano.heading=+$('heading').value;
          r.pano={src:result.panorama,heading:pano.heading};
          for(let i=0;i<26;i++){if(!alive())return;r.shots[i]=read(i,pano);if(i%4===0)await nextFrame();}
        }else{
          r.passes=result.passes||[];
          for(const q of result.frames||[])if(Number.isInteger(q.slot)&&q.slot>=0&&q.slot<26)r.shots[q.slot]={...q,fileId};
          if(!count(r))throw Error('No usable images were decoded.');
        }
        r.mode=result.mode;
      }else if(spherical){
        r.decoder='On device';
        update('Projecting the panorama into 26 views…');
        await seek(v,Math.min(v.currentTime,Math.max(0,v.duration-.05)));
        if(!alive())return;
        const w=Math.min(2048,v.videoWidth),h=Math.floor(w/2),c=makeCanvas(w,h).getContext('2d',{willReadFrequently:true});
        c.drawImage(v,0,0,w,h);pano=c.getImageData(0,0,w,h);
        if(!pano.data[3]&&!pano.data[(w*h/2|0)*4+3]){
          await seek(v,Math.min(v.duration-.05,v.currentTime+.2));if(!alive())return;
          c.drawImage(v,0,0,w,h);pano=c.getImageData(0,0,w,h);
          if(!pano.data[3]&&!pano.data[(w*h/2|0)*4+3])throw Error('The browser has not decoded a visible frame. Try playing the video, then Analyze video again.');
        }
        pano.heading=+$('heading').value;
        r.pano={src:c.canvas.toDataURL('image/jpeg',.88),heading:pano.heading};
        for(let i=0;i<26;i++){if(!alive())return;r.shots[i]=read(i,pano);if(i%4===0)await nextFrame();}
        r.mode='panorama';
      }else{
        if(!Number.isFinite(v.duration)||v.duration<1)throw Error('Use a seekable clip at least one second long.');
        update('Finding complete turns and distinct views…');
        r.decoder='On device';
        const length=v.duration, step=Math.max(1/3,length/132);
        const audioPromise=(engine&&mayAsk()&&file&&index===0&&rooms.length===1)?engine.extractAudioWav(file).catch(()=>null):Promise.resolve(null);
        const quick=engine&&await engine.sampleVideo(v,{length,step,alive,update});if(!alive())return;
        const samples=quick||await scanFrames(v,length,step,alive,update);
        if(!alive())return;
        const audio=await audioPromise;if(!alive())return;
        const fullSample=samples.length>=Math.floor((length-.04)/step)&&samples.every((s,i)=>Math.abs(s.time-i*step)<.05);
        const passes=fullSample?findGuidedPasses(samples,length):[];
        r.mode=passes.length===3?'guided':passes.length?'partial':'unaligned';
        r.passes=passes;
        if(passes.length<3&&engine&&index===0&&rooms.length===1){
          const pool=quick||samples.filter(s=>s&&!s.inferred&&s.hash);
          let triedAi=false;
          // Single-call full 4x4 storyboard (+ voice audio when present) so Halls, Bathrooms, Bedrooms & spoken sizes are ALL kept.
          if(mayAsk()){
            triedAi=true;
            const whole=await analyzeWholeHomeStoryboard(engine,v,pool,audio,length,alive,update);
            if(!alive())return;
            if(whole){rooms=whole;index=0;r=rooms[0];batch=null;review();return;}
          }
          // Fallback: pure local split (dark doorway dips / gradual walks / sharp cuts) without redundant AI retry.
          const split=await autoSplitRooms(engine,v,pool,alive,update,triedAi);
          if(!alive())return;
          if(split){rooms=split;index=0;r=rooms[0];batch=null;review();return;}
        }
        const requests=[];
        if(passes.length){
          for(const [j,p] of passes.entries())for(let i=0;i<8;i++)requests.push([j*8+i,p.from+(p.to-p.from)*i/8]);
          if(passes.length===3&&length-passes[2].to>=3){
            const end=passes[2].to,tail=length-end;
            requests.push([24,end+tail*.46],[25,length-Math.min(.35,tail*.05)]);
          }
        }else for(let i=0;i<8;i++)requests.push([i,(length-.08)*i/8]);
        if(quick)turn=await chooseViews(engine,v,quick,passes,requests,alive,update);
        if(!alive())return;
        for(const [i,t] of requests){
          if(!alive())return;update('Extracting views · '+(r.shots.filter(Boolean).length+1)+' / '+requests.length);
          const q=samples.filter(s=>!s.inferred&&s.src).reduce((a,s)=>!a||Math.abs(s.actual-t)<Math.abs(a.actual-t)?s:a,null);
          if(!q||Math.abs(q.actual-t)>(passes.length?Math.max(.55,step):Math.max(1,step*2)))continue;
          const duplicate=r.shots.findIndex((o,j)=>o&&j!==i&&similar(o.hash,q.hash));
          const {luma,small,...view}=q;
          r.shots[i]={...view,pitch:pitchOf(i),fov:null,origin:passes.length?'Auto sweep':'Unaligned',fileId,warning:duplicate>=0?'Looks like '+label(duplicate):q.warning||(!passes.length?'Direction unverified':'')};
        }
        if(!r.shots.filter(Boolean).length)throw Error('No usable frames. Try an H.264 MP4 in Chrome or Edge.');
      }
      if(!alive())return;
      // Geometry remains a draft until calibrated. Keep previously confirmed tags.
      if(index){for(let i=26;i<28;i++)if(old[i])r.shots[i]=old[i];}
      update('Estimating room dimensions and visible openings…');
      r.checked=false;r.estimated=true;
      let seen=null;
      if(engine)try{seen=await engineRead(engine,r,turn,alive);}catch(e){console.error(e);}
      if(!alive())return;
      const fit=estimateDraft(r);
      if(fit&&seen){
        r.tags=[...r.tags.filter(t=>!t.suggested),...seen.openings.filter(t=>!r.tags.some(o=>!o.suggested&&o.type===t.type&&o.side===t.side&&Math.abs(o.fraction-t.fraction)<.25))];
      }else if(fit){
        const box={...fit,cameraHeight:r.cameraHeight};
        let tags=[],images=null;
        if(!pano)images=await Promise.all(Array.from({length:8},(_,i)=>r.shots[i]?pixelsOfShot(r.shots[i]):null));
        for(let side=0;side<4;side++){
          if(!alive())return;
          const q=r.shots[side*2];if(!q)continue;
          const rect=pano?rectifyWall(pano,side,box,r.height,72,pano.heading):rectifyPhoneWall(images,side,box,r.height,r.fov);
          if(!alive())return;
          tags.push(...openingCandidates(rect,side));
        }
        r.tags=[...r.tags.filter(t=>!t.suggested),...tags.filter(t=>!r.tags.some(o=>!o.suggested&&o.type===t.type&&o.side===t.side&&Math.abs(o.fraction-t.fraction)<.25))];
      }
      if(!alive())return;
      batch=null;review();
    }catch(e){
      if(batch===job&&!job.cancelled){job.restore();warn(e.message||'The video could not be analyzed. Try a shorter clip.');}
    }finally{
      if(batch===job){
        if(job.cancelled){job.restore();warn('Analysis cancelled. Previous views retained.');}
        batch=null;v.controls=true;$('cancel').hidden=true;$('analyse').disabled=false;if($('serverAnalyze'))$('serverAnalyze').disabled=false;$('snap').disabled=false;$('finish').disabled=false;$('reading').textContent='Analysis stopped. You can try again or review saved views.';$('status').textContent='';slot=missing(r,index)??0;grid();
      }
    }
  }

  function tour(roomIndex, view, back) {
    const q=rooms[roomIndex];
    const ids=q.shots.map((s,i)=>s?i:null).filter(i=>i!=null);
    if(!ids.includes(view))view=ids[0];
    const s=q.shots[view];
    page('Photo review',`<div class="sc-row">${rooms.map((a,i)=>count(a)?'<button data-photo="'+i+'" aria-pressed="'+(i===roomIndex)+'">'+escape(a.name)+'</button>':'').join('')}</div>
      <div class="sc-photo"><img alt="Room view" src="${s.src}"></div>
      ${q.pano?btn('explore','Explore full panorama'):''}
      <div class="sc-row">${btn('left','← Previous')}<strong>${label(view)}</strong>${btn('right','Next →')}</div>
      <p>${s.origin} · ${s.warning||'Check direction and overlap'} ${s.time==null?'':' · '+s.time.toFixed(2)+' s'}</p>
      <div class="sc-row">${ids.map(i=>'<button data-angle="'+i+'" aria-pressed="'+(i===view)+'">'+(q.shots[i].warning?'! ':'')+(i<24?bands[Math.floor(i/8)]+' '+(i%8*45)+'°':label(i))+'</button>').join('')}</div>
      ${btn('back','Back')}`);
    d.querySelectorAll('[data-photo]').forEach(b=>b.onclick=()=>tour(+b.dataset.photo,view,back));
    d.querySelectorAll('[data-angle]').forEach(b=>b.onclick=()=>tour(roomIndex,+b.dataset.angle,back));
    const move=n=>tour(roomIndex,ids[(ids.indexOf(view)+ids.length+n)%ids.length],back);
    click('left',()=>move(-1));click('right',()=>move(1));click('back',back);
    if(q.pano)click('explore',()=>explore(q.pano,()=>tour(roomIndex,view,back)));
    let x;const img=d.querySelector('img');
    img.ontouchstart=e=>{x=e.touches[0].clientX;};
    img.ontouchend=e=>{const delta=e.changedTouches[0].clientX-x;if(Math.abs(delta)>40)move(delta<0?1:-1);};
  }
  function explore(pano,back) {
    page('Look around',`<canvas id="sc-pan" width="480" height="360" tabindex="0" aria-label="Panorama. Drag or use the arrow keys"></canvas>
      <div class="sc-row">${btn('back','Back to photos')}${btn('front','Face front')}<span>Drag or use arrow keys to look in any direction.</span></div>`);
    click('back',back);
    const c=$('pan'),ctx=c.getContext('2d',{willReadFrequently:true}),out=ctx.createImageData(c.width,c.height);
    const img=new Image();
    let yaw=pano.heading, pitch=0, drag, frame, pending=false;
    function draw(){
      if(pending || !frame)return;
      pending=true;requestAnimationFrame(()=>{
        pending=false;
        if(!c.isConnected)return;
        projectSphere(frame,out,yaw,pitch);ctx.putImageData(out,0,0);
      });
    }
    img.onload=()=>{
      const src=makeCanvas(img.width,img.height).getContext('2d',{willReadFrequently:true});src.drawImage(img,0,0);
      frame=src.getImageData(0,0,img.width,img.height);draw();
    };
    img.src=pano.src;
    c.onpointerdown=e=>{c.setPointerCapture(e.pointerId);drag=[e.clientX,e.clientY,yaw,pitch];};
    c.onpointermove=e=>{
      if(!drag)return;
      yaw=(drag[2]+(drag[0]-e.clientX)*100/c.clientWidth)%360;
      pitch=clamp(drag[3]+(e.clientY-drag[1])*78/c.clientHeight,-90,90);draw();
    };
    c.onlostpointercapture=()=>{drag=null;};
    c.onkeydown=e=>{
      if(!e.key.startsWith('Arrow'))return;
      e.preventDefault();yaw=(yaw+(e.key==='ArrowRight'?10:e.key==='ArrowLeft'?-10:0))%360;
      pitch=clamp(pitch+(e.key==='ArrowUp'?10:e.key==='ArrowDown'?-10:0),-90,90);draw();
    };
    click('front',()=>{yaw=pano.heading;pitch=0;draw();});
  }

  function review() {
    stop();releaseMovie();
    if(!Number.isFinite(r.width)||!Number.isFinite(r.depth))estimateDraft(r);
    const absent=Array.from({length:total(index)},(_,i)=>i).filter(i=>!r.shots[i]);
    const alerts=r.shots.filter(q=>q?.warning).length;
    let roomFloors=null,floorCount=1;
    try{const bx=arrange(rooms);roomFloors=bx.map(b=>b.floor);floorCount=Math.max(...roomFloors)+1;}catch{floorCount=Math.max(1,...rooms.map(q=>(q.floorLevel??0)+1));}

    page('Your video reconstruction',`
      <section class="sc-result">
        <div class="sc-result-head"><div><small>ROOM ${index+1} OF ${rooms.length}${floorCount>1?' · FLOOR '+((roomFloors?.[index]??r.floorLevel??0)+1)+' OF '+floorCount:''} · ${r.decoder?escape(r.decoder.toUpperCase())+' · ':''}${r.autoSplit?'AUTO-SPLIT WALKTHROUGH':r.mode==='panorama'?'360° PANORAMA':r.mode==='guided'?'GUIDED VIDEO':r.mode==='unaligned'?'UNALIGNED VIDEO':'CAPTURE DRAFT'}</small><h3>${escape(r.name)}</h3><p id="sc-summary"></p></div><span class="sc-draft">Editable draft</span></div>
        ${rooms.length>1?'<div class="sc-row">'+rooms.map((q,i)=>'<button type="button" data-switch-room="'+i+'" aria-pressed="'+(i===index)+'">'+(floorCount>1?'F'+((roomFloors?.[i]??q.floorLevel??0)+1)+' · ':'')+escape(q.name)+'</button>').join('')+'</div>':''}
        <div id="sc-confirm" hidden></div>
        <div id="sc-layout"></div>
        <div class="sc-output"><button id="sc-plan" type="button"><b>2D Floor plan</b><small>Inspect and edit walls</small></button><button id="sc-orbit" type="button" class="primary"><b>3D View</b><small>Explore the model</small></button><button id="sc-walk" type="button"><b>Walkthrough</b><small>Walk inside the room</small></button></div>
        <p id="sc-problem" role="alert"></p><div id="sc-engine" role="status"></div>${lastLayoutAttempt&&(r.autoSplit||rooms.length===1)?'<p class="sc-warn">'+(WHY[lastLayoutAttempt.reason]??'The AI could not answer just now')+', so this draft was made on your device only. '+btn('retryLayout','Retry AI layout',true)+'</p>':''}${r.autoSplit?'<p>Detected '+rooms.length+' rooms'+(floorCount>1?' across '+floorCount+' floors':'')+' in your video and connected them automatically.'+(r.engine?.transcript?' <strong>Heard:</strong> “'+escape(r.engine.transcript.length>420?r.engine.transcript.slice(0,420)+'…':r.engine.transcript)+'”':'')+(r.engine?.orientNote?' <strong>Direction check:</strong> '+escape(r.engine.orientNote):'')+' Switch rooms above to rename, resize, or adjust doorway sides'+(floorCount>1?' (or change the stairs in the 2D editor).':'.')+'</p>':r.manyRooms?'<p>This clip may show more than one room. Enable the video engine to auto-split it, or add rooms with “+ Add another room” below.</p>':''}
        <p>${r.measuredFromVoice?'This is the size you said in the video.':r.autoSplit?'No size was said for this room, so it has a usual size. Enter the real one below.':r.fit?'Room dimensions estimated from visible floor edges using an assumed camera height.':'No reliable metric reconstruction from these views. A default-size room is provided for editing.'} ${absent.length||r.mode==='unaligned'?'Some directions are unverified. Confirm or retake for accuracy.':''}</p>
      </section>
      <section class="sc-assist"><div><h3>Architect assistant</h3><p>Describe what the result should be. The assistant updates the editable draft and validates its geometry.</p></div>
        <textarea id="sc-prompt" rows="3" maxlength="1000" placeholder="Living room 5 x 4 m, ceiling 2.7 m. Add a window on the front wall and a door on the back wall."></textarea>
        <div class="sc-row">${btn('promptGo','Apply instructions',true)}${capabilities().on?btn('cloudPrompt','Ask AI Architect'):''}${capabilities().fix&&count(r)?btn('vision','Review photos with AI'):''}</div>
        <p id="sc-advice" role="status"></p>
        ${capabilities().fix?' <p>Ask AI Architect sends text and the draft to Gemini. Photo review sends up to four labelled stills only when requested.'+(mayAsk()?' To find the rooms, a sheet of small pictures from the video and its sound are sent to Google; you can turn this off under Capture / retake.':'')+' The original clip is never sent to Gemini.</p>':'<p>Built-in instructions work without a connected AI service. Enable configured AI photo review in the admin settings for image-assisted suggestions.</p>'}
      </section>
      <div class="sc-row"><strong>${count(r)} / ${total(index)} saved · ${alerts} flagged</strong>${btn('more','Capture / retake')}${btn('photos','Review photos')}</div>
      ${absent.length?'<details><summary>Missing views ('+absent.length+')</summary>'+absent.map(label).join(' · ')+'</details>':''}
      <p>These are sampled directions. Confirm the full turn and overlap in the photos, especially for timed or manually aligned views.</p>
      <div class="sc-fields"><label>Room name<input id="sc-name" maxlength="40" value="${escape(r.name)}"></label>
      <label>Room type<select id="sc-type">${Object.entries(ROOM_TYPES).filter(([k])=>k!=='void').map(([k,v])=>'<option value="'+k+'" '+(k===r.type?'selected':'')+'>'+v+'</option>').join('')}</select></label></div>
      ${index?`<div class="sc-fields"><label>Connected to<select id="sc-parent">${options(rooms.slice(0,index).map(q=>q.name),r.parent)}</select></label>
      <label>From that room<select id="sc-side">${options([...sides.map(t=>t+' wall'),'Floor above'],r.side)}</select></label>
      ${num('offset','Offset (m)',r.offset,-30,30)}
      <label><input type="checkbox" id="sc-passage" ${r.passage?'checked':''}> Open passage</label></div>
      <p>Offset from the shared corner. Positive moves right on front/back walls or towards the back on side walls. The connecting door is centred automatically. Upper floors align at the selected room’s front-left corner. Add stairs in the editor.</p>`:''}
      <details class="sc-advanced"><summary>Refine floor edges and camera calibration</summary><h3>Trace the floor edge</h3>
      <p>Tap where the floor meets each wall in the four downward views. Adjust the gold lines if the detected edge hits furniture. Keep the camera at one point. Enter the measured left-to-right width to scale the estimated front-to-back depth.</p>
      <div class="sc-edges">${[16,18,20,22].map((i,j)=>{
        const q=r.shots[i];
        return '<div><strong>'+sides[j]+'</strong>'+(q?`<div class="sc-image" data-i="${i}"><img src="${q.src}" alt="${sides[j]} floor boundary"><i></i></div><input type="range" aria-label="${sides[j]} floor edge" data-line="${i}" min="1" max="99" value="${Math.round((q.line??.5)*100)}"><small id="sc-line${i}"></small>`:'<p>View missing</p>')+'</div>';
      }).join('')}</div>
      <div class="sc-fields">${num('cameraHeight','Camera height (m)',r.cameraHeight,.8,2.2)}${num('fov','Vertical lens angle (°)',r.fov,25,120)}</div>
      <div class="sc-row">${btn('reestimate','Re-estimate dimensions')}</div></details>
      <div class="sc-fields">${num('width','Room width (m)',r.width,1,30)}${num('depth','Depth (m)',r.depth,1,30)}
      ${num('height','Ceiling height (m)',r.height,2.3,6)}</div>
      <div class="sc-row">${btn('estimate','Use estimated depth')}<span id="sc-fit"></span></div>
      <p>Manual depth overrides the estimate. Lens angle defaults to 58° for phone footage. Spherical views use 72°. The first room sets ceiling height on each floor.</p>
      <details><summary>Mark doors and windows (${r.tags.length})</summary>
      <p>Choose a wall and tap an opening’s centre in its level view. Position is approximate. Adjust it in 2D. Skip automatic connecting doors.</p>
      <div class="sc-row"><select aria-label="Wall" id="sc-wall">${options(sides,0)}</select><select aria-label="Opening" id="sc-opening"><option value="window">Window</option><option value="door">Door</option><option value="opening">Open arch</option></select></div>
      <div id="sc-mark"></div><div id="sc-tags" class="sc-row"></div></details>
      <label><input type="checkbox" id="sc-checked" ${r.checked?'checked':''}> I verified the room measurements against the actual space.</label>
      <div class="sc-row">${btn('add','+ Add another room')}${rooms.length>1?btn('rooms','Switch rooms'):''}</div>`);
    if(engineOn()){
      const room=r;if(room.voice?.length&&!room.fused){hear(room).then(()=>{if(d.open&&r===room&&$('layout'))review();},e=>{room.fused=true;console.error(e);});}
      if(room.engine){room.engine.note=text=>{if(r===room&&$('engine')&&!room.engine.offer)$('engine').textContent=text;};offerBanner();void askEngine(room);}
    }
    click('more',start);click('photos',()=>tour(index,0,review));
    if($('retryLayout'))click('retryLayout',async()=>{
      const saved=lastLayoutAttempt;if(!saved)return;
      const button=$('retryLayout'),ticket=token;button.disabled=true;button.textContent='Retrying AI…';
      const alive=()=>ticket===token&&d.open&&lastLayoutAttempt===saved;
      try{
        const got=await askLayout(await loadEngine(),saved,alive,text=>{button.textContent=text;});
        if(!alive())return;
        if(got.rooms){lastLayoutAttempt=null;rooms=got.rooms;index=0;r=rooms[0];}else saved.reason=got.reason||'provider_unavailable';
      }catch(e){console.error(e);if(!alive())return;saved.reason='no_plan';}
      review();
    });
    d.querySelectorAll('[data-switch-room]').forEach(b=>b.onclick=()=>{index=+b.dataset.switchRoom;r=rooms[index];review();});
    function refresh(initial=false) {
      if(!initial)r.checked=false;
      d.querySelector('.sc-result h3').textContent=r.name;
      const fit=r.mode==='unaligned'?null:measure(r.shots,r.width,r.fov);
      const usable=fit && fit.depth>=1 && fit.depth<=30 && r.fov>=25 && r.fov<=120;
      $('estimate').disabled=!usable;
      $('fit').textContent=usable?'Estimated depth '+fit.depth.toFixed(2)+' m':'Check width, lens and floor lines, or enter depth manually.';
      if(!r.manual){r.depth=usable?+fit.depth.toFixed(2):'';$('depth').value=r.depth;}
      if(!initial)$('checked').checked=false;
      $('summary').textContent=(Number.isFinite(r.width)?r.width.toFixed(2):'—')+' × '+(Number.isFinite(r.depth)?r.depth.toFixed(2):'—')+' m'+(Number.isFinite(r.width)&&Number.isFinite(r.depth)?' ('+feet(r.width)+' × '+feet(r.depth)+' ft)':'')+' · '+count(r)+'/'+total(index)+' views · '+r.tags.length+' opening suggestions';
      $('layout').replaceChildren(); $('problem').textContent='';
      try {
        if(clarifyMod?.renderFloorSvgs){
          const activeQ=!clarifyDismissed&&clarifyQueue[0]||null;
          $('layout').innerHTML=clarifyMod.renderFloorSvgs(rooms,{activeIndex:index,highlightIndex:activeQ?.room??rearrangeMoved});
        }else{
          const boxes=arrange(rooms), floor=boxes[index].floor;
          const group=boxes.filter(b=>b.floor===floor);
          const l=Math.min(...group.map(b=>b.x)), t=Math.min(...group.map(b=>b.y));
          const w=Math.max(...group.map(b=>b.x+b.w))-l, h=Math.max(...group.map(b=>b.y+b.h))-t;
          $('layout').innerHTML='<small>FLOOR '+(floor+1)+' · FRONT ↑</small><svg viewBox="'+[l-.2,t-.2,w+.4,h+.4].join(' ')+'" aria-label="Floor layout">'+group.map(b=>{
            const j=boxes.indexOf(b);
            return '<rect x="'+b.x+'" y="'+b.y+'" width="'+b.w+'" height="'+b.h+'" fill="'+(j===index?'var(--room-on,#c8e5d9)':'var(--room,#fff)')+'" stroke="var(--room-wall,#16453a)" stroke-width=".08"/><text text-anchor="middle" x="'+(b.x+b.w/2)+'" y="'+(b.y+b.h/2+.1)+'" font-size="'+Math.min(.38,b.w/(rooms[j].name.length*.72+1))+'">'+escape(rooms[j].name)+'</text>';
          }).join('')+group.map(b=>rooms[boxes.indexOf(b)].tags.map(t=>{
            const vertical=t.side%2, at=[b.y,b.x+b.w,b.y+b.h,b.x][t.side], len=vertical?b.h:b.w, lo=vertical?b.y:b.x;
            const mid=lo+clamp(t.fraction,.1,.9)*len, half=Math.min(len-.2,t.size)/2, color=t.type==='window'?'#4a8aa6':'#db9853';
            return '<line x1="'+(vertical?at:mid-half)+'" y1="'+(vertical?mid-half:at)+'" x2="'+(vertical?at:mid+half)+'" y2="'+(vertical?mid+half:at)+'" stroke="'+color+'" stroke-width=".14"/>';
          }).join('')).join('')+'</svg>';
        }
      }catch(e){$('layout').textContent=e.message;}
    }
    function drawConfirm(keepDraft=false){
      const box=$('confirm');if(!box)return;
      if(!clarifyMod?.renderFloorSvgs||rooms.length<2){box.hidden=true;box.replaceChildren();return;}
      const savedDraft=keepDraft?($('rearrange-input')?.value??''):'';
      const activeQ=!clarifyDismissed&&clarifyQueue[0]||null;
      box.hidden=false;
      const moveOpts=rooms.slice(1).map((rm,k)=>'<option value="'+(k+1)+'">'+escape(rm.name)+'</option>').join('');
      const promptHtml='<div class="sc-rearrange"><textarea id="sc-rearrange-input" rows="2" maxlength="500" placeholder="Rearrange rooms… e.g. Move Common Bathroom to the left of Hall, swap Master Bedroom and Second Bedroom, or single floor">'+escape(savedDraft)+'</textarea>'
        +'<div class="sc-rearrange-actions">'+btn('rearrange-go','Rearrange',true)+(capabilities().on?btn('rearrange-ai','Ask AI'):'')+(rearrangeHistory.length?btn('rearrange-undo','Undo'):'')+'</div></div>'
        +(rearrangeNote?'<p class="sc-rearrange-note" role="status">'+escape(rearrangeNote)+'</p>':'');
      const applyUpdated=(updated,movedIdx,noteText)=>{
        const snap=rooms.map(rm=>({...rm,tags:(rm.tags||[]).map(t=>({...t}))}));
        rearrangeHistory.push(snap);
        if(rearrangeHistory.length>15)rearrangeHistory.shift();
        updated.forEach((u,k)=>Object.assign(rooms[k],u));
        rooms.forEach(rm=>{if(!rm.hasStairs){delete rm.hasStairs;delete rm.stairShape;}if(!rm.floorLevel)delete rm.floorLevel;});
        rearrangeMoved=movedIdx>=0?movedIdx:-1;
        rearrangeNote=noteText||'';
        if(movedIdx>=0&&movedIdx<rooms.length){index=movedIdx;r=rooms[index];}
        review();
      };
      const bindPrompt=()=>{
        const input=$('rearrange-input');if(!input)return;
        const run=async(forceAi=false)=>{
          const text=input.value.trim();
          if(!text){rearrangeNote='Describe how to move or swap rooms first.';drawConfirm(true);return;}
          if(!forceAi&&clarifyMod.rearrangeFromPrompt){
            const local=clarifyMod.rearrangeFromPrompt(rooms,text);
            if(local.changed){applyUpdated(local.rooms,local.moved,local.note);return;}
            if(!capabilities().on){rearrangeNote=local.note;drawConfirm(true);return;}
          }
          if(!capabilities().on){rearrangeNote='Try: “Move X to the left of Y” or “Swap X and Y”.';drawConfirm(true);return;}
          const goBtn=$('rearrange-go'),aiBtn=$('rearrange-ai');
          if(goBtn)goBtn.disabled=true;if(aiBtn)aiBtn.disabled=true;
          rearrangeNote='Asking AI to rearrange rooms…';
          const noteEl=box.querySelector('.sc-rearrange-note');
          if(noteEl)noteEl.textContent=rearrangeNote;
          else box.insertAdjacentHTML('beforeend','<p class="sc-rearrange-note" role="status">'+escape(rearrangeNote)+'</p>');
          const state=token;
          try{
            const summary=rooms.map((rm,k)=>({i:k,name:rm.name,type:rm.type,parent:k?rooms[rm.parent]?.name:null,side:['front','right','back','left','upstairs'][rm.side]||'none',floor:rm.floorLevel??0,width:rm.width,depth:rm.depth}));
            const res=await fetch('api/ai/rooms',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:JSON.stringify({rooms:summary,instruction:text})})});
            const data=await res.json().catch(()=>({}));
            if(token!==state||!d.open)return;
            if(!res.ok)throw Error(data.error||'AI could not rearrange right now.');
            const applied=clarifyMod.applyRoomFacts(rooms,data.facts);
            if(applied.changed){applyUpdated(applied.rooms,applied.moved,applied.note);return;}
            rearrangeNote=applied.note;
          }catch(e){if(token!==state||!d.open)return;rearrangeNote=e.message;}
          finally{if(token===state&&d.open)drawConfirm(true);}
        };
        click('rearrange-go',()=>run(false));
        if($('rearrange-ai'))click('rearrange-ai',()=>run(true));
        if($('rearrange-undo'))click('rearrange-undo',()=>{
          const prev=rearrangeHistory.pop();if(!prev)return;
          prev.forEach((u,k)=>Object.assign(rooms[k],u));
          rooms.forEach(rm=>{if(!rm.hasStairs){delete rm.hasStairs;delete rm.stairShape;}if(!rm.floorLevel)delete rm.floorLevel;});
          rearrangeMoved=-1;rearrangeNote='Undid last change.';review();
        });
        input.onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();run(false);}};
      };
      if(!activeQ){
        box.innerHTML='<div class="sc-confirm-bar"><span><strong>Quick adjust</strong> · Prompt to rearrange or hover any choice to preview.</span><div class="sc-row"><select id="sc-adjust-room" aria-label="Room to move">'+moveOpts+'</select>'+btn('adjust-place','Move room')+btn('adjust-storeys','Floors & stairs')+'</div></div>'+promptHtml;
        click('adjust-place',()=>{const idx=+$('adjust-room').value;clarifyDismissed=false;clarifyQueue=[{id:'side:'+idx,kind:'side',room:idx,target:rooms[idx].parent,q:'From '+(rooms[rooms[idx].parent]?.name||'previous room')+', which wall should '+rooms[idx].name+' be on?',why:'Hover each wall to see where it would be placed.',options:['Front (top)','Right','Back (bottom)','Left'].map((l,s)=>({label:l,value:String(s)}))},{id:'connect:'+idx,kind:'connect',room:idx,q:'Which room opens into '+rooms[idx].name+'?',why:'Pick the connecting room if it changed.',options:Array.from({length:idx},(_,p)=>({label:rooms[p].name,value:String(p)})).slice(0,4)}].filter(q=>q.kind!=='connect'||q.options.length>=2);review();});
        click('adjust-storeys',()=>{clarifyDismissed=false;clarifyQueue=[{id:'storeys',kind:'storeys',room:Math.max(1,rooms.findIndex(q=>q.side===4)),q:'How many floors does this home have?',why:'Preview single-floor vs two-floor layout before building.',options:[{label:'Single floor (no stairs)',value:'1'},{label:'Two floors (with stairs)',value:'2'}]},{id:'stairs',kind:'stairs',room:Math.max(0,rooms.findIndex(q=>q.hasStairs)),q:'What shape is the staircase?',why:'Updates the staircase layout on the plan.',options:[{label:'U-shaped',value:'u'},{label:'L-shaped',value:'l'},{label:'Straight',value:'straight'},{label:'No staircase',value:'none'}]}];review();});
        bindPrompt();
        return;
      }
      box.innerHTML='<div class="sc-confirm-head"><small>CONFIRM PLACEMENT · '+clarifyQueue.length+' LEFT</small><strong>'+escape(activeQ.q)+'</strong><p>'+escape(activeQ.why||'')+'</p></div>'
        +'<div class="sc-q-options">'+activeQ.options.map((opt,oi)=>'<button type="button" class="sc-q-btn" data-qopt="'+oi+'">'+escape(opt.label)+'</button>').join('')
        +'<button type="button" class="sc-q-skip" id="sc-q-skip">Keep current layout</button></div>'+promptHtml;
      const showPreview=(opt)=>{
        try{
          const trial=clarifyMod.applyClarifyAnswer(rooms,activeQ,opt.value);
          $('layout').innerHTML=clarifyMod.renderFloorSvgs(trial,{activeIndex:index,highlightIndex:activeQ.room??-1,preview:true,previewNote:'Preview: '+opt.label});
        }catch{ /* leave current SVG */ }
      };
      const clearPreview=()=>{
        try{$('layout').innerHTML=clarifyMod.renderFloorSvgs(rooms,{activeIndex:index,highlightIndex:activeQ.room??-1});}catch{}
      };
      box.querySelectorAll('[data-qopt]').forEach(b=>{
        const opt=activeQ.options[+b.dataset.qopt];
        b.onpointerenter=()=>showPreview(opt);
        b.onfocus=()=>showPreview(opt);
        b.onpointerleave=clearPreview;
        b.onblur=clearPreview;
        b.onclick=()=>{
          const updated=clarifyMod.applyClarifyAnswer(rooms,activeQ,opt.value);
          clarifyQueue.shift();
          if(activeQ.kind==='storeys'&&opt.value==='1')clarifyQueue=clarifyQueue.filter(q=>q.kind!=='stairs');
          applyUpdated(updated,activeQ.room??-1,'Applied: '+opt.label);
        };
      });
      click('q-skip',()=>{clarifyDismissed=true;clarifyQueue=[];review();});
      bindPrompt();
    }
    for(const id of ['width','depth','fov','cameraHeight','height','offset','side','parent','name','type','passage']) if($(id)) $(id).oninput=e=>{
      const input=e.target;
      r[id]=id==='name'||id==='type'?input.value:id==='passage'?input.checked:input.value===''?'':+input.value;
      if(id==='depth'||id==='width'||id==='height')r.manual=true;
      refresh();
    };
    click('estimate',()=>{r.manual=false;refresh();});
    click('reestimate',()=>{estimateDraft(r);$('width').value=r.width;$('depth').value=r.depth;refresh();});
    $('checked').onchange=e=>{r.checked=e.target.checked;};
    if($('rooms'))click('rooms',start);
    d.querySelectorAll('[data-line]').forEach(input=>{
      const i=+input.dataset.line,q=r.shots[i],div=d.querySelector('[data-i="'+i+'"]');
      function update(){
        div.lastElementChild.hidden=q.line==null;
        div.lastElementChild.style.top=(q.line*100)+'%';
        $('line'+i).textContent=q.line==null?'Tap to mark':q.pitch.toFixed(0)+'° tilt';
      }
      input.oninput=()=>{q.line=+input.value/100;update();refresh();};
      div.onclick=e=>{const b=div.getBoundingClientRect();input.value=100*(e.clientY-b.top)/b.height;input.oninput();};
      update();
    });
    function tags(){
      $('mark').parentElement.querySelector('summary').textContent='Mark doors and windows ('+r.tags.length+')';
      $('tags').replaceChildren(...r.tags.map((tag,i)=>Object.assign(document.createElement('button'),{textContent:sides[tag.side]+' '+tag.type+' '+Math.round(tag.fraction*100)+'%'+(tag.suggested?' (suggested)':'')+' ×',onclick(){r.tags.splice(i,1);tags();refresh();}})));
    }
    function wall(){
      const side=+$('wall').value,shot=r.shots[side*2];
      $('mark').textContent='Capture this wall first.';
      if(!shot)return;
      const img=Object.assign(new Image(),{src:shot.src,alt:sides[side]+' wall'});
      img.onclick=e=>{
        const b=img.getBoundingClientRect(),u=(e.clientX-b.left)/b.width,type=$('opening').value;
        const fit=measure(r.shots,r.width,r.fov),cx=fit?.x??.5,cy=fit?.y??.5;
        const span=side%2?r.depth:r.width,distance=[cy*r.depth,(1-cx)*r.width,(1-cy)*r.depth,cx*r.width][side];
        const delta=span?distance/span*(2*u-1)*b.width/b.height*Math.tan((shot.fov||r.fov)*Math.PI/360):u-.5;
        r.tags.push({type,side,fraction:clamp((side%2?cy:cx)+(side>=2?-delta:delta),0,1),size:type==='door'?.9:1.2});tags();refresh();
      };
      $('mark').replaceChildren(img);
    }
    $('wall').onchange=wall;wall();tags();refresh(true);drawConfirm();
    let advising=false;
    async function advise(vision=false,remote=false){
      if(advising)return;
      const instruction=$('prompt').value.trim(), selected=r, state=token;
      if(!instruction&&!vision){$('advice').textContent='Enter a request, for example “living room 5 x 4 m”.';return;}
      advising=true;$('promptGo').disabled=true;if($('cloudPrompt'))$('cloudPrompt').disabled=true;if($('vision'))$('vision').disabled=true;
      $('advice').textContent=vision?'Analyzing the labelled photos…':'Applying your instructions…';
      try{
        // Route multi-room layout/rearrange requests safely instead of sending them to the single-room editor
        // (which cannot move rooms and could overwrite the selected room's type).
        if(!vision&&rooms.length>=2&&clarifyMod?.rearrangeFromPrompt){
          const arranged=clarifyMod.rearrangeFromPrompt(rooms,instruction);
          if(arranged.changed){
            const snap=rooms.map(rm=>({...rm,tags:(rm.tags||[]).map(t=>({...t}))}));
            rearrangeHistory.push(snap);
            if(rearrangeHistory.length>15)rearrangeHistory.shift();
            arranged.rooms.forEach((u,k)=>Object.assign(rooms[k],u));
            rooms.forEach(rm=>{if(!rm.hasStairs){delete rm.hasStairs;delete rm.stairShape;}if(!rm.floorLevel)delete rm.floorLevel;});
            rearrangeMoved=arranged.moved>=0?arranged.moved:-1;
            rearrangeNote=arranged.note;
            if(rearrangeMoved>=0&&rearrangeMoved<rooms.length){index=rearrangeMoved;r=rooms[index];}
            review();$('advice').textContent=arranged.note;$('prompt').value='';return;
          }
        }
        const local=localAdvice(instruction,selected);
        let patch=local.patch,reply=local.reply;
        if(vision || remote || (capabilities().on && !Object.keys(patch).length)){
          const pictures=vision?[0,2,4,6].filter(i=>selected.shots[i]).map(i=>({caption:label(i),mimeType:'image/jpeg',data:selected.shots[i].src.split(',')[1]})):[];
          const response=await fetch('api/ai/scan',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:JSON.stringify({request:instruction||'Identify visible room type and openings',room:{name:selected.name,type:selected.type,width:selected.width,depth:selected.depth,height:selected.height,tags:selected.tags},photos:vision}),pictures})});
          const result=await response.json().catch(()=>({}));if(!response.ok)throw Error(result.error||'AI review is unavailable.');
          patch=result.patch||{};reply=typeof result.reply==='string'?result.reply.slice(0,550):'Review these suggestions.';
          // Use only expressly supplied numeric measurements, never AI guesses.
          delete patch.width;delete patch.depth;delete patch.height;
          patch={...patch,...Object.fromEntries(Object.entries(local.patch).filter(([k])=>['width','depth','height'].includes(k)))};
        }
        if(token!==state||r!==selected||!d.open)return;
        const next=validatedAdvice(selected,patch,{vision});
        if(vision){for(const k of ['width','depth','height'])if(local.patch[k]!=null)next[k]=local.patch[k];}
        const draft=rooms.map((x,i)=>i===index?next:x);buildProject(draft);
        Object.assign(selected,next);review();$('advice').textContent=reply;$('prompt').value=instruction;
      }catch(e){if(token===state&&$('advice'))$('advice').textContent=e.message+' You can still enter dimensions or use the built-in instructions.';}
      finally{advising=false;if(token===state&&$('promptGo')){$('promptGo').disabled=false;if($('cloudPrompt'))$('cloudPrompt').disabled=false;if($('vision'))$('vision').disabled=false;}}
    }
    click('promptGo',()=>advise(false));if($('cloudPrompt'))click('cloudPrompt',()=>advise(false,true));if($('vision'))click('vision',()=>advise(true));
    for(const id of ['add','plan','orbit','walk'])click(id,async()=>{
      try {
        if(!r.name.trim())throw Error('Name this room.');
        r.checked=$('checked').checked;
        if(!count(r))throw Error('Capture at least one view before building a draft.');
        if(rooms.some(q=>!count(q)))throw Error('Capture or remove the unfinished room before building.');
        const project=buildProject(rooms);
        if(id==='add'){
          const q=fresh(rooms.length);q.parent=index;q.height=r.height;q.fov=r.fov;q.cameraHeight=r.cameraHeight;
          rooms.push(q);index=rooms.length-1;r=q;start();return;
        }
        for(const mode of ['plan','orbit','walk'])$(mode).disabled=true;
        try{await apply(project,id,close);}finally{for(const mode of ['plan','orbit','walk'])if($(mode))$(mode).disabled=false;}
      }catch(e){if($('problem'))$('problem').textContent=e.message;}
    });
  }
  return launch;
}
