// Evidence: https://www.elektroda.pl/rtvforum/topic2689981.html#16126805
// These are TECH observations, not a validated K1Pv4 alarm dictionary.
// 0x000a/0x000e swap sensor names in https://dzien.net/tech/?baza=slownik
// (157c versus 01f4). Preserve that uncertainty instead of naming a sensor.
export const ALARM_STALE_SECONDS = 120;
const CANDIDATES = new Map([
  [9, 'Temperature not rising'],
  [10, 'Temperature sensor fault — sensor unidentified'],
  // Matched to Duo Uni's controller history on 2026-11-14.
  [11, 'Heating water too hot'],
  [14, 'Temperature sensor fault — sensor unidentified'],
  // Agro's 2026-11-12 report matched the documented cold-flue ignition failure pattern.
  [17, 'Ignition failed'],
  // Matched to Duo Uni's controller history on 2026-11-14.
  [24, 'Thermal cutout open'],
]);
const OPERATING = new Set([0, 2, 0x31, 0x50, 0x52, 0x82]);

// The reading that carries each boiler's alarm signal. The Defro controllers report a
// state word; the Onyx's Tiemme board reports an error number, 0 meaning none.
// The PelTec's reading is made by this server from the controller's own messages, see
// PeltecAlarms below.
export const ALARM_TOPIC = { agro: '157c', sigma: '157c', 'duo-uni': '157c', onyx: '_30002', peltec: '_alarm' };

// Short English interpretations of the Tiemme codes in the Mareli Rubynor
// Ecostar and Onyx manuals. The mapping of register 30002 is provisional.
const ONYX_ERRORS = new Map([
  [1, 'Safety input 1 · Overheat protection'],
  [2, 'Safety input 2 · Burnback protection'],
  [3, 'Shutdown due to low flue temperature or no flame'],
  [4, 'Shutdown due to high water temperature'],
  [5, 'Shutdown due to high flue temperature'],
  [6, 'Burnback detected'],
  [7, 'No encoder signal'],
  [8, 'Encoder speed fault'],
  [9, 'Water pressure too low'],
  [10, 'Water pressure too high'],
  [11, 'Clock fault'],
  [12, 'Shutdown after ignition failure'],
  [15, 'Power outage longer than 50 minutes'],
  [16, 'Display communication fault (RS-485)'],
  [17, 'Air supply setting fault'],
  [18, 'Out of pellets'],
  [23, 'Boiler or buffer probe circuit open'],
  [25, 'Burn pot cleaner fault'],
  [26, 'Cleaning mechanism fault'],
  [27, 'Cleaning mechanism 2 fault'],
  [34, 'Vacuum below minimum'],
  [35, 'Vacuum above maximum'],
  [39, 'Airflow meter fault'],
  [41, 'Airflow below minimum'],
  [42, 'Airflow above maximum'],
  [44, 'Door opening fault'],
  [47, 'No feed motor encoder signal'],
  [48, 'Feed rate below target'],
  [52, 'Input/output module fault'],
  [57, 'High forced draught check failed'],
]);

// Controller codes from Centrometal's Regulation PelTec / PelTec-lambda
// technical instructions, pp. 50–54. Labels are concise paraphrases.
const PELTEC_CODES = new Map([
  ['E1', 'Domestic hot water sensor fault'],
  ['E2', 'Upper buffer sensor fault'],
  ['E3', 'Lower buffer sensor fault'],
  ['E4', 'Flue gas sensor fault'],
  ['E5', 'Outdoor temperature sensor fault'],
  ['E6', 'Flow temperature sensor fault'],
  ['E7', 'Return temperature sensor fault'],
  ['E8', 'Pellet feed tube too hot'],
  ['E8-1', 'Pellet feed tube too hot'],
  ['E8-2', 'Pellet feed tube too hot'],
  ['E9', 'Boiler sensor fault'],
  ['E10', 'Unknown boiler output rating'],
  ['E11', 'Photocell fault'],
  ['E12', 'Safety pressure switch'],
  ['E13', 'Fan fault'],
  ['E14', 'Memory fault'],
  ['E15', 'Main board communication fault'],
  ['E16', 'Sensor board communication fault'],
  ['E17', 'Lambda probe fault'],
  ['E18', 'No flame during ignition'],
  ['E19', 'Flame lost during operation'],
  ['E20', 'Flame lost (220 V)'],
  ['E21', 'Grate cleaner fault'],
  ['E22', 'Fuel level'],
  ['E23', 'Flame lost during ignition'],
  ['E24', 'Flame lost during stabilisation'],
  ['E25', 'Hydraulic separator sensor fault'],
  ['E26', 'Fuel sensor fault'],
  ['E27', 'CMNET communication fault'],
  ['E28', 'CM2K communication fault (1+ and 2+)'],
  ...Array.from({ length: 8 }, (_, i) => [`E29-${i + 1}`, `Heating circuit ${i + 1} sensor`]),
  ...Array.from({ length: 8 }, (_, i) => [`E30-${i + 1}`, `Heating circuit ${i + 1} room adjuster`]),
  ['E31', 'Damper not closed'],
  ['E32', 'Bulk hopper empty'],
  ['E33', 'Suction probe or auger fault'],
  ['E34', 'CMVAC communication fault'],
  ['E35', 'CM-GSM communication fault'],
  ['E36', 'Wi-Fi communication fault'],
  ['E37', 'Main board update required'],
  ['E38', 'Configuration requires a working CM2K'],
  ['E39', 'Auger priming'],
  ['W1', 'Fuel level'],
  ['W2', 'No flame during ignition'],
  ['W2_1', 'Reignition'],
  ['W5', 'Factory settings loaded'],
  ['W6', 'Return temperature low'],
  ['W7', 'Buffer temperature low'],
  ['W8', 'Pressure switch'],
]);
const PELTEC_CODE = '[EW]\\d{1,3}(?:[-_]\\d{1,2})?';
const PELTEC_VALUE = new RegExp(`^(?:0|${PELTEC_CODE}(?: ${PELTEC_CODE}){0,23})$`);
const PELTEC_CODE_TOPIC = /^defro\/peltec\/_([ew])(\d{1,3})(?:_(\d{1,2}))?$/;
export const PELTEC_ALARM_TOPIC = 'defro/peltec/' + ALARM_TOPIC.peltec;

// Errors before warnings, each by number.
function peltecOrder(a, b) {
  const [, kindA, numberA, subA = '0'] = /^(.)(\d+)(?:.(\d+))?$/.exec(a);
  const [, kindB, numberB, subB = '0'] = /^(.)(\d+)(?:.(\d+))?$/.exec(b);
  return kindA.localeCompare(kindB) || numberA - numberB || subA - subB;
}

// A Centrometal controller tells its WiFi-box about each error and warning as a value
// of its own, named by the code: {"E18":"..."} when it appears and again, with a value
// starting with P, when it has passed. The box publishes that like any other value, as
// defro/peltec/_e18. This keeps the set of codes that have appeared and not passed, and
// turns it into one reading for the alarm view, the history and the notifications: the
// codes in order, or 0 when there are none. The value format is the one documented for
// other Centrometal models; no alarm has been seen on this PelTec's bus yet.
export class PeltecAlarms {
  constructor(value) {
    this.active = new Set(typeof value === 'string' && PELTEC_VALUE.test(value) && value !== '0' ? value.split(' ') : []);
  }

  // The alarm reading to publish after this message, or null if it says nothing about
  // alarms. The box's half-minute heartbeat repeats the reading, so that it stays
  // current exactly as long as the controller is talking to the box.
  observe(topic, value) {
    if (topic === 'defro/peltec/_link') return this.value();
    const match = PELTEC_CODE_TOPIC.exec(topic);
    if (!match) return null;
    const [, kind, number, sub] = match;
    // The box lowers names and turns separators into "_"; the manual prints E8-1 and W2_1.
    const code = kind.toUpperCase() + Number(number) + (sub ? (kind === 'e' ? '-' : '_') + Number(sub) : '');
    if (typeof value !== 'string' || value === '' || value === '0' || /^p/i.test(value)) this.active.delete(code);
    else if (this.active.size < 24) this.active.add(code);
    return this.value();
  }

  value() { return this.active.size ? [...this.active].sort(peltecOrder).join(' ') : '0'; }
}

// Whether `current` reports a code that `previous` did not: one alarm passing while
// another stays is not news.
export function hasNewPeltecCode(previous, current) {
  if (typeof current !== 'string' || !PELTEC_VALUE.test(current) || current === '0') return false;
  const before = new Set(typeof previous === 'string' && PELTEC_VALUE.test(previous) ? previous.split(' ') : []);
  return current.split(' ').some(code => !before.has(code));
}

function describePeltecAlarms(value) {
  if (typeof value !== 'string' || !PELTEC_VALUE.test(value)) {
    return { code: null, hex: null, kind: 'unavailable', label: 'Controller state unavailable', verified: false };
  }
  if (value === '0') return { code: 0, hex: null, codeText: '0', kind: 'state', label: 'No error reported', verified: false };
  const label = value.split(' ').map(code => PELTEC_CODES.has(code) ? code + ' · ' + PELTEC_CODES.get(code) : code).join('; ');
  return { code: value, hex: null, codeText: value, kind: 'possible-alarm', label, verified: false, evidence: 'manual-list' };
}

function describeOnyxError(value) {
  if (typeof value !== 'string' || !/^\d{1,8}$/.test(value)) {
    return { code: null, hex: null, kind: 'unavailable', label: 'Controller state unavailable', verified: false };
  }
  const code = Number(value), codeText = 'Er' + String(code).padStart(2, '0');
  if (code === 0) return { code, hex: null, codeText: '0', kind: 'state', label: 'No error reported', verified: false };
  if (ONYX_ERRORS.has(code)) {
    return { code, hex: null, codeText, kind: 'possible-alarm', label: codeText + ' · ' + ONYX_ERRORS.get(code),
      verified: false, evidence: 'manual-list' };
  }
  return { code, hex: null, codeText, kind: 'unknown', label: 'Unrecognized controller state', verified: false };
}

export function describeState(value, boiler) {
  if (boiler === 'onyx') return describeOnyxError(value);
  if (boiler === 'peltec') return describePeltecAlarms(value);
  if (typeof value !== 'string' || !/^\d{1,5}$/.test(value) || Number(value) > 65535) {
    return { code: null, hex: null, kind: 'unavailable', label: 'Controller state unavailable', verified: false };
  }
  const code = Number(value), hex = '0x' + code.toString(16).padStart(4, '0');
  if (CANDIDATES.has(code)) return { code, hex, kind: 'possible-alarm', label: CANDIDATES.get(code), verified: false,
    evidence: code === 11 || code === 24 ? 'field-identification' : 'tech-rs-observation' };
  if (OPERATING.has(code)) return { code, hex, kind: 'state', label: 'No mapped alarm in reported state', verified: false };
  return { code, hex, kind: 'unknown', label: 'Unrecognized controller state', verified: false };
}

export function isAlert(state) {
  return state.kind === 'possible-alarm' || state.kind === 'unknown';
}

export function reportedState(entry, now, boiler, interval = ALARM_STALE_SECONDS) {
  return { ...describeState(entry?.value, boiler), receivedAt: entry?.ts ?? null,
    stale: !entry || now - entry.ts > interval || entry.ts > now,
    // Existing firmware republishes cached values. Broker receipt is NOT UART freshness.
    sourceFreshness: 'unverified' };
}

// Runs contain consecutive equal reports, not alarm episodes or true durations.
// Persist separately from downsampled/short-lived graph history.
export function initializeAlarmHistory(db, interval = ALARM_STALE_SECONDS) {
  db.exec(`CREATE TABLE IF NOT EXISTS controller_state_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT, boiler TEXT NOT NULL, value TEXT NOT NULL,
    first_received INTEGER NOT NULL, last_received INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_controller_state_boiler_id ON controller_state_reports(boiler,id);`);
  const previous = db.prepare('SELECT * FROM controller_state_reports WHERE boiler=? ORDER BY id DESC LIMIT 1');
  const insert = db.prepare('INSERT INTO controller_state_reports (boiler,value,first_received,last_received) VALUES (?,?,?,?)');
  const update = db.prepare('UPDATE controller_state_reports SET last_received=? WHERE id=?');
  return ({ topic, value, ts }) => {
    const boiler = topic.split('/')[1], last = previous.get(boiler);
    if (last && last.value === value && ts >= last.last_received && ts - last.last_received <= interval) {
      update.run(ts, last.id);
    } else {
      insert.run(boiler, value, ts, ts);
    }
  };
}
