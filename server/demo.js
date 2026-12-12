import { recording, indexAt, cycleSeconds } from './landing/recording.js';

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
  // The replay and the preview use the same sample of the same recording.
  const slot = indexAt(seconds);
  for (const [channel, series] of Object.entries(recording)) {
    values['defro/' + channel] = series[slot] == null ? '' : String(series[slot]);
  }
  // The remaining channels are illustrative. Tie their variation to the
  // recorded water temperature so the simulated equipment follows the cycle.
  const loadFor = id => Math.max(-1, Math.min(1, (recording[id + '/157d'][slot] - 68) / 12));
  const fuel = initial => (initial + Math.floor(minutesAgo / 60) * 2 - 1) % 100 + 1;
  function put(id, fields) {
    for (const [key, value] of Object.entries(fields)) values['defro/' + id + '/' + key] = String(value);
  }
  ['agro','sigma','duo-uni'].forEach((id, i) => {
    const load = loadFor(id);
    put(id, {
      '157e': 72,
      '1589': load > -0.75 ? 'ON' : 'OFF', '15ac': Math.round(55 + 23 * load),
      '1614': (44 + load * 5).toFixed(1), '16f1': fuel(72 - i * 16),
      '157c': i === 1 && minutesAgo === 40 ? 17 : 0,
      '16f8': (26 + load * 2).toFixed(1), '159b': Math.round(49 + 24 * load),
    });
  });
  put('duo-uni', { '166e': (51 + loadFor('duo-uni') * 4).toFixed(1), '1681': '4.5' });
  put('agro-buffer', { _buffer_top: 68, _buffer_mid: Math.round(51 + loadFor('agro')*6), _buffer_bottom: 35 });
  const running = recording['peltec/_b_tdpl1'][slot] >= 60;
  put('peltec', { _b_p1: running ? 'ON' : 'OFF', _b_state: running ? 'D3' : 'OFF',
    _b_razp: fuel(58), _alarm: '0' });
  const hot = recording['onyx/_30005'][slot] >= 60;
  put('onyx', {
    _30011: hot ? 3 : 0, _20364: 4, _50010: 135,
    _40016: hot ? 10110 : 0, _40007: hot ? 0 : 100,
    _30001: hot ? 5 : 0, _30002: 0,
  });
  return values;
}

export function startDemo(storage, broker) {
  const now = Math.floor(Date.now() / 1000);
  for (let minutes = cycleSeconds / 60; minutes > 0; minutes -= 10) {
    const ts = now - minutes * 60;
    for (const [topic,value] of Object.entries(sample(ts,minutes))) storage.record(topic,value,ts);
    if ((minutes === 10 || minutes % 100 === 0) && !storage.flush()) throw new Error('Cannot seed demo history');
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
