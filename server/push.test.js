import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes, createECDH } from 'node:crypto';
import { once } from 'node:events';
import { Script, createContext, runInContext } from 'node:vm';
import express from 'express';
import { PushService, validateSubscription, installPushRoutes } from './push.js';

const token='a'.repeat(64), wrongToken='b'.repeat(64);
function subscription(suffix='device') {
  const ec=createECDH('prime256v1');ec.generateKeys();
  return {endpoint:'https://fcm.googleapis.com/fcm/send/'+suffix,
    keys:{p256dh:ec.getPublicKey().toString('base64url'),auth:randomBytes(16).toString('base64url')}};
}
function fixture(t) {
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'defro-push-')), stores=[], delivered=[];
  let now=1788800000;
  t.after(async()=>{for(const s of stores)await s.close();fs.rmSync(dataDir,{recursive:true,force:true});});
  return {dataDir,delivered,advance:s=>now+=s,open(send=async(s,p,o)=>delivered.push({subscription:s,payload:JSON.parse(p),options:o}),options={}) {
    const s=new PushService({dataDir,autoStart:false,now:()=>now,send,...options});stores.push(s);return s;
  }};
}

test('subscription validation restricts outbound destinations and validates encryption keys',()=>{
  const s=subscription(); assert.equal(validateSubscription(s).endpoint,s.endpoint);
  for(const endpoint of ['http://fcm.googleapis.com/x','https://127.0.0.1/x','https://example.com/x',
    'https://fcm.googleapis.com.evil.test/x','https://evilpush.apple.com/x','https://fcm.googleapis.com:8443/x',
    'https://user@fcm.googleapis.com/x']) assert.throws(()=>validateSubscription({...s,endpoint}));
  assert.throws(()=>validateSubscription({...s,keys:{...s.keys,auth:'bad'}}));
  assert.throws(()=>validateSubscription({...s,keys:{...s.keys,p256dh:Buffer.alloc(65).toString('base64url')}}));
});

test('all possible alarms and unknown states notify on first sighting or change, without duplicate or normal-state notifications',async t=>{
  const f=fixture(t),s=f.open(undefined,{quietSeconds:0});s.subscribe(subscription(),token);
  for(const value of ['24','24','0','24','24','0','17','17','0','39','39','0','9','10','14','2','garbage','2']) s.observe('defro/agro/157c',value);
  await s.process();
  assert.deepEqual(f.delivered.map(d=>d.payload.body),[
    'Thermal cutout open · temp unavailable', 'Thermal cutout open · temp unavailable',
    'Ignition failed', 'Unrecognized controller state (0x0027)', 'Temperature not rising',
    'Temperature sensor fault — sensor unidentified', 'Temperature sensor fault — sensor unidentified'
  ]);
  assert.equal(f.delivered[2].payload.title,'Agro · Alarm');
  assert.match(f.delivered[3].payload.title,/Unrecognized/);
  assert.equal(f.delivered[0].payload.title,'Agro');
  assert.ok(f.delivered.every(d=>d.payload.url==='/boilers/alarms.html'));
  assert.ok(f.delivered.every(d=>d.options.TTL<=300 && d.options.urgency==='high'));
  s.observe('defro/sigma/157d','99'); await s.process(); assert.equal(f.delivered.length,7);
});

test('Overtemperature and Termik notifications use the correct compact labels and per-boiler temperatures',async t=>{
  const f=fixture(t);
  const readings=new Map([['duo-uni',{value:'95.0',ts:1788800000}],['agro',{value:'106.5',ts:1788800000}]]);
  const s=f.open(undefined,{getWaterTemperature:boiler=>readings.get(boiler),quietSeconds:0});
  s.subscribe(subscription(),token);
  s.observe('defro/duo-uni/157c','11');
  s.observe('defro/duo-uni/157c','11');
  readings.set('duo-uni',{value:'103.0',ts:1788800000});
  s.observe('defro/duo-uni/157c','11'); // Temperature changes do not resend the trip.
  s.observe('defro/agro/157c','11');
  readings.set('duo-uni',{value:'81.0',ts:1788800000});
  s.observe('defro/duo-uni/157c','24');
  s.observe('defro/duo-uni/157c','24');
  await s.process();
  assert.deepEqual(f.delivered.map(d=>[d.payload.title,d.payload.body]),[
    ['Duo Uni','Heating water too hot · 95°C'],
    ['Agro','Heating water too hot · 106.5°C'],
    ['Duo Uni','Thermal cutout open · 81°C']
  ]);
  assert.ok(f.delivered.every(d=>!('receivedAt' in d.payload) && d.payload.reportedAt===1788800000));
  s.observe('defro/duo-uni/157c','0');await s.process();assert.equal(f.delivered.length,3);
  s.observe('defro/duo-uni/157c','24');await s.process();
  assert.equal(f.delivered[3].payload.body,'Thermal cutout open · 81°C');
});

test('Termik trips still notify with missing, invalid, sentinel, future or stale temperature reports',async t=>{
  const f=fixture(t);let reading;
  const s=f.open(undefined,{getWaterTemperature:()=>reading,quietSeconds:0});s.subscribe(subscription(),token);
  for(const [entry,expected] of [
    [undefined,'temp unavailable'],[{value:'',ts:1788800000},'temp unavailable'],
    [{value:'garbage',ts:1788800000},'temp unavailable'],[{value:'Infinity',ts:1788800000},'temp unavailable'],
    [{value:'-200.0',ts:1788800000},'temp unavailable'],[{value:'95.0',ts:1788800001},'temp stale'],
    [{value:'95.0',ts:1788799879},'temp stale'],[{value:'95.0',ts:1788799880},'95°C']
  ]) {
    reading=entry;s.observe('defro/duo-uni/157c','0');s.observe('defro/duo-uni/157c','24');await s.process();
    assert.equal(f.delivered.at(-1).payload.body,'Thermal cutout open · '+expected);
  }
  assert.equal(f.delivered.length,8);
});

test('a relapse notifies again only after 10 minutes without the same code on that boiler, across restarts',async t=>{
  const f=fixture(t);let s=f.open();s.subscribe(subscription(),token);
  const report=async(value,boiler='duo-uni')=>{s.observe(`defro/${boiler}/157c`,value);await s.process();return f.delivered.length;};
  assert.equal(await report('11'),1);
  f.advance(500);assert.equal(await report('11'),1); // Unchanged repeat restarts the window.
  f.advance(20);assert.equal(await report('0'),1);
  f.advance(579);assert.equal(await report('11'),1); // 599 s after the last 11.
  assert.equal(await report('24'),2);                // Another code is not muted.
  assert.equal(await report('11','agro'),3);         // Nor is another boiler.
  await report('0');await s.close();s=f.open();
  f.advance(599);assert.equal(await report('11'),3);
  await report('0');f.advance(600);assert.equal(await report('11'),4);
  f.advance(3600);assert.equal(await report('11'),4); // Still no reminders.
});

test('Onyx error numbers notify with the code shown on the stove, never in the Defro temperature form',async t=>{
  const f=fixture(t),s=f.open(undefined,{quietSeconds:0,getWaterTemperature:()=>({value:'95.0',ts:1788800000})});
  s.subscribe(subscription(),token);
  for(const value of ['0','12','12','0','11','0','24','0','99','0','garbage']) s.observe('defro/onyx/_30002',value);
  s.observe('defro/onyx/157c','9');s.observe('defro/onyx/_30001','9');s.observe('defro/agro/_30002','12');
  await s.process();
  assert.deepEqual(f.delivered.map(d=>[d.payload.title,d.payload.body]),[
    ['Onyx · Alarm','Er12 · Shutdown after ignition failure'],
    ['Onyx · Alarm','Er11 · Clock fault'],
    ['Onyx · Unrecognized controller state','Unrecognized controller state (Er24)'],
    ['Onyx · Unrecognized controller state','Unrecognized controller state (Er99)'],
  ]);
  assert.ok(f.delivered.every(d=>Number.isSafeInteger(d.payload.receivedAt) && !('reportedAt' in d.payload)));
});

test('the PelTec notifies when a code appears, not when one of several passes',async t=>{
  const f=fixture(t),s=f.open(undefined,{quietSeconds:0});
  s.subscribe(subscription(),token);
  for(const value of ['0','W1','W1','E18 W1','W1','0','E36','garbage','0']) s.observe('defro/peltec/_alarm',value);
  s.observe('defro/peltec/_e18','A');s.observe('defro/agro/_alarm','E18');
  await s.process();
  assert.deepEqual(f.delivered.map(d=>[d.payload.title,d.payload.body]),[
    ['PelTec · Alarm','W1 · Fuel level'],
    ['PelTec · Alarm','E18 · No flame during ignition; W1 · Fuel level'],
    ['PelTec · Alarm','E36 · Wi-Fi communication fault'],
  ]);
});

test('the quiet period also covers the Onyx',async t=>{
  const f=fixture(t),s=f.open();s.subscribe(subscription(),token);
  const report=async value=>{s.observe('defro/onyx/_30002',value);await s.process();return f.delivered.length;};
  assert.equal(await report('12'),1);
  await report('0');f.advance(599);assert.equal(await report('12'),1);
  await report('0');f.advance(600);assert.equal(await report('12'),2);
});

test('queued delivery and deduplication survive restart; VAPID identity is persistent and private',async t=>{
  const f=fixture(t);let s=f.open();const key=s.config().publicKey;
  s.subscribe(subscription(),token);s.observe('defro/agro/157c','0');s.observe('defro/agro/157c','11');
  await s.close();s=f.open();assert.equal(s.config().publicKey,key);
  assert.equal(fs.statSync(path.join(f.dataDir,'push-vapid.json')).mode&0o777,0o600);
  s.observe('defro/agro/157c','11');await s.process();assert.equal(f.delivered.length,1);
  f.advance(3600);s.observe('defro/agro/157c','11');await s.process();assert.equal(f.delivered.length,1);
  assert.equal('privateKey' in s.config(),false);
});

test('device ownership protects status, test, replacement and unsubscribe; test sends are rate limited',async t=>{
  const f=fixture(t),s=f.open(),sub=subscription(),{id}=s.subscribe(sub,token);
  for(const action of ['deviceStatus','unsubscribe','test']) assert.throws(()=>s[action](id,wrongToken),{status:403});
  assert.throws(()=>s.subscribe(sub,wrongToken),{status:403});
  s.test(id,token);assert.throws(()=>s.test(id,token),{status:429});await s.process();
  assert.equal(f.delivered[0].payload.title,'Boiler notification test');
  assert.ok(s.deviceStatus(id,token).lastSuccess);
  s.unsubscribe(id,token);assert.throws(()=>s.deviceStatus(id,token),{status:403});
});

test('transient delivery retries are bounded and expired subscriptions are removed',async t=>{
  const f=fixture(t);let attempts=0;
  const s=f.open(async()=>{if(++attempts<3)throw {statusCode:503};});
  const {id}=s.subscribe(subscription(),token);s.test(id,token);
  await s.process();await s.process();assert.equal(attempts,1);
  f.advance(5);await s.process();assert.equal(attempts,2);
  f.advance(10);await s.process();assert.equal(attempts,3);
  assert.equal(s.deviceStatus(id,token).lastError,null);
  s.send=async()=>{throw {statusCode:410};};f.advance(60);s.test(id,token);await s.process();
  assert.throws(()=>s.deviceStatus(id,token),{status:403});
});

test('expired queued alerts are not delivered late and unsubscribe cancels queued messages',async t=>{
  const f=fixture(t),s=f.open(),{id}=s.subscribe(subscription(),token);
  s.test(id,token);f.advance(301);await s.process();assert.equal(f.delivered.length,0);
  assert.match(s.deviceStatus(id,token).lastError,/expired/);
  s.test(id,token);s.unsubscribe(id,token);await s.process();assert.equal(f.delivered.length,0);
});

test('push routes enforce origin and device ownership and do not expose endpoints or secrets',async t=>{
  const f=fixture(t),s=f.open(),app=express();installPushRoutes(app,'/boilers',()=>s,express.json({limit:'8kb'}));
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(r=>server.close(r)));
  const origin='http://127.0.0.1:'+server.address().port,base=origin+'/boilers/api/push/';
  const config=await(await fetch(base+'config')).json();assert.equal(config.enabled,true);assert.equal('privateKey'in config,false);
  const post=(action,body,auth=token,from=origin)=>fetch(base+action,{method:'POST',headers:{Origin:from,Authorization:'Bearer '+auth,'Content-Type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await post('subscribe',{subscription:subscription()},token,'https://other.example')).status,403);
  const r=await post('subscribe',{subscription:subscription()});assert.equal(r.status,200);const {id}=await r.json();
  assert.equal((await post('status',{id},wrongToken)).status,403);
  assert.equal((await post('test',{id})).status,200);await s.process();assert.equal(f.delivered.length,1);
  assert.equal((await post('unsubscribe',{id})).status,200);
});

test('service worker displays push payloads, keeps click destinations in scope and never caches readings',async()=>{
  const source=fs.readFileSync(new URL('./public/sw.js',import.meta.url),'utf8');
  const handlers={},shown=[],opened=[];
  const self={registration:{scope:'https://boilers.example/boilers/',showNotification:async(...args)=>shown.push(args)},
    addEventListener:(name,fn)=>handlers[name]=fn,skipWaiting(){},clients:{claim(){},matchAll:async()=>[],openWindow:async url=>opened.push(url)}};
  runInContext(source,createContext({self,URL}));
  let pending;
  handlers.push({data:{json:()=>({title:'Agro · Possible boiler alarm',body:'Temperature not rising',url:'https://evil.example/',tag:'event-1'})},waitUntil:p=>pending=p});
  await pending;assert.equal(shown[0][1].data.url,'https://boilers.example/boilers/alarms.html');
  handlers.push({data:{json:()=>({title:'Duo Uni',body:'Thermal cutout open · 95°C',reportedAt:1788800000})},waitUntil:p=>pending=p});
  await pending;assert.equal(shown.at(-1)[0],'Duo Uni');assert.equal(shown.at(-1)[1].body,'Thermal cutout open · 95°C');
  shown.pop();
  handlers.notificationclick({notification:{close(){},data:{url:'https://evil.example/'}},waitUntil:p=>pending=p});await pending;
  assert.deepEqual(opened,['https://boilers.example/boilers/alarms.html']);assert.equal(handlers.fetch,undefined);
  handlers.push({data:{json:()=>{throw Error();}},waitUntil:p=>pending=p});await pending;assert.equal(shown.length,2);
  handlers.push({data:{json:()=>({url:'https://boilers.example/boilers/alarms.html?boiler=agro'})},waitUntil:p=>pending=p});await pending;
  assert.equal(shown[2][1].data.url,'https://boilers.example/boilers/alarms.html');
  handlers.notificationclick({notification:{close(){},data:{url:'https://boilers.example/boilers/alarms.html?boiler=duo-uni'}},waitUntil:p=>pending=p});await pending;
  assert.equal(opened.at(-1),'https://boilers.example/boilers/alarms.html');
  new Script(fs.readFileSync(new URL('./public/notifications.js',import.meta.url),'utf8'));
});

test('a short Onyx thermostat contact opening notifies once when it closes; a long one does not',async t=>{
  const f=fixture(t),s=f.open();s.subscribe(subscription(),token);
  const send=async (topic,value,wait=0)=>{f.advance(wait);s.observe('defro/onyx/'+topic,value);await s.process();};
  await send('_40007','100');await send('_40007','0');        // First report after a start: not timed.
  assert.equal(f.delivered.length,0);
  await send('_30001','5');
  await send('_30001','7',30);await send('_40007','100');      // State reported first, as in a full cycle.
  await send('_40007','100',10);await send('_40007','0',2);   // Repeats are ignored; closes after 12 s.
  await send('_30001','10',1);
  await send('_30001','5',600);
  await send('_40007','100',60);await send('_40007','0',3);    // Kept running.
  await send('_40007','100',60);await send('_40007','0',301);  // Satisfied thermostat: no notification.
  await send('_30001','0');await send('_40007','100',60);await send('_40007','0',5);
  await send('_40007','garbage');await send('_40007','1');     // A one-digit value is a closed contact.
  assert.deepEqual(f.delivered.map(d=>[d.payload.title,d.payload.body]),[
    ['Onyx · Thermostat contact','Opened for 12 s; the stove shut down'],
    ['Onyx · Thermostat contact','Opened for 3 s; the stove kept running'],
    ['Onyx · Thermostat contact','Opened for 5 s; the stove was off'],
  ]);
});
