import {readings, background, digits} from './buffer-screen.js';
import {recording, bucketSeconds} from './recording.js';

const dashboard=document.querySelector('#dashboard').href;

// Match the Agro axes and 8% chart margins in stats.html.
// Times are relative to the first bucket. Only recorded samples are selectable.
function showCycle() {
  const chart = document.querySelector('#cycle-chart');
  const input = chart.querySelector('input');
  const cursor = chart.querySelector('.cursor');
  const sensors = {
    flue: {values:recording['agro/15b7'].slice(60,97), min:5, max:500, step:100},
    water:{values:recording['agro/157d'].slice(60,97), min:5, max:100, step:20},
  };
  const last = sensors.water.values.length - 1;
  if (!last || !Object.values(sensors).every(({values,min,max}) => values.length === last+1 &&
      values.every(v => Number.isFinite(v) && v >= min && v <= max))) return;

  // Use one projection for each line, its ticks and the selected reading.
  const y = ({min,max}, value) => 8 + 84 * (max-value)/(max-min);
  const grid = [];
  for (const [name, sensor] of Object.entries(sensors)) {
    chart.querySelector('polyline.'+name).setAttribute('points',
      sensor.values.map((value,i) => (600*i/last)+','+(1.8*y(sensor,value))).join(' '));
    const axis = chart.querySelector('.scale.'+name);
    for (let tick=sensor.max; tick>=sensor.min; tick-=sensor.step) {
      const label = document.createElement('span');
      label.textContent = tick + (tick === sensor.max ? ' °C' : '');
      label.style.top = y(sensor,tick)+'%';
      axis.append(label);
      if (name === 'flue') grid.push('M0 '+(1.8*y(sensor,tick))+'H600');
    }
  }
  chart.querySelector('.grid').setAttribute('d',grid.join(' '));
  const duration = last * bucketSeconds;
  for (let hour=0; hour*3600<=duration; hour++) {
    const label = document.createElement('span');
    label.textContent = hour+' h';
    label.style.left = (100*hour*3600/duration)+'%';
    chart.querySelector('.hours').append(label);
  }
  // These are the LCD commands emitted by the MicroPython screen renderer.
  const tank = document.querySelector('#tank-screen');
  const ctx = tank.getContext('2d');
  const scrub = document.querySelector('#tank-range');
  const draw = ([x, y, w, h, color]) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  };
  function renderTank(index, elapsed) {
    const row = readings[index];
    background.forEach(draw);
    row.forEach((value,i) => {
      ctx.save();
      ctx.translate(0, i*Math.floor(tank.height/3));
      digits[value].forEach(draw);
      ctx.restore();
    });
    const text = row.map((value,i) => ['Top','Middle','Bottom'][i] + ' ' +
      (value == null ? 'unavailable' : value+' °C')).join(', ');
    tank.setAttribute('aria-label', text);
    scrub.value = index;
    scrub.setAttribute('aria-valuetext',elapsed+', '+text);
    document.querySelector('.tank-time span').textContent = elapsed;
  }
  scrub.max = last;
  scrub.addEventListener('input', () => select(scrub.valueAsNumber));
  function select(index) {
    index = Math.max(0, Math.min(last, index));
    input.value = index;
    cursor.style.left = (100*index/last)+'%';
    for (const [name, sensor] of Object.entries(sensors)) {
      const value = sensor.values[index];
      chart.querySelector('.'+name+' b').textContent = value+' °C';
      cursor.querySelector('.'+name).style.top = y(sensor,value)+'%';
    }
    const minutes = Math.round(index * bucketSeconds / 60);
    const elapsed = Math.floor(minutes/60)+' h '+String(minutes%60).padStart(2,'0')+' min';
    chart.querySelector('.elapsed').textContent = elapsed;
    renderTank(index, elapsed);
    input.setAttribute('aria-valuetext',elapsed+', water '+sensors.water.values[index]+' °C, flue gas '+sensors.flue.values[index]+' °C');
  }
  input.max = last;
  input.addEventListener('input', () => select(input.valueAsNumber));
  input.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse' || event.buttons) return;
    const rect = input.getBoundingClientRect();
    select(Math.round((event.clientX - rect.left) / rect.width * last));
  });
  select(sensors.flue.values.indexOf(Math.max(...sensors.flue.values)));
  chart.hidden = false;
  document.querySelector('.tank-preview').hidden = false;
  document.querySelector('.tank-time').hidden = false;
}
showCycle();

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
    'One UTP cable carries RS-485 data and 12 V power from the CM WiFi-box port. The Mini 560 PRO supplies 5 V to the ESP32-C6.','esp32-c6','ESP32-C6 firmware'],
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
  getById('wiring').href=dashboard+'hardware/?wiring='+id;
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
