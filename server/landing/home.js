import {recording, indexAt, elapsedAt} from './recording.js';

const dashboard=document.querySelector('#dashboard').href;
const status=document.querySelector('#sample');
const fleet=document.querySelector('#fleet');
const profiles=[
  ['DEFRO Agro','agro/157d','15b7'],['DEFRO Sigma','sigma/157d','15b7'],['DEFRO Duo Uni','duo-uni/157d','15b7'],
  ['PelTec 24','peltec/_b_tk1','_b_tdpl1'],['Mareli Onyx','onyx/_30017','_30005'],
];

// Draw the entire recording once. Moving a marker avoids drawing a false
// temperature change between the end of one cycle and the start of the next.
const readings=profiles.map(([label,topic,flue],index)=>{
  const water=recording[topic];
  const gas=recording[topic.split('/')[0]+'/'+flue];
  const measured=water.filter(Number.isFinite);
  const low=Math.min(...measured),span=Math.max(10,Math.max(...measured)-low);
  const x=i=>i*200/(water.length-1);
  const y=value=>46-(value-low)*42/span;
  // Close the fill at each gap instead of drawing a ramp across missing days.
  let line='',area='',start=0;
  water.forEach((value,i)=>{
    if(value==null)return;
    const first=water[i-1]==null;
    if(first)start=x(i).toFixed(2);
    const point=(first?'M':'L')+x(i).toFixed(2)+' '+y(value).toFixed(2);
    line+=point;
    area+=point;
    if(water[i+1]==null)area+='L'+x(i).toFixed(2)+' 50H'+start+'Z';
  });
  const row=document.createElement('tr');
  row.innerHTML=`<th scope="row">${label}</th><td class="chart">
    <div class="trace" aria-hidden="true"><svg viewBox="0 0 200 50" preserveAspectRatio="none">
      <defs><linearGradient id="t${index}" x2="0" y2="1"><stop stop-color="currentColor" stop-opacity=".16"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>
      <path d="${area}" fill="url(#t${index})"/><path d="${line}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
    </svg><i></i></div></td><td class="water"></td><td class="flue"></td>`;
  fleet.append(row);
  const marker=row.querySelector('i');
  const current=row.querySelector('.water');
  const exhaust=row.querySelector('.flue');
  if(!gas)exhaust.title='No flue gas recording';
  return slot=>{
    current.textContent=water[slot]==null ? '—' : water[slot].toFixed(1)+' °C';
    exhaust.textContent=gas?.[slot]==null ? '—' : gas[slot].toFixed(0)+' °C';
    marker.hidden=water[slot]==null;
    if(marker.hidden)return;
    marker.style.left=x(slot)/2+'%';
    marker.style.top=y(water[slot])*2+'%';
  };
});
function refresh(){
  const now=Date.now()/1000;
  for(const draw of readings)draw(indexAt(now));
  status.textContent='Replay · Day '+(1+Math.floor(elapsedAt(now)/86400))+' of 7';
}
refresh();
document.addEventListener('visibilitychange',refresh);
setInterval(refresh,5000);

const phone = document.querySelector('.iphone');
const app = phone.querySelector('iframe');
const clock = phone.querySelector('time');
const formatTime = new Intl.DateTimeFormat([], {hour:'2-digit', minute:'2-digit', hourCycle:'h23'});
const showTime = () => { clock.textContent = formatTime.format(new Date()); };
showTime();
setInterval(showTime, 10000);
new ResizeObserver(([entry]) => {
  phone.style.setProperty('--scale', entry.contentRect.width / phone.offsetWidth);
}).observe(phone.parentElement);

// Use the dashboard's own navigation so swipes, taps and these buttons agree.
const steps = document.querySelectorAll('.step');
function connectPhone() {
  const dots = app.contentDocument?.querySelector('#dots');
  if (!dots || dots.children.length < 2) return;
  for (const step of steps) {
    step.disabled = false;
    step.onclick = () => {
      const buttons = Array.from(dots.querySelectorAll('button'));
      const index = buttons.findIndex(btn => btn.hasAttribute('aria-current'));
      buttons[(index + Number(step.dataset.step) + buttons.length) % buttons.length]?.click();
    };
  }
}
app.addEventListener('load', connectPhone);
connectPhone();

const bridges={
  defro:['DEFRO K1Pv4 controller · TECH RS','Raspberry Pi Pico 2 W · MAX3232 · Mini 560 PRO',
    'Agro, Sigma and Duo Uni use one UTP cable for RS-232 data and power.','pico','Pico firmware'],
  onyx:['Mareli Onyx Hydro 24 kW · Tiemme MB250','ESP32-C6 · HW-044',
    '4Heat over RS-232 with separate USB-C power.','esp32-c6','ESP32-C6 firmware'],
  peltec:['Centrometal PelTec 24','ESP32-C6 · PRG232 · Mini 560 PRO',
    'RS-485 on the CM WiFi-box port. The RJ45 power supply and enclosure fit are unverified.','esp32-c6','ESP32-C6 firmware'],
};
const getById=id=>document.getElementById(id);
const model=document.querySelector('#hardware iframe');
const options=document.querySelectorAll('.choices a');
function selectBridge(option){
  const id=option.dataset.id;
  const [fits,parts,supply,folder,label]=bridges[id];
  for(const other of options)other.removeAttribute('aria-current');
  option.setAttribute('aria-current','true');
  getById('fits').textContent=fits;
  getById('parts').textContent=parts;
  getById('supply').textContent=supply;
  getById('explore').href=option.href;
  getById('wiring').href=option.href+'#wiring';
  getById('firmware').href='https://github.com/gregyedlik/openboiler/tree/main/firmware/'+folder;
  getById('firmware').textContent=label+' ↗';
  for(const link of document.querySelectorAll('[data-file]'))
    link.href=dashboard+'hardware/'+id+link.dataset.file;
  model.title=option.textContent+' bridge in 3D';
  // Reuse the loaded Three.js scene without adding iframe navigations to Back.
  const scene=model.contentDocument?.querySelector('[data-model="'+id+'"]');
  if(scene&&model.contentDocument.readyState==='complete')scene.click();
  else model.contentWindow.location.replace(option.href+'&embed=1');
}
for(const option of options)option.addEventListener('click',event=>{
  if(event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
  event.preventDefault();
  if(!option.hasAttribute('aria-current'))selectBridge(option);
});
function watchModel(){
  const canvas=model.contentDocument?.querySelector('#canvas');
  if(!canvas)return;
  const update=()=>{
    if(canvas.getAttribute('aria-busy')==='false')
      getById('gesture').textContent=canvas.querySelector('canvas')?'Drag to rotate':'Static preview · 3D unavailable';
  };
  new MutationObserver(update).observe(canvas,{attributes:true,childList:true});
  update();
}
if(model.contentDocument?.readyState==='complete')watchModel();
model.addEventListener('load',watchModel);
if(navigator.clipboard?.writeText){
  const button=getById('copy');
  button.hidden=false;
  button.addEventListener('click',async()=>{
    try{
      await navigator.clipboard.writeText(document.querySelector('pre code').textContent);
      button.textContent='Copied';
    }catch{button.textContent='Select the commands to copy'}
    setTimeout(()=>button.textContent='Copy commands',2200);
  });
}
