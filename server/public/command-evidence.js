// Display-only annotations. Never use these hypotheses to send RS commands or
// change alarm qualification. Stored values and MQTT decoding remain unchanged.
(function () {
  var dictionary = 'https://dzien.net/tech/?baza=slownik';
  var upstream = 'https://github.com/agirilovich/Tech_RS-mqtt-gateway/blob/2973af7542c41830dfa790e6506bdec48dda8387/include/CTechManager.h';
  var notes = {};
  function add(code, name, confidence, note, source) {
    notes[code] = { name: name, confidence: confidence, note: note, source: source || dictionary };
  }
  var commandNote = 'Command-side field, separate from the current setting. A zero here does not mean a 0°C target. The Pico sends empty acknowledgements; command/echo semantics are not fully verified.';
  ['01f6', '028e', '02f7', '0405'].forEach(function (code, i) {
    add(code, ['CO setpoint command', 'DHW setpoint command', 'Valve setpoint command', 'Room target command'][i], 'documented', commandNote);
    notes[code].unit = '';
  });
  ['0245', '0298', '0299'].forEach(function (code, i) {
    add(code, ['Pump mode command', 'Clock command', 'Weekday command'][i], 'documented', 'Command-side field, separate from reported pump mode, clock or weekday. Zero may be an unused command slot; it is not a current setting.');
  });
  add('01f9', 'Room regulator status field', 'documented', 'Related TECH documentation names regulator status. This is not proof of a physical room controller: all three K1Pv4s use the Pico as an emulated RS participant, and this field reports zero.');
  add('0209', 'Ignition command field', 'documented', 'Ignition-related command slot. Zero does not establish whether the boiler is burning.');
  add('020a', 'Extinguishing command field', 'documented', 'Extinguishing-related command slot. Command acceptance and live combustion state are different things.');
  add('0311', 'Room temperature field', 'documented', 'Named room measurement in the upstream decoder. Scale and zero validity are unverified here; the Pico does not supply a room-temperature reading.', upstream);
  add('0312', 'Room target field', 'documented', 'Named room target in the upstream decoder. Scale and zero validity are unverified here.', upstream);
  add('0404', 'Room target limits', 'documented', 'Related TECH dictionary identifies room target bounds. Packing and units are unverified; retain the number instead of inventing a temperature range.');
  add('0406', 'Room target correction', 'documented', 'Related TECH dictionary identifies a room-target correction. Signedness, scale and the meaning of zero are unverified.');
  add('157f', 'Room control flag?', 'inferred', 'The dictionary itself marks this interpretation with a question mark. Agro reports 0 and Duo 1 although both have RS room mode enabled. Demand or a subordinate setting may explain it; polarity is unresolved.');
  add('1591', 'Ignition in progress', 'inferred', 'Agro and Duo Uni reported short 0 → 1 → 0 pulses around startup. The TECH dictionary calls the corresponding parameter 0x0209 (0x1591 minus 5000 decimal) ignition.');
  notes['1591'].values = { '0':'Inactive', '1':'Active' };
  add('1592', 'Extinguishing in progress', 'inferred', 'The TECH dictionary calls parameter 0x020A (0x1592 minus 5000 decimal) extinguishing. All three boilers have reported 0 in the retained samples.');
  notes['1592'].values = { '0':'Inactive', '1':'Active' };
  add('1610', 'Standby flag', 'documented', 'Related TECH dictionary lists standby, 0/1. It should not be used by itself to infer combustion or an alarm.');
  add('1788', 'Ethernet message family', 'documented', 'Upstream treats this as a special message family, not an ordinary measurement. Zero appears in published Ethernet handshakes. Payload structure needs original frames.', upstream);
  add('183c', 'DHW schedule adjustment', 'documented', 'A firsthand TECH report identifies the weekly DHW target adjustment as an integer. These K1Pv4 samples are all zero; exact scale and signedness remain unverified.', 'https://www.elektroda.pl/rtvforum/topic2689981-300.html#20378596');
  ['0363', '0365', '0367'].forEach(function (code) {
    add(code, 'Unknown', 'unresolved', 'No supported functional meaning. Observed values are zero. Original ordered frames and a changing observation are needed.');
  });
  notes['0367'].note += ' Adding 5000 gives the valve selector 0x16ef, but arithmetic alone does not decode this field.';
  add('1684', 'Heating-water target adjustment', 'inferred', 'The related TECH gateway decodes this as a signed 16-bit adjustment. The chart uses the signed value and the table preserves the raw reading. The units and effect on K1Pv4 are unverified.', 'https://github.com/agirilovich/Tech_RS-mqtt-gateway/blob/2973af7542c41830dfa790e6506bdec48dda8387/src/CTechManager.cpp');
  notes['1684'].signed16 = true;
  add('170a', 'Valve target adjustment', 'documented', 'Upstream identifies a valve adjustment. Its physical scope and scale need validation; valve context is lost by the current Pico dictionary.', upstream);
  add('16ef', 'Valve dataset selector', 'documented', 'Selects the context for subsequent valve fields in upstream parsing. The Pico discards ordered context, so this latest selector cannot safely identify the valve belonging to another row.', upstream);
  add('16c2', 'Valve address', 'documented', 'Protocol address, not a valve position. Zero and 65535 occur with cycling dataset IDs. These values do not count installed valves; context is lost before MQTT.', upstream);
  add('1624', 'Valve type', 'documented', 'Related TECH enumeration: 1 central heating, 2 underfloor. This labels the reported configuration, not proof of installed plumbing. Dataset context is not preserved.');
  notes['1624'].values = { '0':'Mixing valve', '1':'Central heating', '2':'Underfloor' };
  add('1680', 'Valve status flag', 'documented', 'Related TECH dictionary: 0 stop, 1 active. This is not measured actuator motion or opening direction. Dataset context is not preserved.');
  notes['1680'].values = { '0':'Inactive flag', '1':'Active flag' };
  add('15cd', 'Pump mode', 'documented', 'Reported pump operating mode. Actual pump ON/OFF readings are separate.');
  notes['15cd'].values = { '0':'Heating only', '1':'Hot-water priority', '2':'Parallel pumps', '3':'Summer mode' };
  add('1621', 'Controller weekday', 'documented', 'TECH weekday convention: 0 Sunday through 6 Saturday. This is the controller clock, not the server receipt date.', 'https://www.elektroda.pl/rtvforum/topic2689981.html#16126805');
  notes['1621'].values = { '0':'Sunday', '1':'Monday', '2':'Tuesday', '3':'Wednesday', '4':'Thursday', '5':'Friday', '6':'Saturday' };
  add('15a7', 'Controller type ID', 'documented', 'Raw controller-family ID. Both sampled K1Pv4s report 7; it does not identify exact controller firmware.', upstream);
  add('16ff', 'Controller model ID', 'documented', 'Raw model ID. Both sampled K1Pv4s report 3; this is not a software version.', upstream);
  add('_version', 'Pico firmware version', 'local', 'Version of our Pico application, not the K1Pv4 firmware.', null);
  notes['_version'].source = null;
  add('157c', 'Controller state / alarm code', 'documented', 'Contains operating states and alarm codes. Some community references mix decimal and hexadecimal, so the raw code is shown.', 'https://www.elektroda.pl/rtvforum/topic2689981-30.html#16127771');
  var temperatures = ['157d','15b7','1681','16c1','166e','16f8','1614'];
  temperatures.forEach(function (code) {
    if (!notes[code]) notes[code] = { confidence:'documented', source:upstream,
      note:'Server decodes signed 16-bit tenths of a degree. −200°C is treated as an unavailable measurement, not a physical temperature. The exact missing-sensor reason is unknown.' };
  });
  notes['1614'].note += ' Valve identity is uncertain because dataset context is lost before MQTT.';
  ['157e','1616','167f'].forEach(function (code) {
    notes[code] = { confidence:'documented', source:upstream, note:'Reported target in whole degrees Celsius, separate from the low-ID command field. This is a configured target, not measured water temperature.' };
  });
  notes['167f'].note += ' Valve context is lost before MQTT; other rows cannot reliably identify its dataset.';
  ['169e','169f','16c3'].forEach(function (code) {
    notes[code] = { confidence:'documented', source:dictionary, note:'Packed target limits: low byte minimum, high byte maximum, in whole degrees. The server has already formatted this as a range. It is not a scalar temperature or a measured operating range.' };
  });
  ['1587','1588','1589','158b','16b9'].forEach(function (code) {
    notes[code] = { confidence:'documented', source:upstream, note:'Reported output state, displayed as ON/OFF by the server. It does not independently confirm motor rotation or water flow. The Pico may repeat cached values.' };
  });
  notes['159b'] = { confidence:'documented', source:upstream, note:'Reported fan drive percentage, not measured RPM. Absence of this command is not zero fan speed.' };
  notes['1620'] = { confidence:'documented', source:upstream, note:'Controller clock: high byte hours, low byte minutes. No timezone is encoded. It can differ from Budapest server receipt time.' };
  notes['16f1'] = { confidence:'documented', source:'https://www.elektroda.pl/rtvforum/topic2689981-120.html#16885642', note:'Related TECH captures establish raw / 512 as fuel percentage. The server currently rounds it; this is a controller estimate, not measured fuel mass.' };
  notes['16f2'] = { confidence:'documented', source:notes['16f1'].source, note:'Controller estimate of remaining fuel time in hours on related TECH devices. Not currently present in the sampled K1Pv4 streams.' };
  notes['15ac'] = { confidence:'documented', source:upstream, note:'Reported valve opening percentage. This is not a measured flow rate. The current Pico loses the valve dataset context.' };
  // Mareli Onyx Hydro: datapoints of its Tiemme controller, published by the ESP32-C6
  // bridge as _<number>. Names follow community work on other Tiemme boards unless
  // marked as checked on this stove.
  var tiemme = 'https://github.com/leoshusar/4heat-esphome';
  function onyx(code, name, unit, confidence, note) {
    notes['_' + code] = { name: name, unit: unit, confidence: confidence, note: note, source: tiemme };
  }
  onyx('30017', 'Boiler water temp', '\u00B0C', 'checked', 'Onyx boiler water temperature in whole degrees.');
  onyx('30005', 'Flue gas temp', '\u00B0C', 'checked', 'Onyx flue gas temperature in whole degrees.');
  onyx('30001', 'Controller state', '', 'tiemme', 'Onyx operating state. 0 matched the stove being off; the other names still need checking against a real ignition.');
  notes['_30001'].values = { '0':'Off', '1':'Check-up', '2':'Ignition', '3':'Stabilising', '4':'Ignition', '5':'Running', '6':'Modulating',
    '7':'Shutting down', '8':'Safety', '9':'Blocked', '10':'Re-ignition', '11':'Standby',
    '30':'Ignition', '31':'Ignition', '32':'Ignition', '33':'Ignition', '34':'Ignition' };
  onyx('30002', 'Error number', '', 'tiemme', 'Onyx error number, shown on the stove as ErNN; 0 means none. A nonzero number raises an alarm.');
  notes['_30002'].values = { '0':'No error' };
  onyx('20364', 'Power setting', '', 'tiemme', 'Power level selected on the stove. Unlike the other rows this is a setting, read with a separate kind of query; the box never changes it. On other boards the manual levels count from 1 and the next number means automatic.');
  onyx('30025', 'Fan speed', 'rpm', 'tiemme', 'Onyx combustion fan speed. Reads 0 with the stove off.');
  onyx('30008', 'Fan speed target', 'rpm', 'tiemme', 'Onyx fan speed assigned to the current power level on other boards.');
  onyx('30020', 'Water pressure', 'mbar', 'tiemme', 'Reads 0 on this stove, as its own screen does.');
  onyx('30084', 'Pump (other boards)', '', 'inferred', 'The pump on other Tiemme boards. On this stove it read 0 throughout, also while running at 65 \u00B0C, so it is not the pump here.');
  onyx('40016', 'Output flags', '', 'inferred', 'One output per digit, counted from the right. On this stove, 4 December 2026: entering standby with 78 \u00B0C water, the 2nd digit went off with the auger, the 3rd stayed on with the exhaust fan and the 5th stayed on, as the circulation pump does. The pump tile and band use the 5th digit; it went off at 47 \u00B0C water and back on at 51 \u00B0C (4 and 5 December). The 1st digit is set only during ignition (the igniter). Before a restart from standby, with the fan at 2650 rpm, the 8th digit is set for about three minutes and the 7th switches every 35 seconds (brazier cleaning). NG21 boards use other positions.');
  notes['_40016'].flags = [
    { digit: 5, set: '1', text: 'Pump on', clear: 'Pump off' },
    { digit: 2, set: '1', text: 'Auger on' },
    { digit: 3, set: '1', text: 'Fan on' },
    { digit: 1, set: '1', text: 'Igniter on' },
    { digit: 8, set: '1', text: 'Cleaning' },
    { digit: 7, set: '1', text: 'Cleaning motor on' },
  ];
  onyx('30006', 'Room temp', '\u00B0C', 'tiemme', 'Reads 0 on this stove; no room probe is known to be fitted.');
  onyx('30012', 'Buffer temp', '\u00B0C', 'tiemme', 'Reads 0 on this stove; no buffer probe is known to be fitted.');
  onyx('30011', 'Auger state', '', 'tiemme', 'Reads 110 with the stove off; other boards report small numbers for auger speed steps and 255 during ignition.');
  onyx('30026', 'Air flow', '', 'tiemme', 'Air flow number on other boards. Reads 0 with the stove off.');
  onyx('30033', 'Draught', '', 'inferred', 'Possibly the flue depression in pascals on other boards. Reads 0 with the stove off.');
  onyx('50010', 'Auger time', '', 'tiemme', 'Auger on-time on other boards, in hundredths. Reads 0 with the stove off.');
  onyx('40007', 'Input flags', '', 'checked', 'One input per digit. The 3rd digit from the right is the room thermostat contact: 0 means heat demand. On 4 December 2026 it matched every start and stop of the stove.');
  notes['_40007'].flags = [
    { digit: 3, set: '0', text: 'Heat demand', clear: 'No heat demand' },
    // Set from 77 to 72 °C on 4 December 2026, while the stove modulated and then stood by.
    { digit: 5, set: '1', text: 'Water at set temperature' },
  ];
  function numeric(value) {
    if (!/^-?\d+(?:\.\d+)?$/.test(String(value))) return null;
    var n = Number(value); return Number.isFinite(n) ? n : null;
  }
  function unavailable(code, value) {
    var n = numeric(value);
    return temperatures.includes(code) && (n === -200 || (code === '1681' && n === -100));
  }
  // A flag datapoint carries one flag per decimal digit, counted from the right from 1.
  function flagDigit(value, digit) {
    if (!/^\d+$/.test(String(value))) return null;
    var s = String(value);
    return digit <= s.length ? s.charAt(s.length - digit) : '0';
  }
  function annotation(code, value) {
    var info = notes[code];
    if (unavailable(code, value)) return 'Unavailable';
    if (info && info.values && Object.hasOwn(info.values, String(value))) return info.values[String(value)];
    if (info && info.flags) {
      var parts = info.flags.map(function (f) {
        var d = flagDigit(value, f.digit);
        if (d === null) return null;
        return d === f.set ? f.text : (f.clear || null);
      }).filter(Boolean);
      return parts.length ? parts.join(', ') : null;
    }
    if (info && info.signed16) {
      var signed = chartValue(code, value);
      if (signed !== null && signed !== Number(value)) return String(signed);
    }
    return null;
  }
  function chartValue(code, value) {
    if (unavailable(code, value)) return null;
    if (value === 'ON') return 1;
    if (value === 'OFF') return 0;
    var n = numeric(value); // Text, times and min/max ranges are not scalar zeroes.
    if (!notes[code] || !notes[code].signed16) return n;
    if (!Number.isInteger(n) || n < 0 || n > 65535) return null;
    return n >= 32768 ? n - 65536 : n;
  }
  globalThis.BoilerCommandEvidence = { notes:notes, annotation:annotation, chartValue:chartValue, unavailable:unavailable };
})();
