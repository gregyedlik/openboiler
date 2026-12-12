// Values use the dashboard's decoded MQTT representation. Never open a device
// connection or send a notification for a simulated reading.
export const demoRooms = [
  {boiler:'sigma', deviceId:'room1', label:'Kitchen'},
  {boiler:'sigma', deviceId:'room2', label:'Dining room'},
  {boiler:'duo-uni', deviceId:'room3', label:'Workshop'},
  {boiler:'duo-uni', deviceId:'room4', label:'Office'},
  {boiler:'peltec', deviceId:'room5', label:'Living room'},
  {boiler:'peltec', deviceId:'room6', label:'Bedroom'},
  {boiler:'onyx', deviceId:'room7', label:'Studio'},
];
export function roomReadings() {
  const now = Date.now();
  return demoRooms.map(({deviceId},i) => ({
    id:deviceId, hasThermostat:true, temperature:20.8 + Math.sin(i*1.7 + now/500000),
    target_temp:21, relay_on:20.8 + Math.sin(i*1.7 + now/500000) < 21,
    observedAt:now, targetObservedAt:now, relayObservedAt:now,
  }));
}
export function sample(seconds, minutesAgo = 0) {
  const values = {};
  const wave = offset => Math.sin(seconds / 720 + offset);
  const fuel = initial => Math.min(100, initial + Math.floor(minutesAgo / 60) * 2);
  function put(id, fields) {
    for (const [key, value] of Object.entries(fields)) values['defro/' + id + '/' + key] = String(value);
  }
  ['agro','sigma','duo-uni'].forEach((id, i) => {
    const load = wave(i * 2);
    put(id, {
      '157d': (64 + i * 3 + load * 6).toFixed(1), '157e': 72, '15b7': Math.round(124 + load * 35),
      '1589': load > -0.75 ? 'ON' : 'OFF', '15ac': Math.round(55 + 23 * load),
      '1614': (44 + load * 5).toFixed(1), '16f1': fuel(72 - i * 16),
      '157c': i === 1 && minutesAgo > 40 && minutesAgo <= 44 ? 17 : 0,
      '16f8': (26 + load * 2).toFixed(1), '159b': Math.round(49 + 24 * load),
    });
  });
  put('duo-uni', { '166e': (51 + wave(1) * 4).toFixed(1), '1681': '4.5' });
  put('agro-buffer', { _buffer_top: 68, _buffer_mid: Math.round(51 + wave(2)*6), _buffer_bottom: 35 });
  put('peltec', { _b_tk1: (71 + wave(4)*3).toFixed(1), _b_tdpl1: Math.round(119 + wave(4)*23),
    _b_p1: 'ON', _b_state: 'D3', _b_razp: fuel(58), _alarm: '0' });
  put('onyx', { _30017: Math.round(57 + wave(3)*4), _30005: Math.round(106 + wave(3)*12),
    _30011: 3, _20364: 4, _50010: 135, _40016: 10110, _40007: 0, _30001: 5, _30002: 0 });
  return values;
}

export function startDemo(storage, broker) {
  const now = Math.floor(Date.now() / 1000);
  for (let minutes = 720; minutes > 0; minutes -= 2) {
    const ts = now - minutes * 60;
    for (const [topic,value] of Object.entries(sample(ts,minutes))) storage.record(topic,value,ts);
    if (minutes % 20 === 0 && !storage.flush()) throw new Error('Cannot seed demo history');
  }
  function tick() {
    for (const [topic,value] of Object.entries(sample(Math.floor(Date.now()/1000)))) {
      broker.publish({cmd:'publish',topic,payload:Buffer.from(value),qos:0,retain:true,dup:false},
        error => { if (error) console.error('[demo] Unable to refresh',topic); });
    }
  }
  tick();
  const interval = setInterval(tick, 5000);
  return () => clearInterval(interval);
}
