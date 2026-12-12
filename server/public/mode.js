if (OpenBoiler.demo) {
  document.title = 'Demo · ' + document.title;
  if (window.self !== window.top && new URLSearchParams(location.search).get('preview') === 'phone') {
    // Links in the homepage phone should open in the surrounding tab.
    const base = document.createElement('base');
    base.target = '_top';
    document.head.append(base);
    const label = document.createElement('strong');
    label.textContent = 'OpenBoiler';
    label.style.color = '#a41931';
    document.getElementById('status-text')?.before(label);
  } else {
    const nav = document.createElement('nav');
    nav.className = 'demo-nav';
    nav.setAttribute('aria-label', 'Demo navigation');
    const home = document.createElement('a');
    home.href = '/';
    home.textContent = '← Back to OpenBoiler';
    nav.append(home);

    const hardware = document.querySelector('.hardware-link');
    if (hardware) {
      // Keep navigation outside the dashboard's automatic scaling.
      hardware.removeAttribute('class');
      nav.append(hardware);
    } else {
      const dashboard = document.querySelector('a[href="./"]');
      if (dashboard) {
        const parent = dashboard.parentElement;
        dashboard.removeAttribute('class');
        dashboard.textContent = 'Demo dashboard';
        nav.append(dashboard);
        if (parent.matches('nav') && !parent.childElementCount) parent.remove();
      }
      if (!document.getElementById('status-text')) {
        const label = document.createElement('div');
        label.textContent = location.pathname.endsWith('/fuel.html')
          ? 'Recorded week · Controller fuel levels'
          : 'Recorded controller data · Times follow the weekly replay';
        label.className = 'demo-caption';
        document.body.prepend(label);
      }
    }
    const styles = document.createElement('link');
    styles.rel = 'stylesheet';
    styles.href = 'demo-nav.css';
    document.head.append(styles);
    document.body.prepend(nav);
    document.documentElement.classList.add('demo-site');
  }
}
