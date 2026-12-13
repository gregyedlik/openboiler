import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Box3,Triangle,Vector3} from 'three';
import {STLLoader} from 'three/addons/loaders/STLLoader.js';
import {routes,plugs,assemblyOffsets,screwSeats,probes,pullUp} from './public/hardware/wires.js';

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
}

test('reference UTP colours match the plug contacts and exposed leads',()=>{
  const six=['White-orange','White-green','Blue','White-blue','Green','Orange'];
  const eight=['White-orange','Orange','White-green','Blue','White-blue','Green','White-brown','Brown'];
  for(const [id,pins] of Object.entries({onyx:[3,4,2],defro:[1,3,2,5,4],peltec:[1,2,3,4,3]})){
    const order=id==='peltec'?eight:six;
    assert.deepEqual(plugs[id].map(c=>c.name),order);
    const leads=routes[id]().filter(w=>w.external);
    assert.deepEqual(leads.map(w=>w.insulation.pin),pins);
    for(const lead of leads){
      const c=lead.insulation;
      assert.equal(c.color,lead.color);
      assert.equal(c.striped,c.name.startsWith('White-'));
      assert.ok(lead.label.includes(order[c.pin-1]));
    }
  }
});

test('buffer probes share the data, supply and ground pads and clear the three cable exits',()=>{
  const harness=routes.buffer();
  assert.equal(harness.length,16);
  assert.deepEqual(harness.filter(w=>w.group==='display').map(w=>w.pin),[22,24,25,26,27,36,38]);
  assert.deepEqual(probes.map(p=>p.name),['Top','Middle','Bottom']);
  for(const [i,probe] of probes.entries()){
    const leads=harness.filter(w=>w.group===probe.name);
    assert.deepEqual(leads.map(w=>w.pin),[34,36,38]);
    assert.ok(leads.every(w=>w.external&&w.path.getPoint(0).distanceTo(probe.path.getPoint(0))+w.radius<probe.radius));
    assert.equal(probe.x,[-7.25,5.75,18.75][i]);
    assert.ok(probe.path.getPoint(1).y>65);
  }
  for(const lead of harness){
    const end=lead.path.getPoint(1);
    assert.ok(end.distanceTo(new Vector3((lead.pin-30.5)*2.54,20.25,2.13))<1);
  }
  assert.ok(Math.abs(pullUp.left-8.89)<1e-6&&Math.abs(pullUp.right-13.97)<1e-6);
});

for(const [id,route] of Object.entries(routes)){
  const wires=route();
  if(id==='buffer'){
    for(const p of probes)wires.push({...p,label:p.name+' jacket',jacket:p.name});
  }
  // Sample the insulation against the actual seated print meshes. This checks
  // the illustration, not manufacturing tolerances or cable bend radii.
  test(id+' wire paths clear the enclosure and one another',()=>{
    const samples=wires.map(({path,radius,label,group,jacket})=>{
      const points=path.getSpacedPoints(200);
      assert.ok(points.every(p=>Number.isFinite(p.lengthSq())));
      return {points,radius,label,group,jacket,bounds:new Box3().setFromPoints(points).expandByScalar(radius)};
    });
    const tri=new Triangle(), box=new Box3(), nearest=new Vector3();
    for(const [part,offset] of Object.entries(assemblyOffsets[id])){
      const file=new URL('./public/hardware/'+id+'-'+part+'.stl',import.meta.url);
      const geometry=new STLLoader().parse(Uint8Array.from(readFileSync(file)).buffer);
      if(part==='lid'&&id!=='buffer')geometry.rotateY(Math.PI);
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
        // Conductors intentionally start just inside their own cable.
        const sharedEnd=a.jacket&&a.jacket===b.group;
        const limit=(a.radius+b.radius)**2;
        for(const p of a.points){
          if(b.bounds.distanceToPoint(p)>a.radius)continue;
          if(sharedEnd&&p.distanceTo(a.points[0])<2.5)continue;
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

test('bridge screw heads align with the 4.2 mm lid bores and clear the countersinks',()=>{
  assert.deepEqual(Object.keys(screwSeats).sort(),Object.keys(bridges).sort());
  for(const [id,[x,y,z]] of Object.entries(screwSeats)){
    const file=new URL('./public/hardware/'+id+'-lid.stl',import.meta.url);
    const geometry=new STLLoader().parse(Uint8Array.from(readFileSync(file)).buffer);
    const vertices=geometry.rotateY(Math.PI).translate(...assemblyOffsets[id].lid).attributes.position;
    const ring=[];
    for(let i=0;i<vertices.count;i++){
      const dx=vertices.getX(i)-x,dy=vertices.getY(i)-y;
      if(Math.abs(Math.hypot(dx,dy)-2.1)<.01)ring.push(vertices.getZ(i));
    }
    assert.ok(ring.length>=18,id);
    const depth=z-Math.max(...ring);
    assert.ok(depth>1.45 && depth<1.7,id);
  }
});
