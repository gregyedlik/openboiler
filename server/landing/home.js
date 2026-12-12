const dashboard=document.querySelector('#dashboard').href;
const status=document.querySelector('#sample');
const fleet=document.querySelector('#fleet');
const profiles=[
  ['DEFRO Agro','agro/157d','15b7'],['DEFRO Sigma','sigma/157d','15b7'],['DEFRO Duo Uni','duo-uni/157d','15b7'],
  ['PelTec 24','peltec/_b_tk1','_b_tdpl1'],['Mareli Onyx','onyx/_30017','_30005'],
];
const readings=profiles.map(([label,topic,flue],index)=>{
  const row=document.createElement('tr');
  row.innerHTML=`<th scope="row">${label}</th><td class="chart">
    <svg viewBox="0 0 200 50" preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id="t${index}" x2="0" y2="1"><stop stop-color="currentColor" stop-opacity=".16"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>
      <path fill="url(#t${index})"/><path fill="none" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke"/>
    </svg></td><td class="water">—</td><td class="flue">—</td>`;
  fleet.append(row);
  return {key:'defro/'+topic,gas:'defro/'+topic.split('/')[0]+'/'+flue,water:row.querySelector('.water'),flue:row.querySelector('.flue'),paths:row.querySelectorAll('path')};
});
function plot(paths,points){
  if(points.length<2)return;
  const start=points[0].time,range=points.at(-1).time-start;
  if(range<=0)return;
  const values=points.map(p=>Number(p.value));
  const min=Math.min(...values),span=Math.max(1,Math.max(...values)-min);
  const line=points.map(({time,value},i)=>(i?'L':'M')+((time-start)*200/range).toFixed(1)+' '+(46-(value-min)*42/span).toFixed(1)).join('');
  paths[0].setAttribute('d',line+'L200 50H0Z');
  paths[1].setAttribute('d',line);
}
async function get(path){
  const res=await fetch(dashboard+'api/'+path,{cache:'no-store',signal:AbortSignal.timeout(8000)});
  if(!res.ok)throw Error('Demo unavailable');
  return res.json();
}
let refreshHistory=0;
async function refresh(){
  try{
    if(document.hidden)return;
    const {topics}=await get('latest');
    const now=Date.now();
    const latest=Math.max(...readings.map(r=>topics[r.key]?.ts||0));
    const display=(entry,precision)=>entry&&Number.isFinite(+entry.value)
      ? Number(entry.value).toFixed(precision)+' °C' : '—';
    for(const {key,gas,water,flue} of readings){
      water.textContent=display(topics[key],1);
      flue.textContent=display(topics[gas],0);
    }
    status.textContent='Updated '+new Date(latest*1000).toLocaleTimeString('en-GB');
    status.className='ready';
    if(now>refreshHistory){
      const {series}=await get('readings?topics=157d,_b_tk1,_30017&hours=2');
      for(const {key,paths} of readings)plot(paths,series[key]||[]);
      refreshHistory=now+60000;
    }
  }catch{
    status.textContent='Simulation paused · Retrying…';
    status.className='';
  }finally{setTimeout(refresh,5000)}
}
refresh();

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
