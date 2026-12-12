// Keep timestamps as real UTC instants; only their display uses Budapest time.
// In particular, never shift chart data by today's offset: it breaks DST history.
(function () {
  var zone = 'Europe/Budapest';
  function formatter(options) {
    return new Intl.DateTimeFormat('en-GB', Object.assign({ timeZone: zone, hourCycle: 'h23' }, options));
  }
  var clock = formatter({ hour: '2-digit', minute: '2-digit', second: '2-digit' });
  var minute = formatter({ hour: '2-digit', minute: '2-digit' });
  var dateTime = formatter({ year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'short' });
  var day = formatter({ weekday: 'short', month: 'short', day: 'numeric' });
  var shortDay = formatter({ weekday: 'short', day: 'numeric' });
  var dayKey = formatter({ year: 'numeric', month: '2-digit', day: '2-digit' });
  var year = formatter({ year: 'numeric' });
  var month = formatter({ month: 'short' });
  function chartMs(time) {
    if (typeof time === 'number') return time * 1000;
    if (typeof time === 'string') return Date.parse(time);
    return Date.UTC(time.year, time.month - 1, time.day);
  }
  globalThis.BoilerTime = Object.freeze({
    zone: zone,
    // Chart series connect distant samples even through whitespace. Separate
    // recorded stretches at missing observations and weekly replay resets.
    replayRuns: function (points, {bucketSeconds, replaySeconds, replayPhase = 0}) {
      const cycle = t => Math.floor((t + replayPhase) / replaySeconds);
      const runs = [[]];
      let previous;
      for (const point of points) {
        if (point.value == null) continue;
        if (previous && (point.time - previous.time > bucketSeconds ||
            cycle(previous.time) !== cycle(point.time))) runs.push([]);
        runs.at(-1).push(point);
        previous = point;
      }
      return runs;
    },
    clock: function (ms) { return clock.format(ms); },
    dateTime: function (ms) { return dateTime.format(ms); },
    day: function (ms) { return day.format(ms); },
    dayKey: function (ms) { return dayKey.format(ms); },
    chartTime: function (time) { return minute.format(chartMs(time)); },
    chartDay: function (time) { return shortDay.format(chartMs(time)); },
    chartLabel: function (time) { return dateTime.format(chartMs(time)); },
    chartTick: function (time, type) {
      var ms = chartMs(time);
      if (type === 0) return year.format(ms);
      if (type === 1) return month.format(ms);
      if (type === 2) return shortDay.format(ms);
      return type === 4 ? clock.format(ms) : minute.format(ms);
    },
  });
})();
