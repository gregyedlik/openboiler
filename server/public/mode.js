if (OpenBoiler.demo) {
  document.title = 'Demo · ' + document.title;
  const status = document.getElementById('status-text');
  if (status) {
    const label = document.createElement('a');
    label.href = '/';
    label.title = 'OpenBoiler home';
    label.style.cssText = 'font-weight:700;text-decoration:none';
    label.textContent = document.getElementById('carousel') ? 'OpenBoiler' : 'OpenBoiler demo';
    label.style.color = '#a41931';
    status.before(label);
  } else {
    const label = document.createElement('div');
    label.textContent = 'OpenBoiler demo · Simulated readings';
    label.style.cssText = 'text-align:center;color:#8b1731;font:600 13px/28px system-ui;';
    document.body.prepend(label);
  }
}
