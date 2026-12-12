import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Box3,Triangle,Vector3} from 'three';
import {STLLoader} from 'three/addons/loaders/STLLoader.js';
import {routes,assemblyOffsets} from './public/hardware/wires.js';

const bridges={
  onyx:['GPIO 18','GPIO 19'],
  defro:['GP1','GP0'],
  peltec:['GPIO 19','GPIO 18'],
};

for(const [id,[rx,tx]] of Object.entries(bridges)){
  const wires=routes[id]();
  test(id+' harness covers the external leads, serial jumpers and converter outputs',()=>{
    const buck=id!=='onyx';
    assert.equal(wires.filter(w=>w.external).length,buck?5:3);
    assert.equal(wires.filter(w=>!w.external).length,buck?6:4);
    assert.equal(new Set(wires.map(w=>w.label)).size,wires.length);
    const signals=wires.filter(w=>w.kind==='signal'&&!w.external);
    assert.equal(signals.length,2);
    assert.ok(signals.some(w=>w.label.endsWith('→ '+rx)));
    assert.ok(signals.some(w=>w.label.startsWith(tx+' →')));
    for(const kind of ['power','ground']){
      assert.equal(wires.filter(w=>w.kind===kind&&!w.external).length,buck?2:1);
    }
  });

  // Sample the insulation against the actual seated print meshes. This checks
  // the illustration, not manufacturing tolerances or cable bend radii.
  test(id+' wire paths clear the enclosure and one another',()=>{
    const samples=wires.map(({path,radius,label})=>{
      const points=path.getSpacedPoints(200);
      assert.ok(points.every(p=>Number.isFinite(p.lengthSq())));
      return {points,radius,label,bounds:new Box3().setFromPoints(points).expandByScalar(radius)};
    });
    const tri=new Triangle(), box=new Box3(), nearest=new Vector3();
    for(const [part,offset] of Object.entries(assemblyOffsets[id])){
      const file=new URL('./public/hardware/'+id+'-'+part+'.stl',import.meta.url);
      const geometry=new STLLoader().parse(Uint8Array.from(readFileSync(file)).buffer);
      if(part==='lid')geometry.rotateY(Math.PI);
      const vertices=geometry.translate(...offset).attributes.position;
      for(let i=0;i<vertices.count;i+=3){
        tri.setFromAttributeAndIndices(vertices,i,i+1,i+2);
        box.setFromPoints([tri.a,tri.b,tri.c]);
        for(const wire of samples){
          if(!wire.bounds.intersectsBox(box))continue;
          for(const p of wire.points){
            if(box.distanceToPoint(p)>wire.radius)continue;
            assert.ok(tri.closestPointToPoint(p,nearest).distanceTo(p)>=wire.radius,wire.label+' intersects '+part);
          }
        }
      }
    }
    for(const [index,a] of samples.entries()){
      for(const b of samples.slice(0,index)){
        if(!a.bounds.intersectsBox(b.bounds))continue;
        const limit=(a.radius+b.radius)**2;
        for(const p of a.points){
          if(b.bounds.distanceToPoint(p)>a.radius)continue;
          assert.ok(b.points.every(q=>p.distanceToSquared(q)>=limit),a.label+' overlaps '+b.label);
        }
      }
    }
  });
}

test('both compact C6 boards use the same illustrative signal and power pads',()=>{
  function pads(id,x,y,z){
    const harness=routes[id]().filter(w=>!w.external&&!w.label.includes("Mini 560"));
    return ['GPIO 18','GPIO 19','C6 3V3','C6 GND'].map(pin=>{
      const wire=harness.find(w=>w.label.includes(pin));
      return wire.path.getPoint(1).sub(new Vector3(x,y,z)).toArray().map(n=>n.toFixed(2));
    });
  }
  assert.deepEqual(pads('onyx',-16,3,4),pads('peltec',25.5,8.5,5.25));
});
