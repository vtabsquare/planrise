import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {analyzeFile,command,decoderAvailable} from '../video-decode.js';

test('server decoder recovers all 26 real frames from an encoded guided sweep',async(t)=>{
  if(!await decoderAvailable())return t.skip('FFmpeg and FFprobe not installed');
  const dir=await mkdtemp(join(tmpdir(),'planrise-video-test-'));
  try{
    const width=120,height=90,rate=3,frames=132,raw=Buffer.alloc(width*height*3*frames);
    // An original synthetic test clip with three repeating visual bands and
    // a distinct upward/downward tail. It tests actual video decoding, not
    // fabricated decoder output.
    for(let f=0;f<frames;f++){
      const time=f/rate,pass=time<13?0:time<26?1:2,angle=(time-pass*13)/12*Math.PI*2;
      for(let y=0;y<height;y++)for(let x=0;x<width;x++){
        const j=Math.floor(y*8/height)*12+Math.floor(x*12/width);
        const value=Math.round(127+45*Math.sin(angle+j*.26)+pass*18*Math.cos(j*.13));
        const off=((f*height+y)*width+x)*3;raw[off]=raw[off+1]=raw[off+2]=value;
      }
    }
    const file=join(dir,'input.rgb'),clip=join(dir,'sweep.mp4');
    await writeFile(file,raw);
    await command(process.env.FFMPEG_PATH||'ffmpeg',['-v','error','-f','rawvideo','-pixel_format','rgb24','-video_size','120x90','-framerate','3','-i',file,'-c:v','libx264','-pix_fmt','yuv420p','-threads','1',clip]);
    const out=await analyzeFile(clip,dir,{format:'phone'});
    assert.equal(out.mode,'guided');assert.equal(out.passes.length,3);
    assert.equal(out.frames.length,26);assert.equal(new Set(out.frames.map(f=>f.index)).size,26);
    assert.ok(out.frames.every(q=>q.src.startsWith('data:image/jpeg;base64,')&&q.hash.length===96));
    const still=join(dir,'static.mp4');
    await command(process.env.FFMPEG_PATH||'ffmpeg',['-v','error','-f','lavfi','-i','color=c=red:s=120x90:r=3:d=4','-c:v','libx264','-threads','1',still]);
    const separate=join(dir,'static-frames');await mkdir(separate);
    const result=await analyzeFile(still,separate,{format:'phone'});
    assert.equal(result.mode,'unaligned');assert.ok(result.frames.length<=8);
    await assert.rejects(analyzeFile(file,dir,{format:'phone'}),/could not be decoded/);
  }finally{await rm(dir,{recursive:true,force:true});}
});
