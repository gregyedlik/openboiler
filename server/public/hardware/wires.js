// Millimetres in assembly space, Z up. These are illustrative paths, not PCB
// footprints. The labels follow the reference harnesses in the SVG drawings.
import {CatmullRomCurve3, Vector3} from 'three';

// Position the print meshes around the wiring with the lid seated.
export const assemblyOffsets={
  buffer:{tray:[0,-55.5,0],lid:[0,-55.5,3.9]},
  onyx:{tray:[-86.5,-106,0],lid:[159.5,-106,23]},
  defro:{tray:[-40.5,-46,0],lid:[42,-18.5,29.2]},
  peltec:{tray:[-78.5,-107,0],lid:[170.5,-92,29.2]},
};

// Head positions in assembled millimetres. Onyx has a deep access recess.
export const screwSeats={
  onyx:[-2.1,-23.75,16.55,30],
  defro:[0,29.5,28.85,30],
  peltec:[0,31.5,28.85,30],
};

const rx=0x218ed4, tx=0xf58a28, ground=0x292f39, vcc=0xd32240, five=0x9b54cf;
const signal='signal', power='power', gnd='ground';
function wire(kind,color,label,...points){
  return {kind,color,label,radius:.52,path:new CatmullRomCurve3(points.map(p=>new Vector3(...p)))};
}
function input(...args){return {...wire(...args),external:true,radius:.4}}

// Contact side facing up, latch underneath and cable pointing towards you.
// These are the reference cables. Controller functions vary by revision.
const pairs={orange:0xf47515,green:0x148440,blue:0x1265cf,brown:0x91512d};
const six=['White-orange','White-green','Blue','White-blue','Green','Orange'];
const eight=['White-orange','Orange','White-green','Blue','White-blue','Green','White-brown','Brown'];
function contacts(order,roles){
  return order.map((name,i)=>({
    pin:i+1,name,role:roles[i],striped:name.startsWith('White-'),
    color:pairs[name.toLowerCase().split('-').at(-1)],
  }));
}
export const plugs={
  onyx:contacts(six,['Unused','GND','RX','TX','5 V · unused','Unused']),
  defro:contacts(six,['RX','GND','TX','GND','+12.5 V','+12.5 V']),
  peltec:contacts(eight,['A+','B−','GND','+12 V','+12 V','GND','GND','GND']),
};
function conductor(id,pin,kind,route,...points){
  const insulation=plugs[id][pin-1];
  return {...input(kind,insulation.color,insulation.name+' · '+route,...points),insulation};
}

// Onyx has two separate jacketed cables. Its 6P6C supply is unused.
function onyx(){
  const wires=[
    conductor('onyx',3,signal,'DE-9 2 → MB250 3',[18,-22.3,7.1],[15,-20,8],[9,-18,8],[7.8,-15,7.6],[7.8,-13.6,7.6]),
    conductor('onyx',4,signal,'MB250 4 → DE-9 3',[19,-22.3,5.95],[16,-19.5,6.3],[12,-17,6.7],[11,-15,7.6],[11,-13.6,7.6]),
    conductor('onyx',2,gnd,'MB250 2 → DE-9 5',[20.3,-22.3,6.3],[19.4,-19,8],[17.4,-16,8],[17.4,-13.6,7.6]),
  ];
  // Turn over the rear end of the central divider.
  const pins=[
    [gnd,ground,'HW-044 GND → C6 GND'],
    [power,vcc,'C6 3V3 → HW-044 VCC'],
    [signal,tx,'GPIO 19 → HW-044 TXD'],
    [signal,rx,'HW-044 RXD → GPIO 18'],
  ];
  pins.forEach(([kind,color,label],i)=>{
    const x=7.19+i*2.54,y=10.6+i*1.65;
    const dest=[13.16,5.54,10.62,8.08][i];
    // Drop the ground lead first to leave room for the other three above it.
    const bend=[10,12.6,11.2,9.8][i], approach=[8,10.9,9.3,7.7][i];
    wires.push(wire(kind,color,label,[x,18,10.6],[x,18,13.3],
      [x-2,14.4+i*1.65,14.3+i*1.4],[1,y+1.6,13+i*1.4],[-5,12+i*1.65,14-i*1.3],
      [-7.55-i*2.15,11+i*1.65,bend],[-8.25-i*2.25,dest,approach],[-8.25,dest,6.6],[-8.25,dest,4.82]));
  });
  return wires;
}

function defro(){
  const wires=[
    conductor('defro',1,signal,'DE-9 2 → K1Pv4 1',[-16.9,-13.5,9.65],[-20,-12.95,12.2],[-25.95,-11.6,11.8],[-25.95,-9.6,11.8]),
    conductor('defro',3,signal,'K1Pv4 3 → DE-9 3',[-16.35,-13.5,8.15],[-19.5,-12.8,9.1],[-22.75,-11.8,11.3],[-22.75,-9.6,11.8]),
    conductor('defro',2,gnd,'K1Pv4 2 → DE-9 5',[-15.3,-13.5,8.8],[-15.7,-12.8,10.4],[-16.35,-11.2,11.8],[-16.35,-9.6,11.8]),
    conductor('defro',5,power,'K1Pv4 5 → IN+ (example)',[-14.3,-13.5,9.1],[-10,-11,11],[-3,-11,9],[-.58,-11.5,5],[-.58,-11.5,2.2]),
    conductor('defro',4,gnd,'K1Pv4 4 → IN− (example)',[-14,-13.5,8.1],[-9,-13.3,9],[4,-13,10],[9.58,-11.5,6],[9.58,-11.5,2.2]),
    wire(power,five,'Mini 560 OUT+ → VSYS',[-.58,17.5,2.2],[-.58,17.5,7],[6,14,9],[11.5,6,10.5],[13.2,-7,11],[17.75,-9.84,10.5],[17.75,-9.84,8.02]),
    wire(gnd,ground,'Mini 560 OUT− → Pico GND',[9.58,17.5,2.2],[9.58,17.5,7.5],[12.5,12,10],[14.5,4,10.5],[15,-5,11],[17.75,-7.3,10],[17.75,-7.3,8.02]),
  ];
  // With the USB connector toward the tongue, GP0 and GP1 are on the right.
  const pins=[
    [signal,rx,'MAX3232 TTL out → GP1',[36.25,-9.84,8.02]],
    [signal,tx,'GP0 → MAX3232 TTL in',[36.25,-12.38,8.02]],
    [gnd,ground,'MAX3232 GND → Pico GND',[17.75,18.1,8.02]],
    [power,vcc,'Pico 3V3 → MAX3232 VCC',[17.75,-2.22,8.02]],
  ];
  pins.forEach(([kind,color,label],i)=>{
    const x=-26.56+2.54*i,y=20.6-1.7*i;
    const [ex,ey]=pins[i][3];
    const end=i<2?[[20,y-3,17],[31-i*3,8,15],[34-i*3,-4-i*3,13]]
      :i===2?[[14,18,14]]:[[14,10,14],[16,.5,13]];
    wires.push(wire(kind,color,label,[x,24,14.9],[x,24,17.5],
      [x+1,24-i*1.95,21.5-i*1.4],[-11,y+1.6,21.5-i*1.4],[-2,y,17],[8,y,16],
      ...end,[ex,ey,10.5],pins[i][3]));
  });
  return wires;
}

function peltec(){
  const wires=[
    conductor('peltec',1,signal,'RJ45 1 ↔ PRG232 A+',[-16.9,-11.5,9.65],[-21,-8,11],[-28,-5,10],[-31.08,-3.6,8.5],[-31.08,-3.6,5.95]),
    conductor('peltec',2,signal,'RJ45 2 ↔ PRG232 B−',[-16.35,-11.5,8.15],[-20,-8,9],[-24,-6,9],[-26,-3.6,8],[-26,-3.6,5.95]),
    conductor('peltec',3,gnd,'RJ45 3 → PRG232 GND',[-15.4,-11.5,9.15],[-17,-8,10],[-20.92,-3.6,8.7],[-20.92,-3.6,5.95]),
    conductor('peltec',4,power,'RJ45 4 → IN+ (example)',[-14.35,-11.5,9.3],[-11,-8,11],[-6,-8,10],[-5.08,-9,8],[-5.08,-9,5.95]),
    conductor('peltec',3,gnd,'RJ45 3 → IN− (example)',[-14.1,-11.5,8.1],[-10,-10.7,9],[1,-10.7,9],[5.08,-9,8],[5.08,-9,5.95]),
    wire(power,five,'Mini 560 OUT+ → C6 5 V',[-5.08,20,5.95],[-5.08,20,8],[1,21,10],[8,26,10],[12,28.5,10],[17,27.2,10],[19.5,22,10],[17.75,16.12,8.5],[17.75,16.12,6.07]),
    wire(gnd,ground,'Mini 560 OUT− → C6 GND',[5.08,20,5.95],[5.08,20,8],[7,22,9],[10.5,27,9],[14.5,27.4,9],[16.4,24,9],[16.6,16,10],[17.75,13.58,8.5],[17.75,13.58,6.07]),
  ];
  // Snake around the rear of both 28 mm walls and in front of the screw post.
  const pins=[
    [gnd,ground,'PRG232 GND → C6 GND'],
    [signal,rx,'PRG232 RXD → GPIO 19'],
    [signal,tx,'GPIO 18 → PRG232 TXD'],
    [power,vcc,'C6 3V3 → PRG232 VCC'],
  ];
  pins.forEach(([kind,color,label],i)=>{
    const x=-29.81+i*2.54, outer=34.3-i*1.55, inner=22.6-i*1.55;
    const z=16.8-i*1.1, dest=18.66-i*2.54;
    wires.push(wire(kind,color,label,[x,35.4,5.95],[x,35.4,9.5],
      [x+3,outer+1.7,z],[-15,outer,z],[-11,outer-1,z],
      [-7,inner+2,z],[-3,inner,z],[3,inner,z],[7,inner+2,z],
      [11,outer-1,z],[15,outer,z],[22,outer-1,z],[28-i*1.6,outer-4,z],
      [32-i*1.55,dest+4,z-1],[33.25,dest,9],[33.25,dest,6.07]));
  });
  return wires;
}
// The three 4 mm exits and strap slots are taken from the assembled Fusion
// meshes. Shorten the probe cables for the viewer. Order and colours illustrate
// the three configured positions, which are actually identified by ROM ID.
export const probes=['Top','Middle','Bottom'].map((name,i)=>{
  const x=-7.25+13*i, r=43-13*i, z=5.86;
  const points=[[x,41,z],[x,46,z],[x,55,z]];
  for(let n=0;n<=12;n++){
    const a=n*Math.PI/24;
    points.push([x+r*(1-Math.cos(a)),59+r*Math.sin(a),z]);
  }
  points.push([43,59+r,z],[51,59+r,z]);
  return {name,x,z,path:new CatmullRomCurve3(points.map(p=>new Vector3(...p))),radius:1.72};
});

// Component side up, USB to the right. Pico pins 21..40 run left to right.
const picoX=pin=>(pin-30.5)*2.54;
export const lcdPads=[
  [22,'GP17','CS',signal,0x9364d0],
  [24,'GP18','SCK',signal,rx],
  [25,'GP19','MOSI',signal,tx],
  [26,'GP20','DC',signal,0x23a78d],
  [27,'GP21','RST',signal,0xe05a93],
  [36,'3V3 OUT','VCC',power,vcc],
  [38,'GND','GND',gnd,ground],
].map(([pin,source,target,kind,color],i)=>({pin,source,target,kind,color,x:(i-3)*2.54}));
export const pullUp={left:picoX(34),right:picoX(36),y:17.3,z:7.6};

function buffer(){
  const wires=lcdPads.map(({pin,source,target,kind,color,x},i)=>{
    const px=picoX(pin), peak=i<5?5.4+(4-i)*.56:5.94;
    return {...wire(kind,color,source+' → LCD '+target,
      [x,6.35,1.93],[x,7,4.16],[x+(px-x)*.35,10.4,peak-.8],
      [px-(px-x)*.22,14.4,peak],[px,17.4,5.25],[px,19.28,4.7],[px,19.8,2.13]),
      group:'display',radius:.36,pin};
  });
  const bus=[
    [34,'DQ → GP28',signal,0xeab525],
    [36,'VDD → 3V3 OUT',power,vcc],
    [38,'GND → GND',gnd,ground],
  ];
  probes.forEach(({name,x,z},i)=>{
    bus.forEach(([pin,label,kind,color],j)=>{
      const start=x+(j-1)*.92, end=picoX(pin), dz=j===1?.54:-.22;
      const bend=13.4-3.1*i-.3*j, offset=(i-1)*1.12;
      wires.push({...input(kind,color,name+' '+label,
        [start,41.3,z+dz],[start,39.6,z+dz+.7],
        [start+(end-start)*.22,35.6,bend-.7],
        [end+(start-end)*.37+offset,29.3,bend],
        [end+offset,24.3,bend-1],[end+offset,22.2,4.6],
        [end+offset*.71,20.72,2.13]),radius:.33,group:name,pin});
    });
  });
  return wires;
}

export const routes={onyx,defro,peltec,buffer};
