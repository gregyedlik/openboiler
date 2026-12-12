import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {DatabaseSync} from 'node:sqlite';
import mqttPacket from 'mqtt-packet';
import {Script} from 'node:vm';

async function freePort() {
  const server=net.createServer();server.listen(0,'127.0.0.1');await once(server,'listening');
  const port=server.address().port;await new Promise(resolve=>server.close(resolve));return port;
}

test('MQTT ingestion, five-second persistence, HTTP queries and graceful shutdown work together', {timeout:20000}, async t=>{
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'defro-server-'));
  const httpPort=await freePort(), mqttPort=await freePort();
  const child=spawn(process.execPath,['index.js'],{cwd:new URL('.',import.meta.url),env:{...process.env,
    DATA_DIR:dataDir,HTTP_PORT:String(httpPort),MQTT_PORT:String(mqttPort),BASE_PATH:'/boilers',HTTP_HOST:'127.0.0.1',MQTT_HOST:'127.0.0.1',PUSH_SUBJECT:'https://example.org/',BOILER_THERMOSTAT_URL:'',MQTT_USER:'test',MQTT_PASS:'test-password'}});
  const exited=once(child,'exit');let output='';
  child.stdout.on('data',d=>output+=d);child.stderr.on('data',d=>output+=d);
  let client;
  t.after(async()=>{client?.destroy();if(child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await exited;}fs.rmSync(dataDir,{recursive:true,force:true});});
  const base=`http://127.0.0.1:${httpPort}/boilers`;
  async function get(route) {const r=await fetch(base+route);assert.equal(r.status,200,await r.clone().text());return r.json();}
  let ready=false;
  for(let i=0;i<50;i++){try {await get('/api/health');ready=true;break;}catch{}await delay(50);}
  assert.ok(ready,output);
  const pushConfig=await get('/api/push/config');
  assert.equal(pushConfig.enabled,true);
  assert.ok(pushConfig.publicKey);
  assert.equal('privateKey' in pushConfig,false);
  client=net.connect(mqttPort,'127.0.0.1');await once(client,'connect');
  const parser=mqttPacket.parser();client.on('data',data=>parser.parse(data));
  const connected=once(parser,'packet');
  client.write(mqttPacket.generate({cmd:'connect',protocolId:'MQTT',protocolVersion:4,clean:true,clientId:'storage-test',keepalive:30,username:'test',password:Buffer.from('test-password')}));
  assert.equal((await connected)[0].returnCode,0);
  client.write(mqttPacket.generate({cmd:'publish',topic:'defro/agro/157d',payload:'623',qos:0,retain:true}));
  client.write(mqttPacket.generate({cmd:'publish',topic:'defro/sigma/16f1',payload:'40960',qos:0,retain:true}));
  assert.equal((await fetch(base + '/api/ota/manifest')).status, 404);
  assert.deepEqual(await get('/api/thermostats'), []);
  client.write(mqttPacket.generate({cmd:'publish',topic:'defro/onyx/_30017',payload:'36',qos:0,retain:true}));
  client.write(mqttPacket.generate({cmd:'publish',topic:'defro/onyx/_30005',payload:'23',qos:0,retain:true}));
  // The PelTec bridge publishes the controller's own names, lowered.
  client.write(mqttPacket.generate({cmd:'publish',topic:'defro/peltec/_b_tk1',payload:'65.3',qos:0,retain:true}));
  client.write(mqttPacket.generate({cmd:'publish',topic:'defro/peltec/_b_state',payload:'D3',qos:0,retain:true}));
  await delay(100);
  const latest=(await get('/api/latest')).topics;
  assert.equal(latest['defro/agro/157d'].value,'62.3');
  assert.equal(latest['defro/onyx/_30017'].value,'36');
  assert.equal(latest['defro/onyx/_30005'].value,'23');
  assert.equal(latest['defro/peltec/_b_tk1'].value,'65.3');
  assert.equal(latest['defro/peltec/_b_state'].value,'D3');
  const buffer = 'defro/agro-buffer/_buffer_';
  for (const [probe, value] of Object.entries({top:'73',mid:'40',bottom:'35'})) {
    const ack=once(parser,'packet');
    client.write(mqttPacket.generate({cmd:'publish',topic:buffer+probe,payload:value,qos:1,messageId:1,retain:true}));
    assert.equal((await ack)[0].cmd,'puback');
  }
  const tank=(await get('/api/latest')).topics;
  assert.deepEqual(['top','mid','bottom'].map(probe=>tank[buffer+probe].value),['73','40','35']);
  const cleared=once(parser,'packet');
  client.write(mqttPacket.generate({cmd:'publish',topic:buffer+'mid',payload:'',qos:1,messageId:2,retain:true}));
  await cleared;
  assert.equal((await get('/api/latest')).topics[buffer+'mid'],undefined);
  const disk=new DatabaseSync(path.join(dataDir,'readings.db'),{readOnly:true});
  assert.equal(disk.prepare('SELECT COUNT(*) AS n FROM readings').get().n,0);
  await delay(5100);
  assert.equal(disk.prepare('SELECT COUNT(*) AS n FROM readings').get().n,9);
  assert.equal((await get('/api/readings?hours=6&boiler=onyx&topics=_30017')).series['defro/onyx/_30017'][0].value,'36');
  assert.equal((await get('/api/readings?hours=6&boiler=agro&topics=157d')).series['defro/agro/157d'][0].value,'62.3');
  assert.equal((await get('/api/fuel')).series.sigma[0].value,80);
  assert.equal((await get('/api/health')).storage.ok,true);
  assert.equal((await fetch(base+'/api/readings?hours=oops')).status,400);
  assert.ok((await get('/api/uptime?days=7')).boilers.agro.some(Boolean));
  for (const value of ['0','9','0','0junk']) client.write(mqttPacket.generate({cmd:'publish',topic:'defro/agro/157c',payload:value,qos:0,retain:true}));
  await delay(100);
  assert.equal((await get('/api/alarms')).current.agro.kind,'unavailable');
  client.write(mqttPacket.generate({cmd:'publish',topic:'defro/onyx/_30002',payload:'12',qos:0,retain:true}));
  await delay(100);
  assert.equal((await get('/api/alarms')).current.onyx.label,'Er12 · Shutdown after ignition failure');
  // The PelTec has readings but its controller has not been heard yet.
  assert.equal((await get('/api/alarms')).current.peltec.kind,'unavailable');
  // The box's heartbeat makes the alarm reading; the controller's codes fill it and empty it again.
  const peltec=async(topic,payload)=>{client.write(mqttPacket.generate({cmd:'publish',topic:'defro/peltec/'+topic,payload,qos:0,retain:true}));await delay(100);return (await get('/api/alarms')).current.peltec;};
  assert.deepEqual([(await peltec('_link','14')).kind,(await get('/api/latest')).topics['defro/peltec/_alarm'].value],['state','0']);
  assert.equal((await peltec('_w1','A')).label,'W1 · Fuel level');
  assert.equal((await peltec('_e18','A')).label,'E18 · No flame during ignition; W1 · Fuel level');
  assert.equal((await peltec('_b_tk1','61.5')).codeText,'E18 W1');
  assert.equal((await peltec('_e18','P')).codeText,'W1');
  assert.equal((await peltec('_w1','P')).kind,'state');
  assert.equal((await fetch(base+'/api/alarms?boiler=invalid')).status,400);
  assert.equal((await fetch(base+'/alarms.html')).status,200);
  // Public dashboard clients may subscribe, but cannot change telemetry.
  const anonymous=net.connect(mqttPort,'127.0.0.1');t.after(()=>anonymous.destroy());await once(anonymous,'connect');
  const anonParser=mqttPacket.parser();anonymous.on('data',d=>anonParser.parse(d));
  const anonConnected=once(anonParser,'packet');
  anonymous.write(mqttPacket.generate({cmd:'connect',protocolId:'MQTT',protocolVersion:4,clean:true,clientId:'anonymous-preview',keepalive:30}));
  assert.equal((await anonConnected)[0].returnCode,0);
  anonymous.write(mqttPacket.generate({cmd:'publish',topic:'defro/agro/157c',payload:'24',qos:0,retain:true}));
  await delay(100);anonymous.end();
  assert.equal((await get('/api/latest')).topics['defro/agro/157c'].value,'0junk');
  client.write(mqttPacket.generate({cmd:'publish',topic:'defro/agro/157d',payload:'631',qos:0,retain:true}));
  await delay(100);client.end();child.kill('SIGTERM');
  assert.equal((await exited)[0],0,output);
  assert.equal(disk.prepare("SELECT value FROM latest_readings WHERE topic='defro/agro/157d'").get().value,'63.1');
  assert.deepEqual(disk.prepare("SELECT value FROM controller_state_reports WHERE boiler='agro' ORDER BY id").all().map(r=>r.value),['0','9','0','0junk']);
  assert.deepEqual(disk.prepare("SELECT value FROM controller_state_reports WHERE boiler='onyx' ORDER BY id").all().map(r=>r.value),['12']);
  const pushDisk=new DatabaseSync(path.join(dataDir,'push.db'),{readOnly:true});
  assert.equal(pushDisk.prepare("SELECT value FROM push_state WHERE boiler='agro'").get().value,'0');
  pushDisk.close();
  disk.close();
});

test('all dashboard inline scripts parse after the bounded-query changes',()=>{
  for(const filename of fs.readdirSync(new URL('./public/',import.meta.url)).filter(name=>name.endsWith('.html'))){
    const html=fs.readFileSync(new URL('./public/'+filename,import.meta.url),'utf8');
    for(const match of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)) new Script(match[1],{filename});
  }
});
