// Guided-video decoding without a browser's video playback or seek API.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,readFile,open,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {inspect,pitchOf,similar,label} from './public/js/scan.js';
import {findGuidedPasses} from './public/js/scan-auto.js';
const exec=promisify(execFile);
export const VIDEO_LIMIT=64*1024*1024, VIDEO_SECONDS=180;
const fail=(status,message)=>Object.assign(new Error(message),{status});
const FORMATS='mov,mp4,m4a,3gp,3g2,mj2,matroska,webm';
const inputOptions=['-protocol_whitelist','file,pipe','-format_whitelist',FORMATS,'-max_alloc','67108864'];
const timeout=45000;
export async function command(exe,args,{signal,maxBuffer=8*1024*1024}={}){
  try{return (await exec(exe,args,{signal,timeout,maxBuffer,encoding:'buffer',windowsHide:true,killSignal:'SIGKILL'})).stdout;}
  catch(e){
    if(signal?.aborted)throw fail(499,'Video decoding cancelled.');
    if(e.code==='ENOENT')throw fail(503,'The server video decoder is unavailable. Try on-device processing.');
    if(e.killed)throw fail(422,'Video decoding timed out. Use a shorter clip or lower resolution.');
    throw fail(422,'This video could not be decoded. Try a standard MP4, MOV or WebM.');
  }
}
const ffmpeg=(args,opts)=>command(process.env.FFMPEG_PATH||'ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-filter_threads','1',...args],opts);
export async function decoderAvailable(){
  try{await Promise.all([command(process.env.FFMPEG_PATH||'ffmpeg',['-version']),command(process.env.FFPROBE_PATH||'ffprobe',['-version'])]);return true;}catch{return false;}
}
export async function analyzeFile(input,dir,{signal,format='auto',time=0}={}){
  const started=Date.now();
  const probe=JSON.parse((await command(process.env.FFPROBE_PATH||'ffprobe',['-v','error',...inputOptions,'-select_streams','v:0','-show_entries','stream=width,height,duration:format=duration','-of','json',input],{signal,maxBuffer:65536})).toString('utf8'));
  const stream=probe.streams?.[0], duration=Number(probe.format?.duration||stream?.duration), w=stream?.width,h=stream?.height;
  if(!w||!h||w*h>3840*2160||Math.max(w,h)>4096)throw fail(422,'Use a video of at most 4K resolution.');
  if(!Number.isFinite(duration)||duration<1||duration>VIDEO_SECONDS+.1)throw fail(422,'Use a clip between 1 second and 3 minutes per room.');
  const opts={signal}, common=[...inputOptions,'-threads','1','-i',input,'-map','0:v:0','-an','-sn','-dn'];
  const sphere=format==='sphere'||(format==='auto'&&Math.abs(w/h-2)<.06);
  if(sphere){
    if(Math.abs(w/h-2)>.06)throw fail(422,'A stitched panorama needs a 2:1 frame.');
    const data=await ffmpeg([...common,'-ss',String(Math.min(Math.max(0,time),duration-.08)),'-frames:v','1','-vf','scale=1600:800','-c:v','mjpeg','-threads','1','-q:v','2','-f','image2pipe','pipe:1'],opts);
    if(!data.length)throw fail(422,'Could not extract a panorama frame.');
    return {mode:'panorama',duration,panorama:'data:image/jpeg;base64,'+data.toString('base64'),elapsedMs:Date.now()-started};
  }
  // Decode the entire timeline once. Fixed timestamps avoid browser seeking,
  // frame-callback drops and variable playback speed. Reuse the same grid for JPEGs.
  const rate=Math.min(3,132/duration),fps='fps='+rate.toFixed(9)+':start_time=0:round=near';
  const raw=await ffmpeg([...common,'-vf',fps+',scale=120:90:flags=bicubic,format=rgba','-frames:v','134','-c:v','rawvideo','-threads','1','-pix_fmt','rgba','-f','rawvideo','pipe:1'],opts);
  const bytes=120*90*4, samples=[];
  for(let i=0;i<Math.floor(raw.length/bytes);i++){
    const q=inspect({width:120,height:90,data:raw.subarray(i*bytes,(i+1)*bytes)});
    samples.push({...q,time:i/rate,index:i});
  }
  if(!samples.length)throw fail(422,'This video contains no usable frames.');
  const passes=findGuidedPasses(samples,duration), mode=passes.length===3?'guided':passes.length?'partial':'unaligned';
  const requests=[];
  if(passes.length){
    for(const [j,p] of passes.entries())for(let i=0;i<8;i++)requests.push([j*8+i,p.from+(p.to-p.from)*i/8]);
    if(passes.length===3&&duration-passes[2].to>=3){
      const end=passes[2].to,tail=duration-end;
      requests.push([24,end+tail*.46],[25,duration-Math.min(.35,tail*.05)]);
    }
  }else for(let i=0;i<8;i++)requests.push([i,(duration-.08)*i/8]);
  const selected=[],seen=new Set();
  for(const [slot,t] of requests){
    const q=samples[Math.max(0,Math.min(samples.length-1,Math.round(t*rate)))];
    if(seen.has(q.index)||Math.abs(q.time-t)>Math.max(.55,1/rate))continue;
    seen.add(q.index);selected.push({...q,slot});
  }
  if(!selected.length)throw fail(422,'No distinct video frames were found.');
  // Decode only selected frames at useful review resolution. No upscale, maintain
  // source aspect ratio, and never use untrusted input as a shell command.
  const ordered=[...selected].sort((a,b)=>a.index-b.index);
  const select=ordered.map(q=>'eq(n\\,'+q.index+')').join('+');
  await ffmpeg([...common,'-vf',fps+',select='+select+",scale='min(640,iw)':'min(640,ih)':force_original_aspect_ratio=decrease",
    '-fps_mode','vfr','-frames:v',String(ordered.length),'-c:v','mjpeg','-threads','1','-q:v','3',join(dir,'view-%03d.jpg')],opts);
  const frames=[];
  for(const [i,q] of ordered.entries()){
    const data=await readFile(join(dir,'view-'+String(i+1).padStart(3,'0')+'.jpg')).catch(()=>null);
    if(!data?.length)continue;
    const d=frames.find(o=>similar(o.hash,q.hash));
    frames.push({...q,src:'data:image/jpeg;base64,'+data.toString('base64'),pitch:pitchOf(q.slot),fov:null,origin:passes.length?'Auto sweep':'Unaligned',warning:d?'Looks like '+label(d.slot):q.warning||(!passes.length?'Direction unverified':'')});
  }
  return {mode,passes,frames,duration,sampled:samples.length,elapsedMs:Date.now()-started};
}
// One worker protects the free-tier service. Upload is streamed to a private
// temporary directory, not buffered in RAM or persisted. Cancel kills ffmpeg.
let running=false;
export async function decodeUpload(req,res,{format='auto',time=0}={}){
  if(running)throw fail(429,'Another room is being decoded. Try again in a moment.');
  if(req.headers['content-type']!=='application/octet-stream'||req.headers['x-planrise-video']!=='decode')throw fail(415,'Choose a video in SpaceWalk.');
  const size=Number(req.headers['content-length']||0);
  if(!Number.isSafeInteger(size)||size<1||size>VIDEO_LIMIT)throw fail(413,'Choose a video up to 64 MiB.');
  if(!['auto','phone','sphere'].includes(format))throw fail(400,'Invalid video format.');
  running=true;
  let dir,handle;
  const ctrl=new AbortController(),abort=()=>ctrl.abort();
  const timer=setTimeout(()=>{abort();req.destroy();},150000);
  req.once('aborted',abort);res.once('close',abort);
  try {
    dir=await mkdtemp(join(tmpdir(),'planrise-private-video-'));
    const input=join(dir,'input');
    handle=await open(input,'wx',0o600);
    let n=0;
    for await(const chunk of req){
      if(ctrl.signal.aborted)throw fail(499,'Video decoding cancelled.');
      n+=chunk.length;if(n>VIDEO_LIMIT||n>size)throw fail(413,'Video is too large.');
      await handle.writeFile(chunk);
    }
    await handle.close();handle=null;
    if(n!==size)throw fail(400,'The upload did not complete.');
    return await analyzeFile(input,dir,{signal:ctrl.signal,format,time:Number.isFinite(time)?time:0});
  }finally{
    clearTimeout(timer);req.removeListener('aborted',abort);res.removeListener('close',abort);
    try{await handle?.close();if(dir)await rm(dir,{recursive:true,force:true});}finally{running=false;}
  }
}
