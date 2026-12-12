import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Storage } from './storage.js';
import { describeState, reportedState, PeltecAlarms, hasNewPeltecCode } from './alarms.js';

function fixture(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'defro-alarms-'));
  let now = 1788800000;
  const stores = [];
  t.after(() => { stores.forEach(s => s.close()); fs.rmSync(dataDir, { recursive: true, force: true }); });
  return { dataDir, advance: seconds => now += seconds,
    open() { const s = new Storage({ dataDir, now: () => now, logger: { error() {} } }); stores.push(s); return s; } };
}

test('alarm candidates stay provisional; ordinary nonzero and unknown states are distinct', () => {
  for (const code of ['9','10','11','14','17']) {
    assert.equal(describeState(code).kind, 'possible-alarm');
    assert.equal(describeState(code).verified, false);
  }
  assert.equal(describeState('10').label, describeState('14').label); // Conflicting sensor identities.
  for (const code of ['0','2','49','80','82','130']) assert.equal(describeState(code).kind, 'state');
  for (const code of ['39','41','65535']) assert.equal(describeState(code).kind, 'unknown');
  for (const code of ['', '0junk','9.5','-1','65536',' 0',null,0]) assert.equal(describeState(code).kind, 'unavailable');
});

test('Overtemperature state 11 uses the controller label and preserves its raw code',t=>{
  const s=fixture(t).open();
  s.record('defro/duo-uni/157c','11');s.flush();
  const state=s.alarms().current['duo-uni'];
  assert.equal(state.code,11);assert.equal(state.hex,'0x000b');
  assert.equal(state.label,'Heating water too hot');
  assert.equal(state.evidence,'field-identification');assert.equal(state.verified,false);
  assert.equal(s.alarms().history[0].rawValue,'11');
  assert.equal(s.alarms().history[0].label,'Heating water too hot');
  s.record('defro/duo-uni/157d','40.0');
  assert.equal(s.alarms().current['duo-uni'].code,11);
});

test('Agro failed ignition uses the same label in current state and saved history', t => {
  const s = fixture(t).open();
  s.record('defro/agro/157c', '17');
  s.flush();

  const { current, history } = s.alarms();
  for (const state of [current.agro, history[0]]) {
    assert.equal(state.label, 'Ignition failed');
    assert.equal(state.hex, '0x0011');
    assert.equal(state.kind, 'possible-alarm');
    assert.equal(state.verified, false);
  }
});

test('silence retains possible alarm and never implies cleared; source freshness stays unverified', () => {
  const s = reportedState({ value:'9', ts:100 }, 221);
  assert.equal(s.kind, 'possible-alarm'); assert.equal(s.stale, true);
  assert.equal(reportedState({ value:'9', ts:221 }, 221).sourceFreshness, 'unverified');
  assert.equal(reportedState(undefined, 221).kind, 'unavailable');
});

test('thermal contact state 24 requires a controller report', t => {
  const s = fixture(t).open();
  s.record('defro/agro/157d','96.0');
  assert.equal(s.alarms().current.agro.kind,'unavailable');
  s.record('defro/agro/157c','24');
  const state = s.alarms().current.agro;
  assert.equal(state.hex,'0x0018');
  assert.equal(state.kind,'possible-alarm');
  assert.equal(state.label,'Thermal cutout open');
  assert.equal(state.evidence,'field-identification');
  assert.equal(state.verified,false);
  s.record('defro/agro/157d','40.0');
  assert.equal(s.alarms().current.agro.code,24); // Cooling is not a reported contact closure.
  assert.equal(describeState('20').kind,'unknown'); // Motor thermal protection in related table.
  assert.equal(describeState('36').kind,'unknown'); // Decimal 24 is not hex 24.
  s.flush();
  assert.equal(s.alarms().history[0].rawValue,'24');
  assert.equal(s.alarms().history[0].label,'Thermal cutout open');
});

test('preserves same-second transitions, deduplicates repeated reports, survives restart and separates gaps', t => {
  const f = fixture(t); let s = f.open();
  for (const v of ['0','9','9','14','0']) s.record('defro/agro/157c',v);
  s.flush();
  assert.deepEqual(s.alarms().history.map(r => r.code), [0,14,9,0]);
  s.close(); s = f.open();
  s.record('defro/agro/157c','0'); s.flush();
  assert.equal(s.alarms().history.length,4);
  f.advance(121); s.record('defro/agro/157c','0'); s.flush();
  assert.equal(s.alarms().history.length,5);
  s.record('defro/agro/157c',''); s.flush();
  assert.equal(s.alarms().current.agro.kind,'unavailable');
  assert.equal(s.alarms().history[0].kind,'unavailable');
  assert.equal(s.alarms().current.sigma.receivedAt,null);
});

test('other telemetry queue overflow cannot erase an alarm transition', t => {
  const s = fixture(t).open();
  s.record('defro/agro/157c','9');
  for (let i=0; i<1100; i++) s.record('defro/agro/157d',String(i));
  s.record('defro/agro/157c','0'); s.flush();
  assert.deepEqual(s.alarms().history.map(r => r.code), [0,9]);
  assert.equal(s.alarms().droppedSinceRestart,0);
});

test('failed writes retain alarm queue and retry atomically without duplicate runs', t => {
  const f = fixture(t), s = f.open();
  const lock = new DatabaseSync(path.join(f.dataDir,'readings.db'));
  lock.exec('BEGIN IMMEDIATE');
  s.record('defro/agro/157c','9'); s.record('defro/agro/157c','0');
  assert.equal(s.flush(),false); assert.equal(s.alarms().storageOk,false);
  assert.equal(s.alarms().pending,2);
  lock.exec('ROLLBACK'); lock.close();
  s.flush(); s.flush();
  assert.equal(s.alarms().history.length,2);
});

test('alarm overflow is bounded and visible, and history queries validate/paginate', t => {
  const s = fixture(t).open();
  for (let i=0; i<1100; i++) s.record('defro/agro/157c',String(i%2));
  assert.equal(s.alarms().pending,1000);
  assert.equal(s.alarms().droppedSinceRestart,100); s.flush();
  const first = s.alarms({boiler:'agro',limit:2});
  const next = s.alarms({boiler:'agro',limit:2,before:first.nextCursor});
  assert.ok(next.history[0].id < first.history[1].id);
  assert.equal(s.alarms({boiler:'sigma'}).history.length,0);
  for (const query of [{boiler:'nope'},{boiler:['agro']},{limit:0},{limit:501},{before:0},{before:'oops'}]) assert.throws(() => s.alarms(query),RangeError);
});

test('graph retention does not purge state history and 90-day purge retains each latest report', async t => {
  const f = fixture(t), s = f.open();
  s.record('defro/agro/157c','9'); s.flush();
  s.record('defro/agro/157c','0'); s.record('defro/sigma/157c','14'); s.flush();
  f.advance(2*86400); await s.purge();
  assert.equal(s.db.prepare('SELECT COUNT(*) n FROM readings').get().n,0);
  assert.equal(s.alarms().history.length,3);
  f.advance(90*86400); await s.purge();
  assert.deepEqual(s.alarms().history.map(r=>r.code),[14,0]);
  assert.equal(s.alarms().current.sigma.kind,'possible-alarm');
  assert.equal(s.alarms().current.sigma.stale,true);
});

test('alert history filters before pagination without filtering current reports', t => {
  const s = fixture(t).open();
  s.record('defro/agro/157c', '0017');
  s.record('defro/duo-uni/157c', '39');
  for (const value of ['49', '2', '0', '']) s.record('defro/duo-uni/157c', value);
  s.flush();

  const first = s.alarms({ filter: 'alerts', limit: 1 });
  assert.deepEqual(Object.keys(first.current), ['agro','sigma','duo-uni','onyx','peltec']);
  assert.equal(first.history[0].kind, 'unknown');
  assert.equal(first.nextCursor, first.history[0].id);
  const second = s.alarms({ filter: 'alerts', limit: 1, before: first.nextCursor });
  assert.equal(second.history[0].code, 17);
  assert.equal(second.nextCursor, null);
  assert.equal(s.alarms({ filter: 'alerts', boiler: 'sigma' }).history.length, 0);
  assert.equal(s.alarms().history.length, 6);
  assert.throws(() => s.alarms({ filter: ['alerts'] }), RangeError);
});

test('the Onyx reports an error number: zero is quiet, listed numbers are alarms, others unknown', t => {
  assert.equal(describeState('0', 'onyx').kind, 'state');
  const failed = describeState('12', 'onyx');
  assert.deepEqual([failed.kind, failed.label, failed.codeText, failed.hex, failed.verified],
    ['possible-alarm', 'Er12 · Shutdown after ignition failure', 'Er12', null, false]);
  assert.equal(describeState('4', 'onyx').label, 'Er04 · Shutdown due to high water temperature');
  for (const code of ['13', '58', '110']) assert.equal(describeState(code, 'onyx').kind, 'unknown');
  assert.equal(describeState('99', 'onyx').codeText, 'Er99');
  for (const code of ['', 'Er12', '1.5', '-1', null, 12]) assert.equal(describeState(code, 'onyx').kind, 'unavailable');
  // The same number means something else on a Defro controller, and the reverse.
  assert.equal(describeState('12').kind, 'unknown');
  assert.equal(describeState('2', 'onyx').kind, 'possible-alarm');
  assert.equal(describeState('2').kind, 'state');

  const s = fixture(t).open();
  s.record('defro/onyx/_30002', '0'); s.record('defro/onyx/_30017', '36'); s.record('defro/onyx/157c', '9');
  s.record('defro/agro/157c', '2'); s.record('defro/agro/_30002', '12');
  s.flush();
  assert.equal(s.alarms().current.onyx.kind, 'state');
  s.record('defro/onyx/_30002', '12'); s.flush();
  const { current, history } = s.alarms({ filter: 'alerts' });
  assert.equal(current.onyx.label, 'Er12 · Shutdown after ignition failure');
  assert.equal(current.agro.kind, 'state');
  assert.deepEqual(history.map(r => [r.boiler, r.rawValue, r.label]), [['onyx', '12', 'Er12 · Shutdown after ignition failure']]);
  assert.deepEqual(s.alarms().history.map(r => [r.boiler, r.rawValue]), [['onyx', '12'], ['agro', '2'], ['onyx', '0']]);
  assert.ok(s.snapshot().boilerActivity.onyx > 0);
});

test('PelTec codes that appeared and have not passed make one alarm reading', () => {
  const alarms = new PeltecAlarms();
  assert.equal(alarms.value(), '0');
  // Not about alarms: ordinary values and information codes.
  for (const topic of ['defro/peltec/_b_tk1', 'defro/peltec/_i8', 'defro/peltec/_e', 'defro/peltec/_ex1', 'defro/agro/_e18',
    'defro/peltec/_se00', 'defro/peltec/_e1234']) assert.equal(alarms.observe(topic, 'A'), null, topic);
  assert.equal(alarms.observe('defro/peltec/_w1', 'A'), 'W1');
  assert.equal(alarms.observe('defro/peltec/_e18', 'A 2026-12-08 12:00'), 'E18 W1');   // errors first
  assert.equal(alarms.observe('defro/peltec/_e18', 'A'), 'E18 W1');                    // a repeat changes nothing
  assert.equal(alarms.observe('defro/peltec/_e29_2', '1'), 'E18 E29-2 W1');            // as the manual prints sub-codes
  assert.equal(alarms.observe('defro/peltec/_w2_1', 'A'), 'E18 E29-2 W1 W2_1');
  assert.equal(alarms.observe('defro/peltec/_e8', 'A'), 'E8 E18 E29-2 W1 W2_1');       // by number, not by text
  // The heartbeat repeats the reading without changing it.
  assert.equal(alarms.observe('defro/peltec/_link', '14'), 'E8 E18 E29-2 W1 W2_1');
  for (const passed of ['P', 'p', 'P 2026-12-08 12:05', '0', '']) {
    alarms.observe('defro/peltec/_e18', 'A');
    assert.equal(alarms.observe('defro/peltec/_e18', passed), 'E8 E29-2 W1 W2_1', JSON.stringify(passed));
  }
  // A restart continues from the stored reading; an unreadable one starts empty.
  assert.equal(new PeltecAlarms('E8 W1').observe('defro/peltec/_e8', 'P'), 'W1');
  assert.equal(new PeltecAlarms('W1').observe('defro/peltec/_w1', 'P'), '0');
  for (const stored of [undefined, null, '', '0', 'garbage', 'E8  W1', 12]) assert.equal(new PeltecAlarms(stored).value(), '0');
  const full = new PeltecAlarms();
  for (let code = 1; code <= 40; code++) full.observe('defro/peltec/_e' + code, 'A');
  assert.equal(full.value().split(' ').length, 24);
});

test('the PelTec alarm reading is described with the manual\'s codes', () => {
  assert.deepEqual(describeState('0', 'peltec'), { code: 0, hex: null, codeText: '0', kind: 'state', label: 'No error reported', verified: false });
  const one = describeState('E36', 'peltec');
  assert.deepEqual([one.kind, one.code, one.codeText, one.label, one.verified], ['possible-alarm', 'E36', 'E36', 'E36 · Wi-Fi communication fault', false]);
  assert.equal(describeState('E18 E29-2 W1', 'peltec').label, 'E18 · No flame during ignition; E29-2 · Heating circuit 2 sensor; W1 · Fuel level');
  // A code the manual does not list is still what the controller reported.
  assert.deepEqual([describeState('E77', 'peltec').kind, describeState('E77', 'peltec').label], ['possible-alarm', 'E77']);
  for (const value of ['', 'E', 'e36', 'E36,W1', ' E36', '12', null, 0]) assert.equal(describeState(value, 'peltec').kind, 'unavailable');
  // Defro state words stay Defro state words.
  assert.equal(describeState('E36').kind, 'unavailable');
  assert.equal(hasNewPeltecCode(undefined, 'E36'), true);
  assert.equal(hasNewPeltecCode('0', 'W1'), true);
  assert.equal(hasNewPeltecCode('W1', 'E18 W1'), true);
  assert.equal(hasNewPeltecCode('E18 W1', 'W1'), false);
  assert.equal(hasNewPeltecCode('E18 W1', 'E18 W1'), false);
  assert.equal(hasNewPeltecCode('E18', '0'), false);
});

test('PelTec alarm readings are current and kept as history like the other boilers\'', t => {
  const f = fixture(t), s = f.open();
  s.record('defro/peltec/_alarm', '0');
  f.advance(30); s.record('defro/peltec/_alarm', 'W1');
  f.advance(30); s.record('defro/peltec/_alarm', 'W1');
  f.advance(30); s.record('defro/peltec/_alarm', 'E22 W1');
  s.flush();
  let data = s.alarms({ boiler: 'peltec' });
  assert.equal(data.current.peltec.label, 'E22 · Fuel level; W1 · Fuel level');
  assert.equal(data.current.peltec.stale, false);
  assert.deepEqual(data.history.map(r => r.rawValue), ['E22 W1', 'W1', '0']);
  assert.deepEqual(s.alarms({ boiler: 'peltec', filter: 'alerts' }).history.map(r => r.rawValue), ['E22 W1', 'W1']);
  // Without the box's heartbeat the reading goes stale.
  f.advance(121);
  assert.equal(s.alarms({ boiler: 'peltec' }).current.peltec.stale, true);
});
