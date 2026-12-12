import { recording, indexAt, cycleSeconds, elapsedAt, bucketSeconds } from './landing/recording.js';
import { equipment } from './equipment.js';

// Only recorded channels may appear in the demo. An empty MQTT payload clears
// a retained value when playback enters a gap.
export const channels = { ...recording, ...equipment };
export function sample(seconds) {
  const values = {};
  const slot = indexAt(seconds);
  for (const [channel, series] of Object.entries(channels)) {
    const value = series[slot];
    values['defro/' + channel] = value == null ? '' : String(value);
  }
  return values;
}

// Fuel charts follow the original order of the recording. Never count the
// weekly wrap as a refill or as consumption. Times are seconds into the week.
export function recordedFuel() {
  const series = {};
  for (const [key, values] of Object.entries(equipment)) {
    const [boiler, field] = key.split('/');
    if (field !== '16f1' && field !== '_b_razp') continue;
    const points = [];
    values.forEach((value,i) => {
      if (value != null) points.push({time:i*bucketSeconds,value});
    });
    if (points.length) series[boiler] = points;
  }
  return {series, relative:true};
}

export function startDemo(storage, broker) {
  const now = Math.floor(Date.now()/1000);
  const start = now - elapsedAt(now);
  // Seed exactly one pass in chronological order, even after a restart.
  const current = indexAt(now);
  for (let n=1; n<=recording['agro/157d'].length; n++) {
    const i = (current+n)%recording['agro/157d'].length;
    const ts = start + i*bucketSeconds - (i>current ? cycleSeconds : 0);
    for (const [topic,value] of Object.entries(sample(ts))) {
      if (value !== '' || storage.latest.has(topic)) storage.record(topic,value,ts);
    }
    if (n%10===0 && !storage.flush()) throw new Error('Cannot seed demo history');
  }
  if (!storage.flush()) throw new Error('Cannot flush demo history');
  let previous = current;
  function tick() {
    const seconds = Math.floor(Date.now()/1000);
    const slot = indexAt(seconds);
    const ts = seconds - elapsedAt(seconds) + slot*bucketSeconds;
    for (const [topic,value] of Object.entries(sample(seconds))) {
      if (value === '' && !storage.latest.has(topic)) continue;
      if (slot !== previous) storage.record(topic,value,ts);
      broker.publish({cmd:'publish',topic,payload:Buffer.from(value),qos:0,retain:true,dup:false},
        error => { if (error) console.error('[demo] Unable to refresh',topic); });
    }
    previous = slot;
  }
  tick();
  const interval = setInterval(tick, 5000);
  return () => clearInterval(interval);
}
