import { ROOM_TYPES } from './model.js';
import { aim, pose, inspect, similar, measure, arrange, buildProject, projectSphere, clamp, label, bands, sides, pitchOf } from './scan.js';

const escape = text => String(text).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const btn = (id, text, primary=false) => '<button type="button" id="sc-'+id+'" class="'+(primary?'primary':'')+'">'+text+'</button>';
const options = (list, current) => list.map((t,i)=>'<option value="'+i+'" '+(+current===i?'selected':'')+'>'+escape(t)+'</option>').join('');
const num = (id,title,value,min,max) => '<label>'+title+'<input id="sc-'+id+'" type="number" inputmode="decimal" step="any" min="'+min+'" max="'+max+'" value="'+value+'"></label>';
const makeCanvas = (w,h) => Object.assign(document.createElement('canvas'),{width:w,height:h});
const fresh = i => ({name:'Room '+(i+1),type:'other',width:'',depth:'',height:2.7,fov:58,offset:0,parent:i-1,side:1,shots:[],tags:[],manual:false});
const total = i => i ? 28 : 26;
const count = r => r.shots.filter(Boolean).length;
const missing = (r,i) => Array.from({length:total(i)},(_,k)=>k).find(k=>!r.shots[k]);
const nextFrame = () => new Promise(resolve=>requestAnimationFrame(resolve));

export function createCapture(apply) {
  const d=document.createElement('dialog');
  d.id='scan'; d.setAttribute('aria-label','Guided 360° capture');
  document.body.append(d);
  const $=id=>d.querySelector('#sc-'+id);
  const click=(id,fn)=>{ $(id).onclick=fn; };
  const warn=msg=>{ if ($('error')) $('error').textContent=msg; };
  let rooms=[], index=0, r, slot, file, fileId=0, url, stream, video, batch, orientation, zero, timer, stable, token=0;
  let recorder, movieURL, capturing=false, sourceTime=0, auto=false, waiting=false;
  function releaseMovie() {
    if (movieURL) URL.revokeObjectURL(movieURL);
    movieURL=null;
  }
  function stop() {
    token++; batch=null; capturing=false; waiting=false; auto=false;
    clearInterval(timer); window.removeEventListener('deviceorientation',motion);
    if (recorder?.state==='recording') recorder.stop();
    recorder=null;
    stream?.getTracks().forEach(t=>t.stop()); stream=null;
    if (video) {
      if (url && Number.isFinite(video.currentTime)) sourceTime=video.currentTime;
      video.pause(); video.srcObject=null; video.removeAttribute('src'); video.load(); video=null;
    }
    if (url) URL.revokeObjectURL(url);
    url=null; zero=null; orientation=null;
  }
  function close() { stop(); file=null; sourceTime=0; releaseMovie(); d.close(); d.replaceChildren(); }
  d.oncancel=e=>{e.preventDefault();close();};
  window.addEventListener('pagehide',()=>{ if (d.open) close(); });
  document.addEventListener('visibilitychange',()=>{
    if (document.hidden && (stream || batch || waiting)) { stop(); start(); warn('Capture paused. Saved views are still here. Restart the camera or reopen the video.'); }
  });
  function page(title,html) {
    d.innerHTML='<header><div><small>PLANRISE &nbsp; / &nbsp; 360° CAPTURE</small><h2>'+title+'</h2></div>'+btn('close','Close')+'</header><div id="sc-error" role="alert"></div>'+html;
    click('close',close); d.scrollTop=0;
  }
  function start() {
    stop();
    page('Scan your home',`
      <div class="sc-intro"><div><h3>One room at a time</h3>
      <p>Stand near the centre, face a wall and keep your phone upright at the same height. Use the rear 1× lens and good lighting. Keep the same front direction in every room.</p>
      <ol><li>Turn slowly clockwise, pausing every 45° for walls and corners.</li>
      <li>Repeat angled up and down by 40°. Include ceiling and floor joins. Finish straight up and straight down.</li>
      <li>For connected rooms, film both sides of the doorway or stair landing. Stop moving before using the screen. Capture alcoves and L-shaped spaces as connected sections.</li></ol>
      <p>Use overlapping views. Cover hidden areas from another position as a new section. Stay clear of steps and obstacles.</p></div>
      <div class="sc-card"><h3>Choose a source</h3>
      ${btn('camera','Start rear camera',true)}${btn('file','Choose house video')}
      <input hidden type="file" id="sc-upload" accept="video/*,.mov,.mp4,.webm">
      ${file?btn('reuse','Continue with this video'):''}
      <p>Phone clips or stitched 2:1 spherical video. Playback depends on your browser. No microphone is requested.</p>
      <p>Video and stills stay in this tab until cleared or reloaded. Only the resulting project is saved on this device. Record with permission.</p></div></div>
      <p>Measure the inside width of each room. Check the estimated depth before building. This is a rectangular layout draft for visualisation.</p>
      <div class="sc-row">${rooms.map((q,i)=>'<button data-room="'+i+'" aria-pressed="'+(i===index)+'">'+escape(q.name)+' · '+count(q)+'/'+total(i)+'</button>').join('')}</div>
      <div class="sc-row">${count(r)?btn('review','Review room',true):''}${rooms.some(count)?btn('tour','View photos'):''}${rooms.length>1?btn('remove','Remove last room'):''}${btn('reset','Clear scan')}</div>`);
    d.querySelectorAll('[data-room]').forEach(b=>b.onclick=()=>{index=+b.dataset.room;r=rooms[index];start();});
    click('camera',()=>source(true)); click('file',()=>$('upload').click());
    $('upload').onchange=e=>{const f=e.target.files?.[0];if(f){fileId++;file=f;sourceTime=0;source(false);}};
    if(file) click('reuse',()=>source(false));
    if($('review')) click('review',review);
    if($('tour')) click('tour',()=>tour(index,0,start));
    if($('remove')) click('remove',()=>{ if(confirm('Remove the last room and its captured views?')){rooms.pop();index=rooms.length-1;r=rooms[index];start();} });
    click('reset',()=>{ if(confirm('Clear all scan photos and room measurements in this tab? Existing studio projects will stay saved.')){rooms=[];file=null;releaseMovie();launch();} });
  }
  function launch(f) {
    if (!rooms.length) { index=0; r=fresh(0); rooms.push(r); }
    if (!d.open) d.showModal();
    if(f){fileId++;file=f;sourceTime=0;source(false);}else start();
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
  async function source(live) {
    stop(); releaseMovie(); const ticket=token; waiting=true;
    slot=missing(r,index)??0;
    page(escape(r.name),`
      <div class="sc-work"><div class="sc-media">
        <div class="sc-row"><strong id="sc-target"></strong><span id="sc-progress"></span></div>
        <div class="sc-lens"><video muted playsinline ${live?'':'controls'}></video><img id="sc-previous" alt="Saved view" hidden></div>
        <div id="sc-bearing">${live?'Starting camera…':'Use playback to find each direction.'}</div>
        <div class="sc-row">${btn('snap','Save view',true)}${btn('finish','Review room')}${btn('back','Sources')}</div>
        <p id="sc-how"></p>
      </div><div class="sc-control">
        <div id="sc-shots"></div>
        ${live?`<div class="sc-row">${btn('zero','Set front 0°')}<label><input type="checkbox" id="sc-auto"> Auto-save on target</label></div>
        <p>Face the first wall to set the reference. If motion access is unavailable, select and save each angle manually. Repeat after a camera restart.</p>
        <div class="sc-row">${window.MediaRecorder?btn('record','Record silent clip'):''}<a id="sc-download" hidden>Save clip</a></div><p>Saving views works without recording. Optional clips stop after 3 minutes. Save before leaving this screen.</p>`:
        `<details open><summary>Extract a 360° sweep</summary><p>For one constant-speed revolution, mark its start and end in the player. Begin facing the front. Check all eight results and retake uneven turns.</p>
        <div class="sc-row"><select aria-label="Pass" id="sc-band">${options(bands,0)}</select><label><input type="checkbox" id="sc-reverse"> Turned left</label></div>
        <div class="sc-fields">${num('in','Start (s)',0,0,99999)}${num('out','End (s)','',0,99999)}</div>
        <div class="sc-row">${btn('from','Set start')}${btn('to','Set end')}${btn('sweep','Extract 8 views')}</div></details>
        <details><summary>Stitched 360° camera video</summary><p>For a level 2:1 equirectangular clip only. Pause near the centre of a room. Choose the front wall at the same bearing in each room.</p><label>Front direction <input type="range" id="sc-heading" min="-180" max="180" value="0"></label><canvas id="sc-viewport" width="320" height="240" hidden></canvas>${btn('sphere','Extract all 26 angles')}</details>
        <div class="sc-row">${btn('cancel','Cancel extraction')}<span id="sc-status" role="status"></span></div>`}
      </div></div>`);
    video=d.querySelector('video');video.muted=true;video.playsInline=true;
    click('back',start);click('finish',review);click('snap',()=>saveFrame(false));
    grid(); $('snap').disabled=true;
    video.onloadeddata=()=>{ if(ticket===token){waiting=false;$('snap').disabled=false;} };
    video.onerror=()=>{ if(ticket===token){start();warn('Could not decode this video. Try an H.264 MP4 or the rear camera.');} };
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
      } else {
        $('cancel').hidden=true;
        const v=video; url=URL.createObjectURL(file);
        v.onloadedmetadata=()=>{if(ticket!==token)return;v.currentTime=sourceTime||0;if(Number.isFinite(v.duration))$('out').value=+v.duration.toFixed(3);};
        v.src=url;
        const angle=$('heading'), viewport=$('viewport');
        const preview=()=>{
          if(ticket!==token || v.readyState<2 || Math.abs(v.videoWidth/v.videoHeight-2)>.06 || !angle.closest('details').open)return;
          const c=makeCanvas(960,480).getContext('2d');c.drawImage(v,0,0,960,480);
          const ctx=viewport.getContext('2d'), frame=ctx.createImageData(320,240);
          projectSphere(c.getImageData(0,0,960,480),frame,+angle.value,0);
          ctx.putImageData(frame,0,0);viewport.hidden=false;
        };
        angle.oninput=()=>{v.pause();preview();};
        angle.closest('details').ontoggle=preview;
        v.onseeked=v.onpause=preview;
        click('from',()=>{$('in').value=v.currentTime.toFixed(3);});click('to',()=>{$('out').value=v.currentTime.toFixed(3);});
        click('sweep',()=>extract(false));click('sphere',()=>extract(true));click('cancel',()=>{if(batch)batch.cancelled=true;});
      }
    }catch(e){ if(ticket===token){start();warn('Camera unavailable. Check browser permission or choose a video.');} }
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
    if(!video?.videoWidth||video.readyState<2||video.seeking) throw Error('Wait for a clear frame to load.');
    const k= Math.min(1,640/Math.max(video.videoWidth,video.videoHeight));
    const c=sphere?makeCanvas(432,324):makeCanvas(Math.round(video.videoWidth*k),Math.round(video.videoHeight*k));
    const ctx=c.getContext('2d');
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
      origin:sphere?'Spherical':a?.ready?'Sensor':'Manual',time:stream?null:video.currentTime,fileId:stream?null:fileId};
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
  function seek(v,t) {
    if(Math.abs(v.currentTime-t)<.001&&!v.seeking&&v.readyState>=2)return Promise.resolve();
    return new Promise((resolve,reject)=>{
      const done=()=>{clearTimeout(timeout);v.removeEventListener('seeked',done);resolve();};
      const timeout=setTimeout(()=>{v.removeEventListener('seeked',done);reject(Error('Video seek timed out. Try a shorter MP4.'));},9000);
      v.addEventListener('seeked',done);
      v.currentTime=t;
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
        const c=makeCanvas(w,h).getContext('2d');c.drawImage(v,0,0,w,h);pano=c.getImageData(0,0,w,h);pano.heading=+$('heading').value;
        r.pano={src:c.canvas.toDataURL('image/jpeg',.88),heading:pano.heading};
      }
      for(const [j,i] of ids.entries()) {
        if(batch!==job||job.cancelled)break;
        $('status').textContent='Reading '+(j+1)+' / '+ids.length;
        if(!spherical)await seek(v,from+(to-from)*j/8);
        await nextFrame();
        if(batch!==job||job.cancelled)break;
        const q=read(i,pano);
        if(!spherical && q.warning){skipped++;continue;}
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
    const c=$('pan'),ctx=c.getContext('2d'),out=ctx.createImageData(c.width,c.height);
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
      const src=makeCanvas(img.width,img.height).getContext('2d');src.drawImage(img,0,0);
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
    const absent=Array.from({length:total(index)},(_,i)=>i).filter(i=>!r.shots[i]);
    const alerts=r.shots.filter(q=>q?.warning).length;

    page('Review room '+(index+1),`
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
      <h3>Trace the floor edge</h3>
      <p>Tap where the floor meets each wall in the four downward views. Adjust the gold lines if the detected edge hits furniture. Keep the camera at one point. Enter the measured left-to-right width to scale the estimated front-to-back depth.</p>
      <div class="sc-edges">${[16,18,20,22].map((i,j)=>{
        const q=r.shots[i];
        return '<div><strong>'+sides[j]+'</strong>'+(q?`<div class="sc-image" data-i="${i}"><img src="${q.src}" alt="${sides[j]} floor boundary"><i></i></div><input type="range" aria-label="${sides[j]} floor edge" data-line="${i}" min="1" max="99" value="${Math.round((q.line??.5)*100)}"><small id="sc-line${i}"></small>`:'<p>View missing</p>')+'</div>';
      }).join('')}</div>
      <div class="sc-fields">${num('width','Measured width (m)',r.width,1,30)}${num('depth','Depth (m)',r.depth,1,30)}
      ${num('height','Ceiling height (m)',r.height,2.3,6)}${num('fov','Vertical lens angle (°)',r.fov,25,120)}</div>
      <div class="sc-row">${btn('estimate','Use estimated depth')}<span id="sc-fit"></span></div>
      <p>Manual depth overrides the estimate. Lens angle defaults to 58° for phone footage. Spherical views use 72°. The first room sets ceiling height on each floor.</p>
      <details><summary>Mark doors and windows (${r.tags.length})</summary>
      <p>Choose a wall and tap an opening’s centre in its level view. Position is approximate. Adjust it in 2D. Skip automatic connecting doors.</p>
      <div class="sc-row"><select aria-label="Wall" id="sc-wall">${options(sides,0)}</select><select aria-label="Opening" id="sc-opening"><option value="window">Window</option><option value="door">Door</option><option value="opening">Open arch</option></select></div>
      <div id="sc-mark"></div><div id="sc-tags" class="sc-row"></div></details>
      <div id="sc-layout"></div>
      ${absent.length?'<label><input type="checkbox" id="sc-partial"> Continue with incomplete coverage ('+absent.length+' missing). Unseen details will need manual editing.</label>':''}
      <label><input type="checkbox" id="sc-checked"> I checked room sizes, orientation and any missing or flagged views. This is a draft.</label>
      <div class="sc-row">${btn('add','+ Next room')}${btn('plan','Open 2D plan',true)}${btn('orbit','View 3D')}${btn('walk','Walk through')}</div>
      <p id="sc-problem" role="alert"></p>`);
    click('more',start);click('photos',()=>tour(index,0,review));
    function refresh(initial=false) {
      if(!initial)r.checked=false;
      const fit=measure(r.shots,r.width,r.fov);
      const usable=fit && fit.depth>=1 && fit.depth<=30 && r.fov>=25 && r.fov<=120;
      $('estimate').disabled=!usable;
      $('fit').textContent=usable?'Estimated depth '+fit.depth.toFixed(2)+' m':'Check width, lens and floor lines, or enter depth manually.';
      if(!r.manual){r.depth=usable?+fit.depth.toFixed(2):'';$('depth').value=r.depth;}
      $('checked').checked=false;
      $('layout').replaceChildren(); $('problem').textContent='';
      try {
        const boxes=arrange(rooms), floor=boxes[index].floor;
        const group=boxes.filter(b=>b.floor===floor);
        const l=Math.min(...group.map(b=>b.x)), t=Math.min(...group.map(b=>b.y));
        const w=Math.max(...group.map(b=>b.x+b.w))-l, h=Math.max(...group.map(b=>b.y+b.h))-t;
        $('layout').innerHTML='<small>FLOOR '+(floor+1)+' · FRONT ↑</small><svg viewBox="'+[l-.2,t-.2,w+.4,h+.4].join(' ')+'" aria-label="Floor layout">'+group.map(b=>{
          const j=boxes.indexOf(b);
          return '<rect x="'+b.x+'" y="'+b.y+'" width="'+b.w+'" height="'+b.h+'" fill="'+(j===index?'#c8e5d9':'#fff')+'" stroke="#16453a" stroke-width=".08"/><text text-anchor="middle" x="'+(b.x+b.w/2)+'" y="'+(b.y+b.h/2+.1)+'" font-size="'+Math.min(.38,b.w/(rooms[j].name.length*.72+1))+'">'+escape(rooms[j].name)+'</text>';
        }).join('')+'</svg>';
      }catch(e){$('layout').textContent=e.message;}
    }
    for(const id of ['width','depth','fov','height','offset','side','parent','name','type','passage']) if($(id)) $(id).oninput=e=>{
      const input=e.target;
      r[id]=id==='name'||id==='type'?input.value:id==='passage'?input.checked:input.value===''?'':+input.value;
      if(id==='depth')r.manual=true;
      refresh();
    };
    click('estimate',()=>{r.manual=false;refresh();});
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
      $('tags').replaceChildren(...r.tags.map((tag,i)=>Object.assign(document.createElement('button'),{textContent:sides[tag.side]+' '+tag.type+' '+Math.round(tag.fraction*100)+'% ×',onclick(){r.tags.splice(i,1);tags();refresh();}})));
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
    $('wall').onchange=wall;wall();tags();refresh(true);
    for(const id of ['add','plan','orbit','walk'])click(id,async()=>{
      try {
        if(!r.name.trim())throw Error('Name this room.');
        if(![0,2,4,6].every(i=>r.shots[i]))throw Error('Capture all four level walls first (0°, 90°, 180°, 270°).');
        if(index && (!r.shots[26] || !r.shots[27]))throw Error('Capture the approach and look back for this connection.');
        if($('partial') && !$('partial').checked)throw Error('Finish the missing angles or explicitly choose incomplete coverage.');
        if(!$('checked').checked)throw Error('Check the draft and tick the confirmation above.');
        buildProject(rooms.slice(0,index+1));
        r.checked=true;
        const next=rooms.findIndex(q=>!q.checked);
        if(next!==-1){index=next;r=rooms[next];if(count(r))review();else start();return;}
        const project=buildProject(rooms);
        if(id==='add'){
          const q=fresh(rooms.length);q.parent=index;q.height=r.height;q.fov=r.fov;
          rooms.push(q);index=rooms.length-1;r=q;start();return;
        }
        await apply(project,id,close);
      }catch(e){if($('problem'))$('problem').textContent=e.message;}
    });
  }
  return launch;
}
