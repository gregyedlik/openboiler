import test from 'node:test';
import assert from 'node:assert/strict';
import {createThermostatCache} from './thermostats.js';

test('coalesces browser requests, preserves false and zero, expires cached observations on failure', async () => {
  let now=Date.parse('2026-09-06T12:00:00Z'), calls=0, fail=false;
  const observed=now;
  const get=createThermostatCache({url:'http://example.test', now:()=>now,
    fetchImpl:async (_url,options)=>{
      calls++; assert.equal(options.headers,undefined);
      if(fail) throw new Error('offline');
      return {ok:true,json:async()=>Array.from({length:7},(_,i)=>({id:String(i),temperature:20,observedAt:observed,relay_on:false,relayObservedAt:observed,target_temp:0,targetObservedAt:observed}))};
    }});
  const [a,b]=await Promise.all([get(),get()]);assert.equal(calls,1);assert.deepEqual(a,b);
  assert.equal(a[0].relay_on,false); assert.equal(a[0].target_temp,0);
  await get(); assert.equal(calls,1);
  now+=31000;fail=true;const cached=await get();assert.equal(cached[0].sourceUnavailable,true);
  assert.equal(cached[0].observedAt,observed);
  now+=46*60000;const expired=await get(); assert.equal(expired[0].temperature,null);assert.equal(expired[0].relay_on,null);assert.equal(expired[0].target_temp,null);
});

test('rejects an invalid initial response',async()=>{
  const broken=createThermostatCache({fetchImpl:async()=>({ok:true,json:async()=>({error:'bad'})})});
  await assert.rejects(broken,/Invalid/);
});

test('every boiler has the same fuel level card; the PelTec has no separate pellet tile',async()=>{
  const {readFile}=await import('node:fs/promises');
  const html=await readFile(new URL('./public/index.html',import.meta.url),'utf8');
  assert.equal(html.match(/class="label">Fuel level</g).length,1);
  assert.match(html,/elMap\[b\.prefix \+ "\/" \+ \(b\.fuelKey \|\| "16f1"\)\]/);
  const card=html.slice(html.indexOf('id: "peltec"'),html.indexOf('    },',html.indexOf('id: "peltec"')));
  assert.match(card,/fuelKey: "_b_razp"/);
  assert.equal(/label: "Pellets"/.test(card),false);
  // Fan speed is on the statistics page, not on the dashboard.
  assert.equal(/label: "Fan rpm"/.test(html),false);
});

test('takes as many rooms as the AC service publishes, and nothing that is not a list of rooms',async()=>{
  const feed=rooms=>createThermostatCache({fetchImpl:async()=>({ok:true,json:async()=>rooms})});
  const room=id=>({id,temperature:20,observedAt:Date.now()});
  for(const count of [1,7,13,40]) assert.equal((await feed(Array.from({length:count},(_,i)=>room('R'+i)))()).length,count);
  for(const bad of [[],Array.from({length:41},(_,i)=>room('R'+i)),[room('A'),null],[room('A'),{id:7}],'rooms'])
    await assert.rejects(feed(bad),/Invalid/);
});

test('boiler dashboard inline JavaScript remains valid', async()=>{
  const {readFile}=await import('node:fs/promises');const {Script}=await import('node:vm');
  const html=await readFile(new URL('./public/index.html',import.meta.url),'utf8');
  for(const match of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)) new Script(match[1]);
});

test('boiler cards show controls only for confirmed thermostats', async () => {
  const {readFile}=await import('node:fs/promises');
  const {runInNewContext}=await import('node:vm');
  const html=await readFile(new URL('./public/index.html',import.meta.url),'utf8');
  const start=html.indexOf('  var THERMO_IDS =');
  const end=html.indexOf('  function fetchThermostats()',start);
  const elements=new Map();
  const data=[true,false,null,true].map((capability,i)=>({
    id:String(i),hasThermostat:capability,temperature:20,observedAt:Date.now(),
    relay_on:i===3?null:false,relayObservedAt:Date.now(),
    target_temp:i===3?null:21,targetObservedAt:Date.now(),
  }));
  runInNewContext(await readFile(new URL('./public/time.js',import.meta.url),'utf8')+'\n'+html.slice(start,end)+'\nupdateThermostats(data);', {
    rowMode:false,BOILERS:[{thermostats:data.map(d=>({deviceId:d.id,label:d.id}))}],data,
    document:{getElementById(id){if(!elements.has(id)) elements.set(id,{});return elements.get(id);}},
  });
  assert.match(elements.get('thermo-0-status').innerHTML,/Target 21.0/);
  assert.match(elements.get('thermo-0-status').innerHTML,/Relay OFF/);
  assert.equal(elements.get('thermo-1-status').innerHTML,'');
  assert.equal(elements.get('thermo-2-status').innerHTML,'');
  assert.match(elements.get('thermo-3-status').innerHTML,/Relay unknown/);
  assert.match(elements.get('thermo-1').innerHTML,/20.0/);
});
