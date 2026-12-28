import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';

test('scan advisor requires a user and respects AI image permissions',async()=>{
  const root=await mkdtemp(join(tmpdir(),'planrise-scan-test-'));
  const requests=[];
  const mock=http.createServer(async(req,res)=>{
    let data='';for await (const chunk of req)data+=chunk;
    requests.push(JSON.parse(data));
    res.writeHead(200,{'content-type':'application/json'});
    res.end(JSON.stringify({output_text:JSON.stringify({reply:'Use oak flooring.',patch:{floor:'oak'}})}));
  });
  mock.listen(0,'127.0.0.1');await once(mock,'listening');
  Object.assign(process.env,{DATA_DIR:root,GEMINI_API_KEY:'test-key',GEMINI_URL:'http://127.0.0.1:'+mock.address().port});
  const {server,accounts}=await import('../server.js');
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const url='http://127.0.0.1:'+server.address().port;
  let cookie='';
  const post=(path,data)=>fetch(url+path,{method:'POST',headers:{'content-type':'application/json',cookie},body:JSON.stringify(data)});
  try {
    assert.equal((await post('/api/ai/scan',{text:'Oak floors'})).status,401);
    const video=()=>fetch(url+'/api/video/decode',{method:'POST',headers:{cookie,'content-type':'application/octet-stream','x-planrise-video':'decode'},body:Buffer.from('invalid-video')});
    assert.equal((await video()).status,401);
    const setup=await post('/api/setup',{name:'test-admin',password:'test-admin-long-password',code:accounts.setupCode});
    assert.equal(setup.status,200);cookie=setup.headers.get('set-cookie').split(';')[0];
    const status=await (await fetch(url+'/api/status',{headers:{cookie}})).json();
    if(status.video){assert.equal((await video()).status,422);assert.equal((await post('/api/video/decode',{})).status,415);}
    const q=await post('/api/ai/scan',{text:'Oak floors'});assert.equal(q.status,200);
    assert.deepEqual((await q.json()).patch,{floor:'oak'});assert.equal(requests[0].store,false);
    assert.ok(requests[0].response_format.schema);
    const pictures=[{caption:'Front wall',mimeType:'image/jpeg',data:'AA=='}];
    assert.equal((await post('/api/ai/scan',{text:'Inspect the door',pictures})).status,200);
    assert.ok(requests[1].input.some(p=>p.type==='image'));
    assert.equal((await post('/api/settings',{autoFix:false})).status,200);
    assert.equal((await post('/api/ai/scan',{text:'Inspect the door',pictures})).status,403);
    assert.equal((await post('/api/ai/scan',{text:'Oak floors'})).status,200);
    assert.equal(requests.length,3);
  } finally {
    server.closeAllConnections();mock.closeAllConnections();
    await Promise.all([new Promise(r=>server.close(r)),new Promise(r=>mock.close(r))]);
    await rm(root,{recursive:true,force:true});
  }
});
