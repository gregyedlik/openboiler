import {fileURLToPath} from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { Storage } from './storage.js';
const NOW = 1788700000;
function fixture(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(),'defro-storage-'));
  const stores=[];
  t.after(()=>{for(const s of stores) s.close();fs.rmSync(dataDir,{recursive:true,force:true});});
  return {dataDir,open:()=>{const s=new Storage({dataDir,now:()=>NOW,logger:{error(){}}});stores.push(s);return s;}};
}

test('migrates legacy history once, resolves equal timestamps, and retains activity and fuel', t=>{
  const {dataDir,open}=fixture(t);
  const old=new DatabaseSync(path.join(dataDir,'readings.db'));
  old.exec("CREATE TABLE readings (id INTEGER PRIMARY KEY,topic TEXT,value TEXT,ts INTEGER); INSERT INTO readings VALUES (1,'defro/agro/157d','50',100),(2,'defro/agro/157d','51',100);");old.close();
  const oldFuel=new DatabaseSync(path.join(dataDir,'fuel.db'));
  oldFuel.exec("CREATE TABLE fuel_readings (id INTEGER PRIMARY KEY,boiler TEXT,value REAL,ts INTEGER); INSERT INTO fuel_readings VALUES (1,'sigma',90,1),(2,'sigma',80,3601),(3,'sigma',95,7201);");oldFuel.close();
  let s=open();
  assert.equal(s.snapshot().topics['defro/agro/157d'].value,'51');
  assert.equal(s.snapshot().boilerActivity.agro,100);
  assert.equal(s.fuelStats().stats.sigma.totalPctUsed,10);
  assert.equal(s.db.prepare('SELECT count(*) AS n FROM readings').get().n,2);
  s.record('defro/agro/157d','52');s.close();s=open();
  assert.equal(s.snapshot().topics['defro/agro/157d'].value,'52');
  s.db.exec('DELETE FROM readings');s.close();s=open();
  assert.equal(s.snapshot().topics['defro/agro/157d'].value,'52');
});

test('batches writes, keeps live values immediate, and flushes once on shutdown', t=>{
  const {open}=fixture(t);let s=open();
  s.record('defro/agro/157d','55');s.record('defro/agro/01f6','60');
  assert.equal(s.snapshot().topics['defro/agro/157d'].value,'55');
  assert.equal(s.db.prepare('SELECT count(*) AS n FROM readings').get().n,0);
  s.close();s.close();s=open();
  assert.equal(s.db.prepare('SELECT count(*) AS n FROM readings').get().n,1);
  assert.equal(s.snapshot().topics['defro/agro/01f6'].value,'60');
  s.record('defro/agro/157d','');s.close();s=open();
  assert.equal(s.snapshot().topics['defro/agro/157d'],undefined);
});

test('locked disk writes keep a bounded batch, then recover without duplicate history', t=>{
  const {dataDir,open}=fixture(t);const s=open();
  const lock=new DatabaseSync(path.join(dataDir,'readings.db'));lock.exec('BEGIN IMMEDIATE');
  for(let i=0;i<1100;i++) s.record('defro/agro/157d',String(i));
  assert.equal(s.flush(),false);assert.equal(s.status().ok,false);
  assert.equal(s.status().pending,1000);assert.equal(s.status().dropped,100);
  assert.equal(s.snapshot().topics['defro/agro/157d'].value,'1099');
  lock.exec('ROLLBACK');lock.close();
  assert.equal(s.flush(),true);s.flush();
  assert.equal(s.db.prepare('SELECT count(*) AS n FROM readings').get().n,1000);
});

test('committed WAL survives a killed process and the unflushed batch may be lost', t=>{
  const {dataDir,open}=fixture(t);
  const result=spawnSync(process.execPath,['--input-type=module','-e',`
    import { Storage } from ${JSON.stringify(new URL('./storage.js',import.meta.url).href)};
    const s=new Storage({dataDir:${JSON.stringify(dataDir)}});
    s.record('defro/agro/157d','50');s.flush();s.record('defro/agro/157d','99');
    process.kill(process.pid,'SIGKILL');
  `]);
  assert.equal(result.signal,'SIGKILL');
  const s=open();assert.equal(s.snapshot().topics['defro/agro/157d'].value,'50');
  assert.equal(s.db.prepare('PRAGMA quick_check').get().quick_check,'ok');
});

test('an unreadable database is preserved instead of silently replaced', t=>{
  const {dataDir,open}=fixture(t);const file=path.join(dataDir,'readings.db');
  const contents=Buffer.from('this is not a SQLite database');fs.writeFileSync(file,contents);
  assert.throws(open);assert.deepEqual(fs.readFileSync(file),contents);
  assert.equal(fs.readdirSync(dataDir).some(name=>name.includes('corrupt')),false);
});

test('retention keeps current state, long-lived activity and permanent hourly fuel', async t=>{
  const {open}=fixture(t);const s=open();
  s.record('defro/agro/157d','50',NOW-8*86400);
  s.record('defro/agro/15cd','1',NOW-2*86400);
  s.record('defro/agro-buffer/_buffer_top','40',NOW-2*86400);
  s.record('defro/sigma/16f1','90',NOW-7200);
  s.record('defro/sigma/16f1','89',NOW-7199);
  s.record('defro/sigma/16f1','85',NOW-3600); // Same pending hour is retained until flush.
  s.flush();s.record('defro/sigma/16f1','80',NOW);s.flush();
  await s.purge();
  assert.equal(s.db.prepare("SELECT count(*) AS n FROM readings WHERE topic='defro/agro/157d'").get().n,0);
  assert.equal(s.db.prepare("SELECT count(*) AS n FROM readings WHERE topic='defro/agro/15cd'").get().n,0);
  assert.equal(s.db.prepare("SELECT count(*) AS n FROM readings WHERE topic='defro/agro-buffer/_buffer_top'").get().n,1);
  assert.equal(s.snapshot().topics['defro/agro/157d'].value,'50');
  assert.equal(s.snapshot().boilerActivity.agro,NOW-2*86400);
  assert.equal(s.fuelHistory().series.sigma.length,2);
});

test('the PelTec fuel level is its percentage reading, 2.25 kg a percent for a 225 kg tank', t=>{
  const {open}=fixture(t);const s=open();
  s.record('defro/peltec/_b_razina','2',NOW-7200);  // the coarse state is not a level
  s.record('defro/peltec/16f1','50',NOW-7200);      // nor is the Defro reading on this boiler
  s.record('defro/peltec/_b_razp','88',NOW-7200);
  s.flush();s.record('defro/peltec/_b_razp','84',NOW-3600);
  s.flush();s.record('defro/peltec/_b_razp','100',NOW);s.flush();  // a refill is not use
  assert.deepEqual(s.fuelHistory().series.peltec.map(r=>r.value),[88,84,100]);
  assert.deepEqual(s.fuelStats().stats.peltec,{totalPctUsed:4,totalKgUsed:9,kgPerPct:2.25});
  assert.deepEqual(s.fuelStats().stats.sigma,{totalPctUsed:0,totalKgUsed:0,kgPerPct:1.25});
  assert.equal(s.db.prepare("SELECT count(*) AS n FROM readings WHERE topic='defro/peltec/_b_razp'").get().n,3);
});

test('a week of a pump that switches every few minutes is returned whole; a flapping one is refused', t=>{
  const {open}=fixture(t);const s=open();
  // The Sigma's pump: on and off about 330 times a day, with four other readings on the graph.
  for(let ts=NOW-7*86400, on=false, n=0; ts<=NOW; ts+=260) { on=!on; s.record('defro/sigma/1589',on?'ON':'OFF',ts); if(++n%500===0) s.flush(); }
  for(const cmd of ['157d','15b7','1614','15ac']) s.record('defro/sigma/'+cmd,'50',NOW-60);
  s.flush();
  const pump=s.readings({hours:168,boiler:'sigma',topics:'157d,15b7,1589,1614,15ac'}).series['defro/sigma/1589'];
  const switches=pump.filter((row,i)=>i>0&&row.value!==pump[i-1].value).length;
  assert.ok(switches>=2300,String(switches));
  assert.ok(pump.length<=8000);
  // A reading that changes every twenty seconds for a week is not a graph any more.
  for(let ts=NOW-7*86400, on=false, n=0; ts<=NOW; ts+=20) { on=!on; s.record('defro/agro/1589',on?'ON':'OFF',ts); if(++n%500===0) s.flush(); }
  s.flush();
  assert.throws(()=>s.readings({hours:168,boiler:'agro',topics:'1589'}),/Too many state changes/);
});

test('all graph ranges are bounded, selected by exact topic, and retain short state changes', t=>{
  const {open}=fixture(t);const s=open();
  for(let i=0;i<22000;i++) {
    s.record('defro/agro/157d',String(i%100),NOW-22000+i);
    s.record('defro/agro/1589',i===10001?'ON':'OFF',NOW-22000+i);
    if(i%400===0) s.flush();
  }
  s.flush();
  const data=s.readings({hours:6,boiler:'agro',topics:'157d,1589'});
  for(const rows of Object.values(data.series)) {
    assert.ok(rows.length<=2000);assert.equal(rows.at(-1).time,NOW-1);assert.ok(rows.every((r,i)=>!i||r.time>rows[i-1].time));
  }
  assert.ok(data.series['defro/agro/1589'].some(r=>r.time===NOW-11999&&r.value==='ON'));
  assert.ok(data.series['defro/agro/1589'].some(r=>r.time===NOW-11998&&r.value==='OFF'));
  assert.equal(Object.keys(s.readings({boiler:'agro',topics:'157d'}).series).length,1);
  for(const hours of ['nope',Infinity,0,169]) assert.throws(()=>s.readings({hours}),RangeError);
  assert.throws(()=>s.readings({boiler:'%'}),RangeError);
  assert.throws(()=>s.uptime(30),RangeError);
});

test('legacy rollback checkpoints committed readings before the old reader opens them', t=>{
  const {dataDir,open}=fixture(t);let s=open();s.record('defro/agro/157d','60');s.close();
  const result=spawnSync(process.execPath,[fileURLToPath(new URL('./prepare-legacy-rollback.js',import.meta.url)),dataDir]);
  assert.equal(result.status,0,result.stderr.toString());
  const disk=new DatabaseSync(path.join(dataDir,'readings.db'));
  assert.equal(disk.prepare('PRAGMA journal_mode').get().journal_mode,'delete');
  assert.equal(disk.prepare('PRAGMA user_version').get().user_version,0);
  disk.prepare('INSERT INTO readings (topic,value,ts) VALUES (?,?,?)').run('defro/agro/157d','61',NOW+1);
  disk.close();s=open();assert.equal(s.snapshot().topics['defro/agro/157d'].value,'61');
});

test('Onyx flag datapoints keep seven days and every short change, such as a one-cycle thermostat blip', async t=>{
  const {open}=fixture(t);const s=open();
  for(let i=0;i<2000;i++) {
    const ts=NOW-6*86400+i*33;
    s.record('defro/onyx/_40007',i===1000?'100':'0',ts);
    s.record('defro/onyx/_40016','10000100',ts);
    if(i%400===0) s.flush();
  }
  s.flush();await s.purge();
  const data=s.readings({hours:168,boiler:'onyx',topics:'_40007,_40016'});
  const blip=data.series['defro/onyx/_40007'].filter(r=>r.value==='100');
  assert.deepEqual(blip.map(r=>r.time),[NOW-6*86400+1000*33]);
  assert.ok(data.series['defro/onyx/_40016'].length>=1);
});

test('a gap clears the replay value but keeps its earlier history selectable', t => {
  const store = fixture(t).open();
  const topic = 'defro/onyx/_30017';
  store.record(topic,'52',NOW - 3*86400);
  store.record(topic,'',NOW);
  assert.ok(store.flush());
  assert.equal(store.snapshot().topics[topic],undefined);
  const query = {boiler:'onyx',topics:'_30017',hours:168};
  assert.deepEqual(store.readings(query,[topic]).series[topic],[{value:'52',time:NOW-3*86400}]);
  assert.deepEqual(store.readings({...query,hours:24},[topic]).series,{});
});
