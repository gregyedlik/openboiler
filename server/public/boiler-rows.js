// Lay out the existing live elements once. Their IDs, subscriptions and freshness
// rules remain shared with the phone carousel and the standard dashboard.
function buildBoilerRow(boiler, panel, barMode) {
  function group(className) {
    const element = document.createElement('div');
    element.className = className;
    return element;
  }
  const byId = suffix => document.getElementById(boiler.id + '-' + suffix);
  const identity = group('row-identity');
  const temperatures = group('row-temperatures');
  const equipment = group('row-equipment');
  const rooms = group('row-rooms');

  function metric(label, value, container = document.createElement('div')) {
    const name = document.createElement('span');
    name.textContent = label;
    container.classList.add('equipment-reading');
    container.replaceChildren(name, value);
    equipment.append(container);
  }

  for (const reading of boiler.big) temperatures.append(byId(reading.key + '-card'));
  identity.append(panel.querySelector('.panel-header'), temperatures, panel.querySelector('.panel-footer'));

  const fuelCard = byId('fuel-card');
  fuelCard.classList.remove('card-med');
  metric('Fuel level', byId('fuel'), fuelCard);
  let valve;
  for (const reading of boiler.small) {
    const value = byId(reading.key);
    if (reading.subLabel) {
      if (!valve) {
        valve = group('valve-readings');
        metric('4-way ' + reading.subLabel, valve);
      }
      valve.append(value);
    } else {
      metric(reading.label, value);
    }
  }
  if (boiler.buffer) {
    metric('Buffer', panel.querySelector('.buffer-stack'));
    if (boiler.buffer.level) metric('Buffer level', panel.querySelector('.buffer-level'));
  }
  if (boiler.power) {
    const powerLabel = byId('power-label');
    metric('Power', byId('power-level'));
    equipment.lastElementChild.firstChild.replaceWith(powerLabel);
    metric('Auger time', byId('power-feed'));
  }
  for (const sensor of boiler.thermostats) {
    const card = document.getElementById('thermo-' + sensor.deviceId + '-card');
    const label = card.querySelector('.label');
    const actual = card.querySelector('.value');
    const status = card.querySelector('.thermo-right');
    card.className = 'room-reading';
    card.replaceChildren(label, actual, status);
    rooms.append(card);
  }
  const overlay = panel.querySelector('.stale-overlay');
  if (barMode) {
    const header = identity.querySelector('.panel-header');
    if (boiler.id === 'duo-uni') header.append(document.getElementById('ext-temp'));
    header.append(identity.querySelector('.panel-footer'));
    for (const card of temperatures.children) {
      const label = card.querySelector('.label');
      label.prepend(card.querySelector('.icon'), ' ');
      card.prepend(label);
      if (card.style.display === 'none') {
        card.style.display = '';
        card.classList.add('missing');
      }
    }
    const headings = document.querySelector('.row-headings .room-headings').cloneNode(true);
    headings.firstElementChild.textContent = 'Room';
    rooms.prepend(headings);
    equipment.append(fuelCard);
    panel.replaceChildren(identity, rooms, equipment, overlay);
  } else {
    panel.replaceChildren(identity, equipment, rooms, overlay);
  }
  return identity;
}
