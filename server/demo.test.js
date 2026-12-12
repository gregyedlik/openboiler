import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';

import {channels, sample, recordedFuel} from './demo.js';
import {recording,cycleSeconds,indexAt,phaseSeconds} from './landing/recording.js';

test('demo isolates hardware, credentials, notifications, rooms and history', {timeout:15000}, async t => {
  const hardware = fs.mkdtempSync(path.join(os.tmpdir(), 'openboiler-test-'));
  const reserved = net.createServer();
  reserved.listen(0, '127.0.0.1');
  await once(reserved, 'listening');
  const port = reserved.address().port;
  await new Promise(resolve => reserved.close(resolve));
  // HTTP and MQTT deliberately share a port. A device listener would prevent startup.
  const child = spawn(process.execPath, ['index.js','--demo'], {
    cwd:new URL('.',import.meta.url),
    env:{...process.env,HTTP_HOST:'127.0.0.1',HTTP_PORT:String(port),MQTT_PORT:String(port),
      DATA_DIR:hardware, BASE_PATH:'/boilers', MQTT_PASS:'fixture-only', PUSH_SUBJECT:'https://example.org',
      BOILERS:'sigma', ROOMS:'invalid', BOILER_THERMOSTAT_URL:'http://example.invalid'},
  });
  const done = once(child,'exit');
  let log = '';
  child.stderr.on('data', chunk => log += chunk);
  t.after(async () => {
    if (child.exitCode === null && !child.signalCode) { child.kill(); await done; }
    fs.rmSync(hardware,{recursive:true,force:true});
  });
  const get = route => fetch('http://127.0.0.1:' + port + '/boilers/' + route);
  let ready = false;
  for (let i=0; i<100 && child.exitCode===null; i++) {
    try { if ((await get('api/health')).ok) { ready=true; break; } } catch {}
    await delay(50);
  }
  assert.ok(ready,log);
  const home = await (await get('../')).text();
  assert.doesNotMatch(home,/<table|id="fleet"|surface preview/);
  assert.match(home,/One heating cycle/);
  assert.match(home,/id="cycle-chart"/);
  assert.match(home,/class="scale flue"/);
  assert.match(home,/class="scale water"/);
  assert.match(home,/id="tank-screen"/);
  assert.ok(home.includes('href="/boilers/hardware/?wiring=buffer"'));
  assert.ok(home.includes('href="/boilers/hardware/?wiring=defro"'));
  assert.doesNotMatch(home,/<a [^>]*href="[^"]+\.svg/);
  const viewer = await (await get('hardware/?wiring=buffer')).text();
  assert.doesNotMatch(viewer,/<a (?![^>]*download)[^>]*href="[^"]+\.svg/);
  for (const board of ['buffer','defro','onyx','peltec']) {
    for (const suffix of board==='buffer' ? [''] : ['', '-mobile']) {
      const file = board + suffix + '.svg';
      const url = 'http://127.0.0.1:' + port + '/boilers/hardware/' + file;
      const nav = await fetch(url,{headers:{Accept:'text/html'},redirect:'manual'});
      assert.equal(nav.status,302);
      assert.equal(nav.headers.get('location'),'/boilers/hardware/?wiring='+board);
      assert.match(nav.headers.get('vary'),/Sec-Fetch-Dest/);
      const image = await get('hardware/'+file);
      assert.match(image.headers.get('content-type'),/^image\/svg/);
      const download = await get('hardware/'+file+'?download=1');
      assert.equal(download.headers.get('content-disposition'),'attachment; filename="'+file+'"');
      assert.equal(await download.text(),await image.text());
    }
  }
  assert.ok(home.includes('openboiler/tree/main/firmware/buffer'));
  assert.equal((await get('hardware/buffer.svg')).status,200);
  const header = home.slice(home.indexOf('<header>'),home.indexOf('</header>'));
  assert.doesNotMatch(header,/href="#/);
  assert.match(header,/github\.com\/gregyedlik\/openboiler/);
  const invitation = home.slice(home.indexOf('id="contribute"'), home.indexOf('<section id="software"'));
  assert.match(invitation,/Contribute a boiler integration/);
  assert.match(invitation,/Share findings/);
  assert.doesNotMatch(home,/Suggest a boiler/);
  assert.match(home,/paid consulting/);
  assert.ok(invitation.includes('href="https://github.com/gregyedlik/openboiler/issues/new"'));
  assert.ok(invitation.includes('href="https://github.com/gregyedlik/openboiler/compare"'));
  const software = home.slice(home.indexOf('<section id="software"'),home.indexOf('<section id="hardware"'));
  assert.ok(software.includes('src="/boilers/?preview=phone"'));
  assert.match(software,/iPhone 18 Pro/);
  assert.match(software,/aria-label="Next boiler"/);
  assert.equal(home.match(/preview=phone/g).length,1);
  for (const route of ['', 'stats.html', 'fuel.html', 'detail.html', 'valve.html', 'alarms.html']) {
    assert.match(await (await get(route)).text(), /defer src="mode.js"/);
  }
  assert.match(await (await get('mode.js')).text(), /Back to OpenBoiler/);
  assert.match(await (await get('demo-nav.css')).text(), /position: fixed/);
  assert.match(viewer, /Back to OpenBoiler/);
  const manifest = await (await get('manifest.json')).json();
  assert.equal(manifest.display,'standalone');
  assert.equal(manifest.start_url,'./');
  for (const icon of manifest.icons) assert.ok((await get(icon.src)).ok);
  assert.ok((await get('?preview=phone')).ok);
  assert.match(home, /Self-hosted monitoring for pellet and biomass boilers\.<\/p>/);
  assert.doesNotMatch(home,/{{portrait}}/);
  const portrait = await get('../welcome/greg-engineering.webp');
  if (fs.existsSync(new URL('./landing/greg-engineering.webp',import.meta.url))) {
    assert.ok(home.includes('src="/welcome/greg-engineering.webp"'));
    assert.equal(portrait.headers.get('content-type'),'image/webp');
  } else {
    assert.doesNotMatch(home,/greg-engineering/);
    assert.equal(portrait.status,404);
  }
  assert.match(home, /href="\/boilers\/"/);
  assert.match(home, /src="\/boilers\/hardware\/\?model=defro&amp;embed=1"/);
  assert.doesNotMatch(home, /{{base}}|fixture-only/);
  assert.ok(home.includes('https://github.com/gregyedlik/openboiler/tree/main/firmware'));
  for (const label of ['DEFRO K1Pv4', 'Centrometal PelTec 24', 'Mareli Onyx Hydro', 'Tiemme MB250'])
    assert.ok(home.includes(label),label);
  for (const url of [
    'https://claude.ai/', 'https://chatgpt.com/',
    'https://gregmarton.com/en', 'https://gregmarton.com/en#contact',
    'https://github.com/agirilovich/Tech_RS-mqtt-gateway',
    'https://github.com/agirilovich/Tech_RS-mqtt-gateway/blob/2973af7542c41830dfa790e6506bdec48dda8387/README.md?plain=1#L6-L7',
    'https://github.com/scr34m/centrometal-reverse-engineering',
    'https://github.com/RobertBarbo/Centrometal_Biotec_L',
    'https://github.com/leoshusar/4heat-esphome',
  ]) assert.ok(home.includes('href="'+url+'"'),url);
  assert.doesNotMatch(home+viewer,/\.3mf/i);
  for (const id of ['defro','onyx','peltec','buffer']) {
    assert.ok(home.includes('href="/boilers/hardware/?model='+id+'"'));
    for (const ext of ['.svg','-tray.stl','-lid.stl'])
      assert.equal((await get('hardware/'+id+ext)).status,200);
  }
  for (const tool of ['stats','fuel','alarms','detail']) {
    assert.ok(home.includes('href="/boilers/'+tool+'.html"'));
    assert.equal((await get(tool+'.html')).status,200);
  }
  for (const name of ['styles.css','home.js','recording.js','buffer-screen.js','phone.svg'])
    assert.equal((await get('../welcome/'+name)).status,200);
  assert.deepEqual(await (await get('api/push/config')).json(),{enabled:false});
  assert.deepEqual(await (await get('api/thermostats')).json(),[]);
  assert.deepEqual(await (await get('api/fuel/stats')).json(),{stats:{}});
  assert.deepEqual(await (await get('api/fuel')).json(),recordedFuel());
  const alarms = await (await get('api/alarms?filter=alerts')).json();
  assert.equal(alarms.retentionDays,7);
  assert.ok(alarms.history.some(r => r.boiler==='duo-uni' && r.rawValue==='11'));
  assert.ok(alarms.history.every(r => r.rawValue !== ''));
  const config = await (await get('site.js')).text();
  assert.match(config,/"demo":true/);
  assert.match(config,/"replaySeconds":604800/);
  assert.doesNotMatch(config,/fixture-only|example.invalid/);
  assert.equal((await get('vendor/charts.js')).status,200);
  assert.equal((await get('vendor/mqtt.js')).status,200);
  const latest = await (await get('api/latest')).json();
  for (const id of ['agro','sigma','duo-uni','peltec','onyx']) assert.ok(latest.boilerActivity[id]);
  for (const [channel, series] of Object.entries(channels)) {
    const entry = latest.topics['defro/'+channel];
    if (entry) assert.equal(entry.value,String(series[indexAt(entry.ts)]),channel);
    else assert.equal(series[indexAt(Date.now()/1000)],null,channel);
  }
  for (const [topic,entry] of Object.entries(latest.topics)) {
    assert.equal(entry.value,sample(entry.ts)[topic],topic);
  }
  assert.equal(latest.topics['defro/sigma/15b7'],undefined);
  const history = await (await get('api/readings?boiler=agro&topics=157d&hours=168')).json();
  const water = history.series['defro/agro/157d'];
  assert.ok(water.length >= 990);
  assert.ok(water.at(-1).time-water[0].time > 167*3600);
  for (const point of water)
    assert.equal(Number(point.value),recording['agro/157d'][indexAt(point.time)]);
  child.kill();
  assert.equal((await done)[0],0,log);
  assert.deepEqual(fs.readdirSync(hardware),[]);
});

test('one anonymous seven-day temperature replay supplies the dashboard and preview', () => {
  const channels = ['agro/157d','agro/15b7','sigma/157d','duo-uni/157d','duo-uni/15b7',
    'peltec/_b_tk1','peltec/_b_tdpl1','onyx/_30017','onyx/_30005'];
  assert.deepEqual(Object.keys(recording).sort(),channels.sort());
  assert.equal(cycleSeconds,604800);
  for (const series of Object.values(recording)) {
    assert.equal(series.length,1000);
    assert.ok(series.every(v=>v===null || (Number.isFinite(v) && v>0 && v<500)));
  }
  assert.equal(recording['onyx/_30017'].filter(Number.isFinite).length,232);
  assert.equal(recording['peltec/_b_tk1'].filter(Number.isFinite).length,630);
  const monday = cycleSeconds-phaseSeconds;
  assert.equal(indexAt(monday-1),999);
  assert.equal(indexAt(monday),0);
  assert.equal(indexAt(monday+cycleSeconds),0);
  for (const slot of [0,29,30,369,370,797,798,999]) {
    const ts = monday+slot*605;
    assert.equal(indexAt(ts),slot);
    const topics = sample(ts);
    for (const channel of channels)
      assert.equal(topics['defro/'+channel],String(recording[channel][slot] ?? ''));
    assert.equal(topics['defro/sigma/15b7'],undefined);
  }
});

test('every demo reading comes from its own recorded channel, including fuel and alarms', () => {
  const fuel=recordedFuel().series;
  assert.deepEqual(Object.keys(fuel).sort(),['peltec','sigma']);
  assert.equal(fuel.sigma.length,998);
  assert.equal(fuel.peltec.length,626);
  assert.deepEqual(fuel.sigma.map(p=>p.value),channels['sigma/16f1'].filter(Number.isFinite));
  assert.deepEqual(fuel.peltec.map(p=>p.value),channels['peltec/_b_razp'].filter(Number.isFinite));
  assert.ok(channels['duo-uni/157c'].includes(11));
  assert.ok(!channels['sigma/157c'].includes(17));
  for (let i=0; i<1000; i++) {
    const current=sample(cycleSeconds-phaseSeconds+i*605);
    assert.equal(Object.keys(current).length,Object.keys(channels).length);
    for (const [channel,values] of Object.entries(channels)) {
      assert.equal(current['defro/'+channel],String(values[i] ?? ''),channel);
    }
  }
});

test('the tank display replays the same six hours as the Agro chart',async()=>{
  const {readings}=await import('./landing/buffer-screen.js');
  assert.equal(readings.length,37);
  for(const [i,row] of readings.entries()){
    assert.deepEqual(row,['top','mid','bottom'].map(k=>channels['agro-buffer/_buffer_'+k][60+i]));
  }
});
