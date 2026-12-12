import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {runInNewContext, Script} from 'node:vm';
const context = {};
runInNewContext(fs.readFileSync(new URL('./public/command-evidence.js', import.meta.url),'utf8'), context);
const {notes, annotation, chartValue, unavailable} = context.BoilerCommandEvidence;

test('command fields do not present zero as a real temperature target', () => {
  for (const id of ['01f6','028e','02f7','0405']) {
    assert.equal(notes[id].unit, '');
    assert.match(notes[id].note, /separate from the current setting/);
    assert.equal(chartValue(id, '0'), 0);
  }
  assert.equal(chartValue('157e', '80'), 80);
});

test('unavailable sensor sentinels leave chart gaps, without removing real zero or negative temperatures', () => {
  assert.equal(annotation('166e','-200.0'),'Unavailable');
  assert.equal(chartValue('1614','-200.0'),null);
  assert.equal(chartValue('1681','-100'),null);
  for (const value of ['0','-5.5','-25','85']) {
    assert.equal(unavailable('1681',value),false);
    assert.equal(chartValue('1681',value),Number(value));
  }
});

test('enum names and signed hypotheses preserve unrecognized numbers and do not guess a scale', () => {
  assert.equal(annotation('15cd','3'),'Summer mode');
  assert.equal(annotation('1621','1'),'Monday');
  assert.equal(annotation('1624','2'),'Underfloor');
  assert.equal(annotation('1624','99'),null);

  assert.equal(annotation('157f','1'),null);
  assert.equal(notes['1591'].name, 'Ignition in progress');
  assert.equal(notes['1591'].confidence, 'inferred');
  assert.equal(annotation('1591', '0'), 'Inactive');
  assert.equal(annotation('1591', '1'), 'Active');
  assert.equal(annotation('1591', '2'), null);
  assert.equal(chartValue('1591', '1'), 1);
  for (const code of ['0363','0365','0367']) assert.equal(notes[code].confidence,'unresolved');
});

test('extinguishing annotations and signed heating-water adjustment preserve raw readings', () => {
  assert.equal(notes['1592'].name, 'Extinguishing in progress');
  assert.equal(notes['1592'].confidence, 'inferred');
  assert.equal(annotation('1592', '0'), 'Inactive');
  assert.equal(annotation('1592', '1'), 'Active');
  assert.equal(annotation('1592', '2'), null);
  assert.equal(chartValue('1592', '1'), 1);

  assert.equal(notes['1684'].name, 'Heating-water target adjustment');
  assert.equal(notes['1684'].confidence, 'inferred');
  assert.equal(annotation('1684', '65511'), '-25');
  assert.equal(annotation('1684', '0'), null);
  assert.equal(chartValue('1684', '65511'), -25);
  assert.equal(chartValue('1684', '32768'), -32768);
  assert.equal(chartValue('1684', '32767'), 32767);
  for (const value of ['65536', '2.5', 'bad']) {
    assert.equal(annotation('1684', value), null);
    assert.equal(chartValue('1684', value), null);
  }
});

test('clock, packed limits and malformed payloads are never plotted as scalar zero or partial numbers', () => {
  for (const value of ['09:33','10–99','','bad','9junk','NaN','Infinity','<img src=x>']) assert.equal(chartValue('1620',value),null);
  assert.equal(chartValue('1587','OFF'),0);
  assert.equal(chartValue('1587','ON'),1);
  const html = fs.readFileSync(new URL('./public/detail.html',import.meta.url),'utf8');
  for (const [,source] of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)) new Script(source);
});

test('Onyx readings are named, keep their numbers and say how far each name is verified', () => {
  for (const code of ['_30017', '_30005']) assert.equal(notes[code].confidence, 'checked');
  assert.equal(notes['_30017'].unit, '\u00B0C');
  assert.equal(annotation('_30001', '0'), 'Off');
  assert.equal(annotation('_30001', '5'), 'Running');
  assert.equal(annotation('_30001', '12'), null);
  assert.equal(annotation('_30002', '0'), 'No error');
  assert.equal(annotation('_30002', '12'), null);
  assert.equal(chartValue('_30017', '36'), 36);
  assert.equal(chartValue('_30025', '1650'), 1650);
  // Flag datapoints: one flag per digit from the right.
  assert.equal(annotation('_40007', '100'), 'No heat demand');
  assert.equal(annotation('_40007', '0'), 'Heat demand');
  assert.equal(annotation('_40016', '0'), 'Pump off');
  assert.equal(annotation('_40016', '10110'), 'Pump on, Auger on, Fan on');
  assert.equal(annotation('_40016', '10100'), 'Pump on, Fan on');
  assert.equal(annotation('_40016', '110'), 'Pump off, Auger on, Fan on');
  assert.equal(annotation('_40016', '10111'), 'Pump on, Auger on, Fan on, Igniter on');
  assert.equal(annotation('_40016', '11010100'), 'Pump on, Fan on, Cleaning, Cleaning motor on');
  assert.equal(annotation('_40016', '10010100'), 'Pump on, Fan on, Cleaning');
  assert.equal(annotation('_40007', '10000'), 'Heat demand, Water at set temperature');
  assert.equal(annotation('_40016', 'x'), null);
  const codes = ['30001','30002','30005','30017','30006','30012','30020','30025','30008','30011','30026','30084','50010','30033','40007','40016'];
  for (const code of codes) assert.ok(notes['_' + code] && notes['_' + code].name, code);
  // Every datapoint the firmware asks for has a row name.
  const firmware = fs.readFileSync(new URL('../protocols/onyx-queries.h', import.meta.url), 'utf8');
  const asked = [...new Set([...firmware.matchAll(/"[IA](\d{5})"/g)].map(match => match[1]))];
  assert.equal(asked.length, 17);
  // The one setting it reads is the power level, and no frame that would change a setting exists.
  assert.deepEqual([...firmware.matchAll(/"A(\d{5})"/g)].map(match => match[1]), ['20364']);
  assert.equal(/"B\d{5}"/.test(firmware), false);
  for (const code of asked) assert.ok(notes['_' + code], code);
});
