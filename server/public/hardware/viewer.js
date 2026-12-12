import * as T from 'three';
import {routes,assemblyOffsets,screwSeats} from './wires.js';
import {OrbitControls} from '../vendor/OrbitControls.js';
import {STLLoader} from '../vendor/STLLoader.js';

const $ = id => document.getElementById(id);
const stage = $('canvas');
const embedded=document.documentElement.classList.contains('embed');
const models = {
  buffer: {
    files:'buffer', tray:[0,-55.5,0], lid:[0,-55.5,3.9], lift:58, span:135, color:0xe9a33b,
    title:'Buffer tank monitor', sub:'Three DS18B20 probes', board:'Pico 2 W', converter:'ST7789',
    description:'A portrait display shows temperatures at the top, middle and bottom of the tank. Two cable ties hold the cover to the tray.',
    shell:'Two cable ties secure the cover beside the 25 × 50 mm window. The hole in the upper tab is for mounting.',
    boardNote:'The Pico reads three probes on GP28 and drives the display over SPI.',
    note:'Original Fusion geometry · 64.12 × 111 × 19.9 mm assembled. Board positions are illustrative. Check support under the raised cover before slicing.',
  },
  onyx: {
    files:'onyx', title:'Onyx bridge', sub:'Mareli Onyx Hydro · 24 kW', board:'ESP32-C6', converter:'HW-044',
    description:'A single screw holds the lid and tray against the wall. Two cable ties take the strain off the boards.',
    shell:'The skirt overlaps the tray by 5 mm. A recessed screw seat lines up with the tray post.',
    boardNote:'The ESP32-C6 reads the Tiemme controller and forwards readings to the local MQTT broker.',
    ...assemblyOffsets.onyx, lift:55, span:120, color:0xf1e9d9,
  },
  defro: {
    files:'defro', ...assemblyOffsets.defro,lift:64,span:137,color:0xefad43,
    shell:'The skirt overlaps the tray. Its feet stand 5 mm below the tray and the raised lip surrounds the UTP cable.',
    title:'DEFRO bridge', sub:'TECH RS · K1Pv4', board:'Pico 2 W',converter:'MAX3232',
    description:'One UTP cable carries TECH RS data and power. Two ties hold its jacket on the tongue. The Mini 560 PRO supplies the Pico with 5 V.',
    power:'The fixed 5 V Mini 560 PRO feeds VSYS on the Pico 2 W from the K1Pv4 supply. The Pico supplies 3.3 V to the MAX3232.',
    boardNote:'The Pico 2 W checks TECH RS frames and publishes raw command values over Wi-Fi.',
  },
  peltec: {
    files:'peltec', ...assemblyOffsets.peltec,lift:65,span:136,color:0x84b9bf,
    shell:'Both dividers rise 27 mm above the floor, leaving 0.4 mm under the lid. Route wires around their ends. The skirt overlaps the continuous rim and forms 5 mm feet.',
    title:'PelTec bridge', sub:'Centrometal PelTec · 24 kW', board:'ESP32-C6',converter:'PRG232',
    description:'One UTP cable carries RS-485 data to the PRG232 and power to the Mini 560 PRO. The cover encloses USB-C with no opening in the front wall.',
    boardNote:'GPIO 19 receives data from the PRG232 RXD pad. GPIO 18 sends data to its TXD pad.',
    power:'Proposed supply from the RJ45 socket via the 5 V Mini 560 PRO. The signal test used USB power. Check the socket current limit and board input first.',
    note:'First fit · 84 × 87 × 34.2 mm with feet. Check the 5 mm cable opening. No dust rating. Wiring is illustrative and the RJ45 supply is unverified.',
  },
};
const defaultNote = 'The tray and lid use the print geometry. Board pads, wire colours and routes are illustrative. See the diagram for connections.';
let renderer, camera, scene, controls, assembly, lid, pcbs, tray, shadow;
let active='onyx', mode='open', focus='', version=0, motion=0;
const loader=new STLLoader();
const metal=0xc9d1da, graphite=0x20262d, gold=0xf3bd59;
function solid(parent, geometry, color, x, y, z, shine=0) {
  const mesh = new T.Mesh(geometry,new T.MeshStandardMaterial({color,roughness:.65,metalness:shine}));
  mesh.position.set(x,y,z);
  mesh.castShadow=mesh.receiveShadow=true;
  parent.add(mesh);
  return mesh;
}
function block(parent,x,y,z,w,h,d,c,shine=0) {
  return solid(parent,new T.BoxGeometry(w,h,d),c,x,y,z,shine);
}
function pad(parent,x,y,z,r,h,c) {
  const mesh=solid(parent,new T.CylinderGeometry(r,r,h,18),c,x,y,z,.26);
  mesh.rotation.x=Math.PI/2;
}
function board(group,x,y,z,w,h,variant) {
  const g=new T.Group();
  group.add(g);g.position.set(x,y,z);
  const radio=variant!=='converter';
  block(g,0,0,0,w,h,1.3,radio?0x175842:0x155098);
  if(radio){
    const pico=variant==='pico', count=pico?20:9;
    for(const dir of [-1,1]) for(let i=0;i<count;i++){
      const y=(i-(count-1)/2)*2.54;
      pad(g,dir*(w/2-1.25),y,.7,.88,.15,gold);
      pad(g,dir*(w/2-1.25),y,.81,.45,.12,graphite);
    }
    const usbY=-h/2+(pico?1:0);
    block(g,0,usbY,2.1,8.5,6,3,metal,.45);
    block(g,0,usbY-3,2,7,.2,1.9,graphite);
    block(g,0,-.8,1.4,pico?7:10,pico?7:9,1.5,graphite);
    block(g,0,h/2-7,1.55,11.8,10,1.8,metal,.42);
    block(g,0,h/2-1.4,1,9,2.2,.55,graphite);
    if(pico)block(g,0,-11,1.6,4,4,2,0xf5ebca);
    for(let i=0;i<8;i++)for(const dir of [-1,1])
      block(g,dir*(w/2-3.8),i*1.6-h/2+5,1.05,1,.85,.8,i%2?0xc99343:metal,.2);
  } else {
    // DE-9 socket and small components are visual guides, not manufacturing dimensions.
    block(g,0,-h/2+6,6,w-1,12,10.5,metal,.4);
    block(g,0,-h/2-.5,6,18,2,8,graphite);
    for(let j=0;j<2;j++)for(let i=0;i<5-j;i++){
      const pin=solid(g,new T.CylinderGeometry(.7,.7,.35,14),gold,(i-2+j/2)*3.2,-h/2-1.6,4.6+j*2.7,.3);
      pin.castShadow=false;
    }
    for(const dir of [-1,1])solid(g,new T.CylinderGeometry(2.2,2.2,4,6),metal,dir*12.3,-h/2-1,6,.45);
    block(g,0,3,1.65,7,9,2,graphite);
    for(const dir of [-1,1])for(let i=0;i<8;i++)block(g,4*dir,i+0.1,1,1.7,.43,.48,metal,.5);
    for(const dir of [-1,1])for(let i=0;i<3;i++){
      block(g,10*dir,i*3.4,1.4,3.8,1.8,1.4,0xd4a263);
      for(const sign of [-1,1])block(g,10*dir+sign*1.8,i*3.4,1.4,.55,1.85,1.45,metal);
    }
    for(let i=0;i<4;i++){
      block(g,(i-1.5)*2.54,h/2-2,2,2.5,2.5,2.6,graphite);
      block(g,(i-1.5)*2.54,h/2-2,5,.65,.65,6,gold,.4);
    }
  }
  return g;
}
function moduleBoard(parent,name,x,y,z,width,length,color){
  const g=new T.Group();
  g.name=name;g.position.set(x,y,z);parent.add(g);
  block(g,0,0,0,width,length,1.2,color);
  return g;
}
function contacts(g,y,count,pitch){
  for(let i=0;i<count;i++){
    const x=(i-(count-1)/2)*pitch;
    pad(g,x,y,.65,1.1,.12,gold);
    pad(g,x,y,.73,.6,.08,graphite);
  }
}
function chip(g,y,pins){
  block(g,0,y,1.45,4,pins*1.27,1.7,graphite);
  for(const side of [-1,1])for(let i=0;i<pins;i++)
    block(g,side*2.6,y+(i-(pins-1)/2)*1.27,1,1.3,.52,.56,metal,.45);
}
function buck(parent,x,y,z){
  const g=moduleBoard(parent,'power',x,y,z,18,33,0x713e91);
  contacts(g,-14.5,3,5.08);contacts(g,14.5,2,10.16);
  chip(g,-6.8,4);
  block(g,0,4.2,2.7,10,10,4.2,0x424650);
  pad(g,0,4.2,4.76,4.25,.12,0x636872);
  for(const side of [-1,1]){
    for(const y of [-7,-2,3,8]){
      block(g,side*6.8,y,1.45,1.9,3.2,1.7,0xd3a86f);
      for(const end of [-1,1])block(g,side*6.8,y+end*1.42,1.46,2,.48,1.76,metal,.45);
    }
    block(g,side*2.2,11.4,1.05,2.8,1.3,.9,metal);
  }
}
function prg232(parent){
  const g=moduleBoard(parent,'hw',-26,15.9,5.2,15.22,42.8,0x155098);
  contacts(g,-19.5,3,5.08);contacts(g,19.5,4,2.54);
  chip(g,-5,4);chip(g,7,7);
  for(const side of [-1,1]){
    block(g,side*3.5,-13.6,1.6,3.5,4,2,graphite);
    block(g,side*3.5,15,1.15,2.2,1.5,1.1,side<0?0xe97c48:0x9aca65);
    for(let i=0;i<8;i++)block(g,side*5.4,i*2.8-9,1,1.6,1,.8,i%2?metal:0xcfa560);
  }
}
function woodScrew(parent,[x,y,z,length]){
  const screw=new T.Group();
  screw.name='wood-screw';
  screw.position.set(x,y,z);
  parent.add(screw);
  const zinc=0xb3bac3;
  const profile=[[0,-length],[1.22,-length+3],[1.22,-3],[1.75,-2.25],[3.75,-.25],[3.75,-.1],[3.65,0]];
  const turned=new T.LatheGeometry(profile.map(([r,h])=>new T.Vector2(r,h)),48);
  solid(screw,turned,zinc,0,0,0,.42).rotation.x=Math.PI/2;
  const top=new T.Shape();
  top.absarc(0,0,3.65,0,Math.PI*2,false);
  const drive=new T.Path();
  drive.moveTo(.62,-.62);
  for(let i=0;i<4;i++){
    const angle=i*Math.PI/2;
    const c=Math.cos(angle),s=Math.sin(angle);
    for(const [u,v] of [[2.28,-.43],[2.28,.43],[.62,.62]]){
      drive.lineTo(u*c-v*s,u*s+v*c);
    }
  }
  drive.closePath();
  top.holes.push(drive);
  const cap=solid(screw,new T.ShapeGeometry(top,24),0xd6dae0,0,0,0,.32);
  cap.rotation.z=.36;
  pad(screw,0,0,-.18,3.52,.13,0x292b31);
  const helix=[];
  for(let k=0;k<=240;k++){
    const h=-length+3+k*(length-6)/240;
    helix.push(new T.Vector3(1.45*Math.cos(h*3.35),1.45*Math.sin(h*3.35),h));
  }
  solid(screw,new T.TubeGeometry(new T.CatmullRomCurve3(helix),240,.29,5),zinc,0,0,0,.4);
}

// The two side slots follow the angled edge. The upper tab stays free for mounting.
function bufferTies(parent){
  const ties=new T.Group();
  ties.name='case-ties';
  parent.add(ties);
  for(const side of [-1,1]){
    const loop=new T.Group();
    ties.add(loop);
    loop.position.set(side*20.25,-8.84,0);
    loop.rotation.z=side===1?-.154:Math.PI+.154;
    const strap=new T.Shape();
    strap.moveTo(-.62,0).quadraticCurveTo(-.62,-.62,0,-.62)
      .lineTo(3.1,-.62).quadraticCurveTo(3.78,-.62,3.78,.06)
      .lineTo(3.78,5.84).quadraticCurveTo(3.78,6.52,3.1,6.52)
      .lineTo(0,6.52).quadraticCurveTo(-.62,6.52,-.62,5.9).closePath();
    const hole=new T.Path();
    hole.moveTo(.04,.02).lineTo(.04,5.88).lineTo(3.15,5.88).lineTo(3.15,.02).closePath();
    strap.holes.push(hole);
    const band=new T.ExtrudeGeometry(strap,{depth:3.3,bevelEnabled:false});
    solid(loop,band,graphite,0,1.65,0).rotation.x=Math.PI/2;
    block(loop,4.7,0,4.3,3.4,4.5,3.6,graphite);
    block(loop,6.41,0,4.3,.12,3,1.1,0x101419);
  }
  return ties;
}

function bufferMonitor(group){
  const pico=board(group,0,29.5,1.3,21,51,'pico');
  pico.name='c6';
  pico.rotation.z=Math.PI/2;
  const lcd=moduleBoard(group,'hw',0,-22.75,1.18,29,62,0x16416d);
  for(const x of [-12.75,12.75])for(const y of [-29,29]){
    pad(lcd,x,y,.65,1.25,.1,gold);
    pad(lcd,x,y,.73,.8,.08,graphite);
  }
  block(lcd,0,-1.25,1.55,26.8,53,1.8,0x141920);
  if(!window.OpenBoiler?.demo)return;
  // Same recorded frame and pixel commands as the homepage at its midpoint.
  import('/welcome/buffer-screen.js').then(({background,readings,digits})=>{
    if(group.parent!==assembly||!renderer)return;
    const canvas=document.createElement('canvas');
    canvas.width=170;canvas.height=320;
    const ctx=canvas.getContext('2d');
    function rect([x,y,w,h,color]){ctx.fillStyle=color;ctx.fillRect(x,y,w,h)}
    background.forEach(rect);
    readings[Math.floor(readings.length/2)].forEach(value=>{
      digits[value].forEach(rect);
      ctx.translate(0,106);
    });
    const map=new T.CanvasTexture(canvas);
    map.colorSpace=T.SRGBColorSpace;
    const display=new T.Mesh(new T.PlaneGeometry(24.6,46.3),new T.MeshBasicMaterial({map}));
    display.position.set(0,-1.25,2.48);
    lcd.add(display);
    paint();
  }).catch(()=>{/* The offline enclosure remains usable without the recording. */});
}

function utpEntry(parent,id){
  const defro=id==='defro';
  // Coordinates from the DEFRO throat, tongue and tie slots. The cable is a
  // 4.8 mm fit gauge. DEFRO ties run under the tray, PelTec ties in recesses.
  const cable=new T.Group();
  cable.name='utp';
  parent.add(cable);
  cable.position.set(-15.5,defro?-16:-14,0);
  solid(cable,new T.CylinderGeometry(2.4,2.4,43,32),0x63707b,0,-18.5,8.8);
  const bottom=defro?-.5:.6;
  for(const y of [-25,-11]){
    block(cable,0,y,bottom,12,2.5,.8,graphite);
    for(const dir of [-1,1]){
      block(cable,dir*6,y,(6.9+bottom)/2,.8,2.5,6.9-bottom,graphite);
      const side=block(cable,dir*4.4,y,7.85,.8,2.5,4.0,graphite);
      side.rotation.y=-dir*1.03;
    }
    const band=solid(cable,new T.CylinderGeometry(2.86,2.86,2.5,32,1,true,-Math.PI/2,Math.PI),
      graphite,0,y,8.8);
    band.material.side=T.DoubleSide;
    block(cable,4.7,y,8.15,3.4,3.6,3.3,graphite);
  }
}
function onyxEntry(parent){
  const cable=new T.Group();
  cable.name='utp';
  parent.add(cable);
  solid(cable,new T.CylinderGeometry(2.4,2.4,22,32),0x63707b,19,-33,6.3);
  const usb=new T.Group();
  usb.name='usb';cable.add(usb);
  solid(usb,new T.CylinderGeometry(1.95,1.95,22,32),graphite,-16,-33,6.1);
  block(usb,-16,-18.3,6.1,10,9,5.8,graphite);
  block(usb,-16,-13.7,6.1,7,.9,2.5,metal,.6);
  for(let i=0;i<4;i++)block(usb,-16,-23-i*.85,6.1,5.6-i*.28,.6,4.7-i*.2,graphite);
}
function connect(id){
  const selector=$('wires');
  const menu=$('connections');
  menu.replaceChildren();
  const external=new T.Group(), jumpers=new T.Group();
  external.name='leads';jumpers.name='jumpers';
  assembly.add(external);pcbs.add(jumpers);
  const harness=routes[id]();
  for(const [index,wire] of harness.entries()){
    const root=wire.external?external:jumpers;
    const {radius}=wire;
    const lead=solid(root,new T.TubeGeometry(wire.path,72,radius,10,false),wire.color,0,0,0);
    lead.material.roughness=.45;
    lead.userData={kind:wire.kind,key:String(index)};
    menu.append(new Option(wire.label,String(index)));
    // Tinned ends sit on the pads. The incoming leads start inside the jacket.
    for(const t of wire.external?[1]:[0,1]){
      const end=wire.path.getPoint(t);
      solid(lead,new T.SphereGeometry(radius+.19,12,8),metal,end.x,end.y,end.z,.55);
    }
  }
  if(id==='onyx')menu.append(new Option('USB-C → ESP32-C6','usb'));
  selector.value='all';selector.hidden=false;
}
function showWires(){
  const selector=$('wires');
  if(active==='buffer'){selector.hidden=true;return}
  const value=selector.value;
  const single=/^(?:[0-9]+|usb)$/.test(value);
  selector.classList.toggle('single',single);
  selector.hidden=!!focus||mode!=='open'||!renderer;
  const cable=assembly.getObjectByName('utp');
  const leads=assembly.getObjectByName('leads');
  const jumpers=pcbs.getObjectByName('jumpers');
  const matches=m=>value==='all'||value===m.userData.kind||value===m.userData.key;
  for(const group of [jumpers,leads]){
    for(const m of group.children)m.visible=mode!=='open'||matches(m);
    group.visible=!focus&&(group===jumpers||pcbs.position.z<.01);
  }
  cable.visible=!focus&&(mode!=='open'||value!=='off');
  for(const m of cable.children){
    m.visible=mode!=='open'||(m.name==='usb'
      ?['all','power','usb'].includes(value)
      :leads.children.some(matches));
  }
  if(!selector.hidden){
    const help={
      all:models[active].note||defaultNote,
      signal:active==='peltec'?'Blue and orange show the bidirectional RS-485 pair and the separate RX and TX jumpers.':'Blue and orange trace the two signal lines. Follow the arrows in the wiring diagram for direction.',
      power:active==='peltec'?'Proposed supply. Purple shows the fused feed and 5 V output. Red shows 3.3 V. The RJ45 current limit is unknown.':'Red carries 3.3 V. '+(active==='onyx'?'USB-C supplies the ESP32-C6.':'Purple shows the controller supply and the regulated 5 V output.'),
      ground:'Black leads show the ground connections. The wire colours in this view are illustrative.',
      off:'Wiring hidden. Choose All wires to restore the complete assembly.',
    };
    $('note').textContent=single?selector.selectedOptions[0].textContent+' · Illustrative route. Check the wiring diagram for pin labels.':help[value];
  }
}
$('wires').onchange=()=>{showWires();paint()};
function paint(){renderer.render(scene,camera)}
function scale(){
  const {clientWidth:w,clientHeight:h}=stage;
  const span=models[active].span*(mode==='split'?1.5:active==='buffer'&&w<480?1.13:1);
  const units=embedded?span/Math.min(w*1.14,h*1.35):span/Math.min(w,h*.83);
  Object.assign(camera,{left:-w*units/2,right:w*units/2,top:h*units/2,bottom:-h*units/2});
  camera.updateProjectionMatrix();renderer.setSize(w,h);paint();
}
function reset(){
  const smallBuffer=active==='buffer'&&stage.clientWidth<480&&mode!=='split';
  const center=smallBuffer?-8:embedded?4:(mode==='split'?38:9) - (stage.clientWidth < 480 ? 9 : 3);
  if(focus==='power'){
    const supply=pcbs.getObjectByName('power');
    controls.target.copy(supply.position).applyAxisAngle(new T.Vector3(1,0,0),-Math.PI/2);
    camera.position.set(45,235,90);
    camera.zoom=active==='peltec'?2.05:2.25;camera.updateProjectionMatrix();controls.update();paint();
    return;
  }
  controls.target.set(0,center,0);
  const elevation=mode==='open'?(active==='peltec'?255:embedded?212:188):mode==='split'?88:active==='onyx'?355:135;
  if(active==='buffer'&&mode!=='split') camera.position.set(68,center+230,118);
  else camera.position.set(82,center+elevation,151);
  camera.zoom=1;camera.updateProjectionMatrix();controls.update();paint();
}
function zoom(f){
  camera.zoom=T.MathUtils.clamp(camera.zoom*f,.55,4);
  camera.updateProjectionMatrix();paint();
}
function dispose(root){
  root.traverse(m=>{m.geometry?.dispose();m.material?.map?.dispose();m.material?.dispose()});
  scene.remove(root);
}
function press(attribute, value){
  for(const item of document.querySelectorAll('[data-'+attribute+']'))
    item.setAttribute('aria-pressed',String(item.dataset[attribute]===value));
}
function selectView(next, part=''){
  if(!lid)return;
  mode=next;focus=part;
  const model=models[active];
  press('part',part);press('view',mode);
  const notes={
    case:model.shell, power:model.power, c6:model.boardNote,
    hw:active==='buffer'?'The ST7789 display sits behind the rectangular window. Its three rows follow the order of the tank probes.':active==='peltec'
      ?'The PRG232 switches RS-485 direction automatically. Its RXD pad feeds GPIO 19 on the ESP32-C6.'
      :'The '+model.converter+' converts RS-232 signals to the logic levels used by the '+model.board+'.',
  };
  $('note').textContent=notes[part]||model.note||defaultNote;
  pcbs.visible=part!=='case';
  for(const b of pcbs.children)b.visible=!part||part===b.name;
  showWires();
  lid.visible=mode!=='open';
  const fastener=assembly.getObjectByName('wood-screw');
  if(fastener)fastener.visible=mode==='closed';
  const ties=assembly.getObjectByName('case-ties');
  const base=model.lid[2];
  const split=mode==='split';
  cancelAnimationFrame(motion);
  const old=pcbs.position.z,from=lid.position.z;
  const incoming=assembly.getObjectByName('leads');
  const start=performance.now();
  function frame(t){
    const f=matchMedia('(prefers-reduced-motion: reduce)').matches?1:Math.min(1,(t-start)/420);
    const v=1-(1-f)**3;
    lid.position.z=T.MathUtils.lerp(from,base+(split?model.lift:0),v);
    if(fastener)fastener.position.z=screwSeats[active][2]+lid.position.z-base;
    if(ties)ties.visible=mode==='closed'&&Math.abs(lid.position.z-base)<.01;
    pcbs.position.z=T.MathUtils.lerp(old,split?28:0,v);
    // Keep the cable breakout hidden until its terminals are back in place.
    if(incoming)incoming.visible=!part&&!split&&pcbs.position.z<.01;
    paint();
    if(f<1)motion=requestAnimationFrame(frame);
  }
  scale();reset();frame(start);
}
async function load(id){
  const n=++version;
  const model=models[id];
  press('model',id);
  document.documentElement.style.setProperty('--shell','#'+model.color.toString(16));
  $('model').textContent=model.title;
  $('description').textContent=model.description;
  document.querySelector('.eyebrow').textContent=model.sub;
  document.querySelector('[data-part=c6]').childNodes[1].textContent=model.board+' ';
  document.querySelector('[data-part=hw]').childNodes[1].textContent=model.converter+' ';
  document.querySelector('[data-part=hw] span').textContent=id==='buffer'?'Display':id==='peltec'?'RS-485':'RS-232';
  document.querySelector('[data-part=power]').hidden=!model.power;
  $('note').textContent=model.note||defaultNote;
  document.querySelector('[data-part=case] span').textContent=id==='defro'?'2 parts':'PETG';
  const wiring=document.querySelector('[data-board='+id+']');
  if(wiring.getAttribute('aria-pressed')!=='true')wiring.click();
  const url=new URL(location.href);
  url.searchParams.set('model',id);
  history.replaceState(null,'',url);
  const files=model.files;
  for(const p of ['tray','lid']) $(p).href=files+'-'+p+'.stl';
  stage.setAttribute('aria-label',model.title+'. Drag to rotate. Arrow keys rotate, plus and minus zoom.');
  stage.setAttribute('aria-busy','true');
  if(!renderer){
    stage.style.background='center / contain no-repeat url('+files+'-preview.png)';
    stage.setAttribute('aria-busy','false');return;
  }
  const [a,b]=await Promise.all(['tray','lid'].map(p=>loader.loadAsync(files+'-'+p+'.stl')));
  if(n!==version){a.dispose();b.dispose();return}
  cancelAnimationFrame(motion);
  if(assembly)dispose(assembly);
  assembly=new T.Group();scene.add(assembly);
  assembly.rotation.x=-Math.PI/2;
  const previous=active;
  active=id;
  shadow.position.y=id==='onyx'||id==='buffer'?-.12:-5.12;
  tray=solid(assembly,a,model.color,...model.tray);
  lid=solid(assembly,b,model.color,...model.lid);
  if(id!=='buffer')lid.rotation.y=Math.PI;
  for(const mesh of [lid,tray]){
    const lines=new T.LineSegments(new T.EdgesGeometry(mesh.geometry,34),new T.LineBasicMaterial({color:0x4c4237,transparent:true,opacity:.22}));
    mesh.add(lines);
  }
  if(screwSeats[id])woodScrew(assembly,screwSeats[id]);
  if(id==='buffer')bufferTies(assembly);
  if(id==='onyx')onyxEntry(assembly);
  else if(id!=='buffer')utpEntry(assembly,id);
  pcbs=new T.Group();assembly.add(pcbs);
  if(id==='buffer'){
    bufferMonitor(pcbs);
  } else if(id==='onyx'){
    board(pcbs,-16,3,4,18,27,'esp').name='c6';
    board(pcbs,11,4,3,31.5,32,'converter').name='hw';
  } else if(id==='peltec'){
    prg232(pcbs);
    buck(pcbs,0,5.5,5.2);
    board(pcbs,25.5,8.5,5.25,18,27,'esp').name='c6';
  } else {
    buck(pcbs,4.5,3,1.45);
    board(pcbs,27,11.75,7.2,21,51,'pico').name='c6';
    board(pcbs,-22.75,9,7.2,31,34,'converter').name='hw';
  }
  if(id!=='buffer')connect(id);
  stage.setAttribute('aria-busy','false');
  $('hint').textContent='Drag to rotate · Scroll or pinch to zoom';
  selectView(id==='buffer'?'closed':previous==='buffer'?'open':mode);
}
function fallback(){
  $('wires').hidden=true;
  $('hint').textContent='3D unavailable · Print files and drawings still available';
  cancelAnimationFrame(motion);
  renderer=null;
  stage.style.background='center / contain no-repeat url('+models[document.querySelector('[data-model][aria-pressed=true]').dataset.model].files+'-preview.png)';
  stage.replaceChildren();stage.setAttribute('aria-busy','false');
  document.querySelectorAll('.tools button,.views button,.parts button').forEach(b=>b.disabled=true);
}
function init(){
  renderer=new T.WebGLRenderer({antialias:true,alpha:true});
  renderer.setPixelRatio(Math.min(2,devicePixelRatio));
  renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFSoftShadowMap;
  stage.append(renderer.domElement);
  scene=new T.Scene();camera=new T.OrthographicCamera(-1,1,1,-1,.1,800);
  controls=new OrbitControls(camera,renderer.domElement);
  if(embedded){
    controls.enableZoom=false;
    // Keep ordinary page scrolling available over the inline model.
    renderer.domElement.style.touchAction='pan-y';
  }
  controls.enablePan=false;controls.minZoom=.55;controls.maxZoom=4;
  controls.addEventListener('change',paint);
  scene.add(new T.HemisphereLight(0xfffaf0,0xdde8fa,1.72));
  const sun=new T.DirectionalLight(0xfff8eb,2.25);sun.position.set(-68,150,62);
  sun.castShadow=true;sun.shadow.mapSize.set(2048,2048);
  Object.assign(sun.shadow.camera,{left:-100,right:100,top:100,bottom:-100,near:1,far:360});
  sun.shadow.normalBias=.065;sun.shadow.bias=-.0002;sun.shadow.radius=3;
  scene.add(sun);
  const fill=new T.DirectionalLight(0xe4efff,.95);fill.position.set(80,60,-90);scene.add(fill);
  shadow=new T.Mesh(new T.PlaneGeometry(390,390),new T.ShadowMaterial({opacity:.16}));
  shadow.rotation.x=-Math.PI/2;shadow.position.y=-.12;shadow.receiveShadow=true;scene.add(shadow);
  new ResizeObserver(()=>{if(renderer)scale()}).observe(stage);
  $('plus').onclick=()=>zoom(1.25);$('minus').onclick=()=>zoom(.8);$('reset').onclick=reset;
  stage.onkeydown=e=>{
    if(!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','+','=','-','Home'].includes(e.key))return;
    e.preventDefault();
    if(e.key==='Home')return reset();
    if(e.key.length===1)return zoom(e.key==='-'?.8:1.25);
    const polar=new T.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
    polar.theta+=e.key==='ArrowRight'?.2:e.key==='ArrowLeft'?-.2:0;
    polar.phi+=e.key==='ArrowUp'?-.2:e.key==='ArrowDown'?.2:0;
    polar.makeSafe();camera.position.setFromSpherical(polar).add(controls.target);controls.update();
  };
}
for(const btn of document.querySelectorAll('[data-view]'))btn.onclick=()=>selectView(btn.dataset.view);
for(const btn of document.querySelectorAll('[data-part]'))btn.onclick=()=>selectView('open',focus===btn.dataset.part?'':btn.dataset.part);
for(const btn of document.querySelectorAll('[data-model]'))btn.onclick=()=>load(btn.dataset.model).catch(fallback);
for(const btn of document.querySelectorAll('[data-board]'))btn.addEventListener('click',()=>{
  const model=document.querySelector('[data-model='+btn.dataset.board+']');
  if(model && model.getAttribute('aria-pressed')!=='true')model.click();
});
const requested=new URLSearchParams(location.search).get('model');
try{init()}catch{fallback()}
load(Object.hasOwn(models,requested)?requested:'onyx').catch(fallback);
