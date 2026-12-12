(function () {
  const names = { agro: 'Agro', sigma: 'Sigma', 'duo-uni': 'Duo Uni', onyx: 'Onyx', peltec: 'PelTec' };

  function timedSignal(ms) {
    if (typeof AbortSignal.timeout === 'function') return AbortSignal.timeout(ms);
    const controller = new AbortController();
    setTimeout(() => controller.abort(), ms);
    return controller.signal;
  }

  function node(tag, text, className) {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  function reportLabel(report) {
    if (report.kind === 'state') return 'No alarm reported';
    if (report.kind === 'unknown') return 'Unrecognized state';
    if (report.kind === 'unavailable') return 'State unavailable';
    return report.label;
  }

  function timeTag(ms, text) {
    const time = node('time', text);
    time.dateTime = new Date(ms).toISOString();
    time.title = BoilerTime.dateTime(ms);
    return time;
  }

  function mount(root) {
    const currentList = root.querySelector('#boiler-reports');
    const notice = root.querySelector('#report-notice');
    const history = root.querySelector('#history-list');
    const heading = root.querySelector('#history-heading');
    const alerts = root.querySelector('#alerts');
    const all = root.querySelector('#all');
    const latest = root.querySelector('#latest');
    const older = root.querySelector('#older');
    const shortDate = new Intl.DateTimeFormat('en-GB', { timeZone: BoilerTime.zone, day: 'numeric', month: 'short' });
    const longDate = new Intl.DateTimeFormat('en-GB', {
      timeZone: BoilerTime.zone, day: 'numeric', month: 'long', year: 'numeric',
    });

    let view = { alertsOnly: true, before: null };
    let nextCursor = null;
    let lastData;
    let historyKey;
    let pending;
    let requestId = 0;

    function renderCurrent(data, failed) {
      if (!data) return;
      currentList.replaceChildren(...Object.entries(names).filter(([id]) => OpenBoiler.profiles.includes(id)).map(([id, name]) => {
        const report = data.current[id];
        const received = report.receivedAt != null;
        const stale = received && report.stale;
        const alarm = report.kind === 'possible-alarm';
        const unknown = report.kind === 'unknown';
        const card = node('article', undefined,
          'boiler' + (failed || stale || unknown || report.kind === 'unavailable' ? ' stale' : alarm ? ' alarm' : ''));
        const heading = node('h3', name);
        let status = alarm ? 'Alarm' : reportLabel(report);
        let detail = alarm ? report.label : unknown ? `Controller code ${report.hex || report.codeText}` : null;

        if (stale || failed) {
          status = failed ? 'Status unavailable' : 'Report out of date';
          if (received) {
            detail = alarm ? 'Last reported alarm: ' + report.label : report.kind === 'state'
              ? 'Last report showed no alarm' : 'Last report: ' + reportLabel(report);
          }
        } else if (!received) {
          status = OpenBoiler.demo ? 'No recorded report here' : 'No report received';
        }
        card.append(heading, node('p', status, 'boiler-state'));
        if (detail) card.append(node('p', detail, 'boiler-detail'));
        if (received) {
          const ms = report.receivedAt * 1000;
          const showDate = stale || failed || BoilerTime.dayKey(ms) !== BoilerTime.dayKey(data.generatedAt * 1000);
          const text = showDate ? shortDate.format(ms) + ', ' + BoilerTime.chartTime(report.receivedAt) : BoilerTime.clock(ms);
          const receipt = node('p', 'Received ', 'received');
          receipt.append(timeTag(ms, text));
          card.append(receipt);
        }
        return card;
      }));
    }

    function renderHistory(data, requested) {
      const key = JSON.stringify([requested.alertsOnly, data.history]);
      if (historyKey === key) return;
      historyKey = key;
      const openRows = new Set(Array.from(history.querySelectorAll('.report[open]'), row => row.dataset.id));
      const focusedRow = history.contains(document.activeElement) && document.activeElement.closest('.report');
      const focusedId = focusedRow && focusedRow.dataset.id;
      let restoreFocus;

      const content = document.createDocumentFragment();
      let dayKey;
      let day;
      for (const report of data.history) {
        const firstMs = report.firstReceived * 1000;
        const lastMs = report.lastReceived * 1000;
        const date = BoilerTime.dayKey(firstMs);
        if (date !== dayKey) {
          day = node('section', undefined, 'day');
          const header = node('header', undefined, 'day-header');
          header.append(node('h3', longDate.format(firstMs)));
          if (!dayKey) header.append(node('span', 'First received', 'time-label'));
          day.append(header);
          content.append(day);
          dayKey = date;
        }

        const kind = report.kind === 'possible-alarm' ? 'alarm' : report.kind;
        const row = node('details', undefined, 'report ' + kind);
        row.dataset.id = report.id;
        row.open = openRows.has(row.dataset.id);
        const summary = node('summary');
        const firstTime = timeTag(firstMs, BoilerTime.chartTime(report.firstReceived));
        firstTime.setAttribute('aria-label', 'First received at ' + BoilerTime.clock(firstMs));
        summary.append(node('span', names[report.boiler], 'report-boiler'), node('span', reportLabel(report), 'event-label'), firstTime);
        if (row.dataset.id === focusedId) restoreFocus = summary;

        const details = node('dl', undefined, 'event-detail');
        const lastText = date === BoilerTime.dayKey(lastMs) ? BoilerTime.clock(lastMs) : BoilerTime.dateTime(lastMs);
        for (const [term, value] of [
          ['First received', timeTag(firstMs, BoilerTime.clock(firstMs))],
          ['Last received', timeTag(lastMs, lastText)],
          ['Controller code', report.hex ? node('code', '0x' + report.hex.slice(2).toUpperCase())
            : report.codeText ? node('code', report.codeText) : 'Unavailable'],
        ]) {
          const item = node('div');
          const description = node('dd');
          description.append(value);
          item.append(node('dt', term), description);
          details.append(item);
        }
        row.append(summary, details);
        day.append(row);
      }
      if (!content.childElementCount) {
        content.append(node('p', requested.alertsOnly ? (OpenBoiler.demo ? 'No alerts in the recorded samples.' : 'No alerts in the retained history.') : 'No recorded reports yet.', 'empty'));
      }
      history.replaceChildren(content);
      if (focusedId) (restoreFocus || (requested.alertsOnly ? alerts : all)).focus({ preventScroll: true });
    }

    function showNotice(text) {
      notice.textContent = text;
      notice.hidden = !text;
    }

    async function refresh(requested, moveFocus = false) {
      const id = ++requestId;
      pending = true;
      if (moveFocus || requested !== view) history.setAttribute('aria-busy', 'true');
      try {
        const url = new URL('api/alarms', new URL('.', location.href));
        url.searchParams.set('limit', requested.alertsOnly ? '12' : '30');
        if (requested.alertsOnly) url.searchParams.set('filter', 'alerts');
        if (requested.before) url.searchParams.set('before', requested.before);
        const response = await fetch(url, { cache: 'no-store', signal: timedSignal(8000) });
        if (!response.ok) throw new Error('Alarm status unavailable');
        const data = await response.json();
        if (id !== requestId) return;

        lastData = data;
        renderCurrent(data, false);
        renderHistory(data, requested);
        view = requested;
        nextCursor = data.nextCursor;
        alerts.setAttribute('aria-pressed', String(view.alertsOnly));
        all.setAttribute('aria-pressed', String(!view.alertsOnly));
        latest.hidden = !view.before;
        older.hidden = !nextCursor;
        showNotice(!data.storageOk || data.droppedSinceRestart ? 'Recording problem: history may be incomplete.' : '');
        if (moveFocus) heading.focus();
      } catch {
        if (id !== requestId) return;
        renderCurrent(lastData, true);
        showNotice(lastData ? 'Updates are unavailable. Showing the last received reports.' : 'Boiler reports are temporarily unavailable.');
      } finally {
        if (id === requestId) {
          pending = false;
          history.removeAttribute('aria-busy');
        }
      }
    }

    alerts.onclick = () => refresh({ alertsOnly: true, before: null });
    all.onclick = () => refresh({ alertsOnly: false, before: null });
    latest.onclick = () => refresh({ ...view, before: null }, true);
    older.onclick = () => { if (nextCursor) refresh({ ...view, before: nextCursor }, true); };
    refresh(view);
    setInterval(() => { if (!pending) refresh(view); }, 10000);
  }
  function mountBubbles(containers, options) {
    options = options || {};
    var cards = {}, busy = false;
    Object.keys(containers).forEach(function (id) {
      var card = cards[id] = node('a', undefined, 'card alarm-bubble');
      card.href = 'alarms.html';
      card.hidden = true;
      var icon = node('span', '⚠️', 'icon');
      icon.setAttribute('aria-hidden', 'true');
      var content = node('div', undefined, 'alarm-bubble-content');
      content.append(node('strong'), node('span'));
      card.append(icon, content);
      containers[id].prepend(card);
    });
    async function refresh() {
      if (busy) return;
      busy = true;
      try {
        var url = new URL('api/alarms', new URL('.', location.href));
        url.searchParams.set('limit', '1');
        var response = await fetch(url, { cache: 'no-store', signal: timedSignal(8000) });
        if (!response.ok) throw new Error('Alarm status unavailable');
        var data = await response.json();
        Object.keys(cards).forEach(function (id) {
          var card = cards[id], state = data.current[id];
          card.hidden = !state || state.stale || !['possible-alarm', 'unknown'].includes(state.kind);
          if (card.hidden) return;
          card.className = 'card alarm-bubble ' + state.kind;
          card.children[1].children[0].textContent = state.kind === 'possible-alarm' ? 'Alarm' : 'Unrecognized state';
          card.children[1].children[1].textContent = state.label + (state.hex ? ' (' + state.hex + ')'
            : state.kind === 'unknown' && state.codeText ? ' (' + state.codeText + ')' : '');
          card.title = 'Reported by ' + names[id] + '. Time reflects server receipt.';
        });
      } catch (error) {
        // Historical reports remain on the details page; they are not active bubbles.
        Object.keys(cards).forEach(function (id) { cards[id].hidden = true; });
      } finally {
        busy = false;
        if (options.onLayout) options.onLayout();
      }
    }
    refresh();
    setInterval(refresh, 10000);
  }
  globalThis.BoilerAlarms = { mountBubbles };

  const alarmPage = document.getElementById('alarms');
  if (alarmPage) {
    // Boiler-specific bookmarks open the shared history.
    const url = new URL(location.href);
    if (url.searchParams.has('boiler')) {
      url.searchParams.delete('boiler');
      history.replaceState(null, '', url.href);
    }
    if (OpenBoiler.demo) {
      const about = alarmPage.querySelectorAll('.about p');
      about[0].textContent = 'Reports follow the weekly replay clock. Each row groups consecutive matching controller reports.';
      about[1].textContent = 'The recording includes one reading per roughly ten-minute interval when available. It can miss brief events.';
      about[2].textContent = 'Some controllers only have reports for part of the week.';
    }
    mount(alarmPage);
  }
})();
