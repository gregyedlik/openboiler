if (OpenBoiler.demo) {
  // Keep the mobile preview from nesting the homepage or charts inside itself.
  if (window.self !== window.top && new URLSearchParams(location.search).get('preview') === 'phone') {
    const base = document.createElement('base');
    base.target = '_top';
    document.head.append(base);
  }
  document.title = 'Demo · ' + document.title;
  const status = document.getElementById('status-text');
  if (status) {
    const label = document.createElement('a');
    label.href = '/';
    label.title = 'OpenBoiler home · Recorded controller data on a weekly replay clock.';
    label.style.cssText = 'font-weight:700;text-decoration:none';
    label.textContent = document.getElementById('carousel') ? 'OpenBoiler' : 'OpenBoiler demo';
    label.style.color = '#a41931';
    status.before(label);
  } else {
    const label = document.createElement('div');
    label.textContent = location.pathname.endsWith('/fuel.html')
      ? 'Recorded week · Controller fuel levels'
      : 'Recorded controller data · Times follow the weekly replay';
    label.style.cssText = 'text-align:center;color:#8b1731;font:600 13px/1.5 system-ui;padding:5px 12px;';
    document.body.prepend(label);
  }
}
