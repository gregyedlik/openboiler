import {recording, minuteAt, cycleMinutes} from './recording.js';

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
  const low=Math.min(...water),span=Math.max(10,Math.max(...water)-low);
  const x=i=>i*200/(cycleMinutes-1);
  const y=value=>46-(value-low)*42/span;
  const line=water.map((value,i)=>(i?'L':'M')+x(i).toFixed(2)+' '+y(value).toFixed(2)).join('');
  const row=document.createElement('tr');
  row.innerHTML=`<th scope="row">${label}</th><td class="chart">
    <div class="trace" aria-hidden="true"><svg viewBox="0 0 200 50" preserveAspectRatio="none">
      <defs><linearGradient id="t${index}" x2="0" y2="1"><stop stop-color="currentColor" stop-opacity=".16"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>
      <path d="${line}L200 50H0Z" fill="url(#t${index})"/><path d="${line}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
    </svg><i></i></div></td><td class="water"></td><td class="flue"></td>`;
  fleet.append(row);
  const marker=row.querySelector('i');
  const current=row.querySelector('.water');
  const exhaust=row.querySelector('.flue');
  if(!gas)exhaust.title='No flue gas recording';
  return minute=>{
    current.textContent=water[minute].toFixed(1)+' °C';
    exhaust.textContent=gas ? gas[minute].toFixed(0)+' °C' : '—';
    marker.style.left=x(minute)/2+'%';
    marker.style.top=y(water[minute])*2+'%';
  };
});
function refresh(){
  const minute=minuteAt(Date.now()/1000);
  for(const draw of readings)draw(minute);
  status.textContent='Replay · '+Math.floor(minute/60)+'h '+String(minute%60).padStart(2,'0')+'m';
}
refresh();
document.addEventListener('visibilitychange',refresh);
setInterval(refresh,5000);

const bridges={
  defro:['DEFRO K1Pv4 controller · TECH RS','Raspberry Pi Pico 2 W · MAX3232 · Mini 560 PRO',
    'Agro, Sigma and Duo Uni use one UTP cable for RS-232 data and power.','pico','Pico firmware'],
  onyx:['Mareli Onyx Hydro 24 kW · Tiemme MB250','ESP32-C6 · HW-044',
    '4Heat over RS-232 with separate USB-C power.','esp32-c6','ESP32-C6 firmware'],
  peltec:['Centrometal PelTec 24','ESP32-C6 · PRG232 · Mini 560 PRO',
    'RS-485 on the CM WiFi-box port. The RJ45 power supply and enclosure fit are unverified.','esp32-c6','ESP32-C6 firmware'],
};
const getById=id=>document.getElementById(id);
const model=document.querySelector('iframe');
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
