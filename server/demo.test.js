import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';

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
  for (const id of ['defro','onyx','peltec']) {
    assert.ok(home.includes('href="/boilers/hardware/?model='+id+'"'));
    for (const ext of ['.svg','.3mf','-tray.stl','-lid.stl'])
      assert.equal((await get('hardware/'+id+ext)).status,200);
  }
  for (const tool of ['stats','fuel','alarms','detail']) {
    assert.ok(home.includes('href="/boilers/'+tool+'.html"'));
    assert.equal((await get(tool+'.html')).status,200);
  }
  for (const name of ['styles.css','home.js'])
    assert.equal((await get('../welcome/'+name)).status,200);
  assert.deepEqual(await (await get('api/push/config')).json(),{enabled:false});
  assert.equal((await (await get('api/thermostats')).json())[0].id,'room1');
  const config = await (await get('site.js')).text();
  assert.match(config,/"demo":true/);
  assert.doesNotMatch(config,/fixture-only|example.invalid/);
  assert.equal((await get('vendor/charts.js')).status,200);
  assert.equal((await get('vendor/mqtt.js')).status,200);
  const latest = await (await get('api/latest')).json();
  for (const id of ['agro','sigma','duo-uni','peltec','onyx']) assert.ok(latest.boilerActivity[id]);
  const history = await (await get('api/readings?boiler=agro&topics=157d&hours=24')).json();
  assert.ok(history.series['defro/agro/157d'].length >= 350);
  child.kill();
  assert.equal((await done)[0],0,log);
  assert.deepEqual(fs.readdirSync(hardware),[]);
});
