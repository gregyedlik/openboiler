(function () {
  var root = document.getElementById('push-controls');
  if (!root) return;
  if (globalThis.OpenBoiler && !OpenBoiler.push) { root.hidden = true; return; }
  var enable = document.getElementById('push-enable');
  var test = document.getElementById('push-test');
  var status = document.getElementById('push-status');
  var deviceState = document.getElementById('push-device-state');
  var prompt = document.getElementById('push-prompt');
  var later = document.getElementById('push-later');
  var base = new URL('.',location.href), config, registration, subscription, device, renew = false;
  var storageKey = 'defro-push:' + base.pathname;
  // There is no off switch here: a device that allows notifications stays registered.
  var blocked = 'Notifications are blocked. Allow them for Boilers in this device’s notification settings, then reopen the app.';
  function show(text, label) {
    status.textContent = text;
    if (deviceState && label) deviceState.textContent = label;
  }
  function controls(enabled) {
    enable.hidden = enabled;
    if (test) {
      test.disabled = !enabled;
      if (deviceState) test.hidden = !enabled;
    }
    if (deviceState) deviceState.textContent = enabled ? 'On' : 'Off';
  }
  if (deviceState) {
    document.addEventListener('click', function (event) {
      if (root.open && !root.contains(event.target)) root.open = false;
    });
    root.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && root.open) {
        root.open = false;
        root.querySelector('summary').focus();
      }
    });
  }
  function keyBytes(key) {
    var raw = atob(key.replace(/-/g,'+').replace(/_/g,'/'));
    return Uint8Array.from(raw, function (c) { return c.charCodeAt(0); });
  }
  function save() { localStorage.setItem(storageKey,JSON.stringify(device)); }
  function dismissPrompt() {
    device.promptDismissed = true; save(); prompt.close();
  }
  if (later) later.onclick = dismissPrompt;
  if (prompt) prompt.addEventListener('cancel', function (event) { event.preventDefault(); dismissPrompt(); });
  function timedSignal(ms) {
    if (typeof AbortSignal.timeout === 'function') return AbortSignal.timeout(ms);
    var controller = new AbortController(); setTimeout(function () { controller.abort(); },ms); return controller.signal;
  }
  async function api(action,body) {
    var response = await fetch(new URL('api/push/' + action,base), {
      method:'POST', headers:{'Content-Type':'application/json','Authorization':'Bearer '+device.token},
      body:JSON.stringify(body), signal:timedSignal(10000)
    });
    var result = await response.json();
    if (!response.ok) throw Object.assign(new Error(result.error || 'Notification request failed'),{status:response.status});
    return result;
  }
  function busy(value) {
    enable.disabled = value;
    if (test) test.disabled = value || !device?.id;
  }
  function unavailable(text, label) { enable.hidden = true; show(text, label); }
  async function enroll() {
    if (renew && subscription) { await subscription.unsubscribe(); subscription = null; }
    subscription = subscription || await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:keyBytes(config.publicKey)});
    var result = await api('subscribe',{subscription:subscription.toJSON()});
    device.id = result.id; save(); renew = false; controls(true);
    show('On for all boilers. To stop them, use this device’s notification settings.');
    if (prompt) prompt.close();
  }
  enable.onclick = async function () {
    if (!registration || !config) return;
    // Ask directly from the tap, before any network request or subscription renewal.
    try {
      if (Notification.permission === 'denied') throw new Error(blocked);
      busy(true);
      var permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
      if (permission !== 'granted') {
        if (permission === 'denied') unavailable(blocked, 'Blocked');
        else show('Notifications are not on yet.');
        if (prompt) dismissPrompt();
        return;
      }
      await enroll();
    } catch (error) { show(error.message || 'Could not enable notifications.'); }
    finally { busy(false); }
  };
  if (test) test.onclick = async function () {
    busy(true);
    try { await api('test',{id:device.id}); show('Test notification queued. Check this device’s notifications.'); }
    catch (error) { show(error.message); }
    finally { busy(false); }
  };
  (async function () {
    if (!window.isSecureContext || !('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      unavailable('Push is unavailable in this browser. On iPhone or iPad, add Boilers to the Home Screen and open it there.', 'Unavailable');
      return;
    }
    if (Notification.permission === 'denied') {
      unavailable(blocked, 'Blocked');
      return;
    }
    try {
      var response = await fetch(new URL('api/push/config',base),{cache:'no-store',signal:timedSignal(8000)});
      if (!response.ok) throw new Error('Push setup is temporarily unavailable.');
      config = await response.json();
      if (!config.enabled) throw new Error('Push notifications are not available on this server yet.');
      try { device = JSON.parse(localStorage.getItem(storageKey)); } catch {}
      if (!device || !/^[a-f0-9]{64}$/.test(device.token)) {
        device = {token:Array.from(crypto.getRandomValues(new Uint8Array(32)),function (v) { return v.toString(16).padStart(2,'0'); }).join(''),id:null}; save();
      }
      await navigator.serviceWorker.register(new URL('sw.js',base),{scope:base.pathname});
      registration = await navigator.serviceWorker.ready;
      subscription = await registration.pushManager.getSubscription();
      if (subscription && device.id) {
        try {
          var registered = await api('status',{id:device.id});
          controls(true);
          show(registered.lastError ? 'On, but the last delivery failed: '+registered.lastError : 'On for all boilers. To stop them, use this device’s notification settings.');
          busy(false); return;
        } catch (error) { if (error.status !== 403) throw error; renew = true; }
      } else if (subscription) { renew = true; }
      device.id = null; save(); controls(false);
      var failure = '';
      if (Notification.permission === 'granted') {
        // Already allowed: register without asking. A browser that insists on a
        // tap rejects this, and the button below remains.
        busy(true);
        try { await enroll(); busy(false); return; }
        catch (error) { controls(false); failure = error.message || 'Could not enable notifications.'; }
      }
      busy(false);
      show(failure || (prompt ? '' : 'Notifications are not on yet.'));
      if (prompt && !device.promptDismissed) prompt.showModal();
    } catch (error) { unavailable(error.message || 'Push setup failed. Reload to try again.', 'Unavailable'); }
  })();
})();
