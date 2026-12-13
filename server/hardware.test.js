import test from 'node:test';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {describeState} from './alarms.js';

const asset = name => readFileSync(new URL('./public/hardware/'+name,import.meta.url));
for (const [id,size] of Object.entries({
  'buffer-tray':[64.11892,111,3.9], 'buffer-lid':[61.01548,101,16],
  'onyx-tray':[57,62,22.4], 'onyx-lid':[59.6,64.6,12.9],
  'peltec-tray':[81,85.5,28], 'peltec-lid':[84,59.5,34.2],
  'defro-tray':[81,85.5,6.4], 'defro-lid':[84,59.5,34.2],
})) {
  test(id+' STL has the intended dimensions and a closed oriented surface',()=>{
    const bytes=asset(id+'.stl');
    const count=bytes.readUInt32LE(80);
    assert.equal(bytes.length,84+50*count);
    const edges=new Set(),lo=[Infinity,Infinity,Infinity],hi=lo.map(n=>-n);
    for(let i=0;i<count;i++){
      const points=[0,1,2].map(j=>{
        const offset=84+i*50+12+j*12;
        return [0,1,2].map(k=>{
          const value=bytes.readFloatLE(offset+k*4);
          assert.ok(Number.isFinite(value));
          lo[k]=Math.min(lo[k],value);hi[k]=Math.max(hi[k],value);
          return value;
        }).join(',');
      });
      for(let j=0;j<3;j++){
        const a=points[j],b=points[(j+1)%3];
        assert.notEqual(a,b);assert.ok(!edges.has(a+'|'+b));
        edges.add(a+'|'+b);
      }
    }
    for(const edge of edges)assert.ok(edges.has(edge.split('|').reverse().join('|')));
    for(let k=0;k<3;k++)assert.ok(Math.abs(hi[k]-lo[k]-size[k])<.001);
  });
}
test('wiring drawings include the correct receiver pin and valid direction arrows',()=>{
  for(const [name,rx] of Object.entries({onyx:'GPIO 18',peltec:'GPIO 19',defro:'GP1'}))
    for(const suffix of ['','-mobile']){
      const svg=asset(name+suffix+'.svg').toString();
      assert.ok(svg.includes(rx+' · RX'));
      assert.doesNotMatch(svg,/--\d/);
    }
});
test('controller codes retain their identifiers alongside English labels',()=>{
  assert.equal(describeState('17','agro').label,'Ignition failed');
  assert.equal(describeState('48','onyx').label,'Er48 · Feed rate below target');
  assert.equal(describeState('E30-8 W6','peltec').label,'E30-8 · Heating circuit 8 room adjuster; W6 · Return temperature low');
});
test('the two Mini 560 PRO bridges retain distinct signal paths and power notes',()=>{
  for(const suffix of ['','-mobile']){
    const defro=asset('defro'+suffix+'.svg').toString();
    const peltec=asset('peltec'+suffix+'.svg').toString();
    for(const drawing of [defro,peltec]){
      for(const token of ['Mini 560 PRO','IN+','IN−','OUT+ · 5 V','OUT−','3V3'])
        assert.ok(drawing.includes(token),token);
      assert.doesNotMatch(drawing,/stroke-dasharray="-|separately powered|Isolate/);
    }
    assert.match(defro,/MAX3232.*reference build.*VSYS/s);
    assert.match(peltec,/RS-485.*PRG232.*same UTP cable.*12 V.*5 V input/s);
    assert.doesNotMatch(peltec,/proposed|test used USB/i);
    assert.match(peltec,/Blue \(4\) and white-blue \(5\) both measured.*\+12 V relative to brown \(8\)/s);
    assert.match(peltec,/1 White-orange · A\+.*2 Orange · B−.*3 White-green · GND/s);
    for(const id of ['onyx','defro','peltec']){
      assert.match(asset(id+suffix+'.svg').toString(),/stroke-dasharray="6 6"/);
    }
    assert.match(peltec,/TXD.*GPIO 18 · TX/s);
    assert.doesNotMatch(peltec,/MAX3232|VSYS|TXD disconnected/i);
    assert.doesNotMatch(asset('onyx'+suffix+'.svg').toString(),/Mini 560 PRO/);
  }
});
