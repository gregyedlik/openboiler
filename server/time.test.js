import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {runInNewContext} from 'node:vm';
import {spawnSync} from 'node:child_process';
const source=fs.readFileSync(new URL('./public/time.js',import.meta.url),'utf8');
const context={};runInNewContext(source,context);const time=context.BoilerTime;

test('Budapest clocks use each observation’s winter or summer offset',()=>{
  assert.equal(time.clock(Date.parse('2026-01-15T12:00:00Z')),'13:00:00');
  assert.equal(time.clock(Date.parse('2026-07-15T12:00:00Z')),'14:00:00');
  assert.equal(time.clock(Date.parse('2026-03-29T00:30:00Z')),'01:30:00');
  assert.equal(time.clock(Date.parse('2026-03-29T01:30:00Z')),'03:30:00');
  const summer=Date.parse('2026-10-25T00:30:00Z'),winter=Date.parse('2026-10-25T01:30:00Z');
  assert.equal(time.clock(summer),'02:30:00');assert.equal(time.clock(winter),'02:30:00');
  assert.notEqual(time.chartLabel(summer/1000),time.chartLabel(winter/1000));
  assert.equal(time.chartTime(summer/1000),'02:30');
});

test('day boundaries and chart dates follow Budapest midnight',()=>{
  assert.equal(time.clock(Date.parse('2026-07-15T22:00:00Z')),'00:00:00');
  assert.equal(time.dayKey(Date.parse('2026-07-15T22:00:00Z')),'16/07/2026');
  assert.equal(time.dayKey(Date.parse('2026-01-15T22:00:00Z')),'15/01/2026');
  assert.match(time.chartDay(Date.parse('2026-07-15T22:00:00Z')/1000),/16/);
});

test('displayed timestamps are identical on devices in different timezones',()=>{
  const outputs=['Pacific/Honolulu','Asia/Almaty','Europe/Budapest'].map(TZ=>{
    const child=spawnSync(process.execPath,['--input-type=commonjs','-e',source+`
      const dates=['2026-01-15T12:00:00Z','2026-07-15T22:00:00Z'].map(Date.parse);
      console.log(JSON.stringify(dates.map(ms=>[BoilerTime.clock(ms),BoilerTime.dateTime(ms),BoilerTime.dayKey(ms),BoilerTime.chartLabel(ms/1000),BoilerTime.chartTick(ms/1000,3)])));
    `],{env:{...process.env,TZ},encoding:'utf8'});
    assert.equal(child.status,0,child.stderr);return child.stdout;
  });
  assert.equal(outputs[0],outputs[1]);assert.equal(outputs[1],outputs[2]);
});

test('replay charts break at gaps and never connect consecutive weeks', () => {
  const points = [0,605,1210,1815,3025,3630].map(t => ({time:t,value:0}));
  delete points[1].value;
  const runs = time.replayRuns(points, {bucketSeconds:605,replayPhase:120,replaySeconds:3600});
  assert.deepEqual(Array.from(runs, run => Array.from(run,p => p.time)), [[0],[1210,1815],[3025],[3630]]);
});
