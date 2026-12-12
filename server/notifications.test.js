import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = fs.readFileSync(new URL('./public/notifications.js', import.meta.url), 'utf8');
const storageKey = 'defro-push:/boilers/';
const settle = () => new Promise(resolve => setImmediate(resolve));

async function page({ permission = 'default', stored = new Map(), existing = null,
  supported = true, configured = true, settings = false, failSubscribe = false } = {}) {
  const elements = {};
  for (const id of ['push-controls', 'push-enable', 'push-status', ...(settings ? ['push-test', 'push-device-state'] : ['push-prompt', 'push-later'])]) {
    elements[id] = { hidden: false, disabled: true, textContent: '', open: false,
      showModal() { this.open = true; }, close() { this.open = false; },
      addEventListener(name, fn) { this[name] = fn; } };
  }
  const calls = [], notification = { permission, async requestPermission() {
    calls.push('permission'); this.permission = 'granted'; return this.permission;
  } };
  const subscription = { toJSON: () => ({ endpoint: 'mock' }), async unsubscribe() { calls.push('unsubscribe'); } };
  const registration = { pushManager: {
    async getSubscription() { return existing; },
    async subscribe() { calls.push('browser-subscribe'); return subscription; }
  } };
  runInNewContext(source, {
    document: { getElementById: id => elements[id] || null, addEventListener() {} },
    window: { isSecureContext: supported, PushManager: {}, Notification: notification },
    Notification: notification,
    navigator: { serviceWorker: { register: async () => registration, ready: Promise.resolve(registration) } },
    location: { href: 'https://boilers.example/boilers/' },
    localStorage: { getItem: key => stored.get(key), setItem: (key, value) => stored.set(key, value) },
    crypto: globalThis.crypto, Uint8Array, atob, URL, AbortSignal, AbortController, setTimeout,
    fetch: async (url) => {
      const action = url.pathname.split('/').pop(); calls.push(action);
      if (action === 'subscribe' && failSubscribe) return { ok: false, status: 503, json: async () => ({error:'Try again'}) };
      return { ok: true, json: async () => action === 'config' ? { enabled: configured, publicKey: 'AQID' } : { enabled: true, id: 'device' } };
    }
  });
  await settle();
  return { elements, calls, stored, notification, subscription };
}

test('dashboard asks automatically, but native permission and enrollment wait for an explicit tap', async () => {
  const p = await page();
  assert.equal(p.elements['push-prompt'].open, true);
  assert.deepEqual(p.calls, ['config']);
  const enabling = p.elements['push-enable'].onclick();
  assert.equal(p.calls.at(-1), 'permission'); // synchronous gesture, before asynchronous work
  await enabling;
  assert.deepEqual(p.calls, ['config', 'permission', 'browser-subscribe', 'subscribe']);
  assert.equal(p.elements['push-prompt'].open, false);
  const reload = await page({ permission:'granted', stored:p.stored, existing:p.subscription });
  assert.equal(reload.elements['push-prompt'].open, false);
  assert.deepEqual(reload.calls, ['config', 'status']);
});

test('Not now and Escape are remembered without requesting browser permission', async () => {
  for (const cancel of [false, true]) {
    const p = await page();
    if (cancel) p.elements['push-prompt'].cancel({ preventDefault() {} });
    else p.elements['push-later'].onclick();
    assert.equal(p.elements['push-prompt'].open, false);
    const reload = await page({ stored:p.stored });
    assert.equal(reload.elements['push-prompt'].open, false);
    assert.deepEqual(p.calls, ['config']);
  }
});

test('blocked permission, unsupported browsers and unavailable push never show a dead-end prompt', async () => {
  for (const options of [{permission:'denied'}, {supported:false}, {configured:false}]) {
    const p = await page(options);
    assert.equal(p.elements['push-prompt'].open, false);
    assert.ok(!p.calls.includes('permission'));
  }
});

test('declining the native permission prompt does not subscribe or prompt again on reload', async () => {
  const p = await page();
  p.notification.requestPermission = async () => { p.notification.permission = 'denied'; return 'denied'; };
  await p.elements['push-enable'].onclick();
  assert.equal(p.elements['push-prompt'].open, false);
  assert.deepEqual(p.calls, ['config']);
  assert.equal(JSON.parse(p.stored.get(storageKey)).promptDismissed, true);
});

test('failed enrollment keeps the prompt open and allows a retry', async () => {
  const p = await page({ failSubscribe:true });
  await p.elements['push-enable'].onclick();
  assert.equal(p.elements['push-prompt'].open, true);
  assert.equal(p.elements['push-enable'].disabled, false);
  assert.equal(p.elements['push-status'].textContent, 'Try again');
  assert.equal(JSON.parse(p.stored.get(storageKey)).id, null);
});

test('settings enable and test, and the app offers no way to turn notifications off', async () => {
  const stored = new Map([[storageKey, JSON.stringify({token:'a'.repeat(64),id:null,promptDismissed:true})]]);
  const p = await page({ settings:true, stored });
  assert.equal(p.elements['push-device-state'].textContent, 'Off');
  assert.equal(p.elements['push-test'].hidden, true);
  await p.elements['push-enable'].onclick();
  assert.equal(p.elements['push-device-state'].textContent, 'On');
  assert.equal(p.elements['push-enable'].hidden, true);
  assert.equal(p.elements['push-test'].hidden, false);
  await p.elements['push-test'].onclick();
  assert.deepEqual(p.calls, ['config','permission','browser-subscribe','subscribe','test']);
  assert.doesNotMatch(fs.readFileSync(new URL('./public/alarms.html', import.meta.url), 'utf8'), /push-disable|Turn off/);
});

test('a device that already allows notifications is registered again without a tap or prompt', async () => {
  // Includes devices switched off with the earlier in-app button.
  for (const settings of [false, true]) {
    const stored = new Map([[storageKey, JSON.stringify({token:'a'.repeat(64),id:null,promptDismissed:true})]]);
    const p = await page({ permission:'granted', stored, settings });
    assert.deepEqual(p.calls, ['config','browser-subscribe','subscribe']);
    assert.equal(p.elements['push-enable'].hidden, true);
    assert.equal(JSON.parse(stored.get(storageKey)).id, 'device');
  }
});

test('failed automatic registration leaves a working button', async () => {
  const p = await page({ permission:'granted', settings:true, failSubscribe:true });
  assert.equal(p.elements['push-device-state'].textContent, 'Off');
  assert.equal(p.elements['push-enable'].hidden, false);
  assert.equal(p.elements['push-enable'].disabled, false);
  assert.equal(p.elements['push-status'].textContent, 'Try again');
});

test('blocked and unsupported devices show no unusable button', async () => {
  for (const options of [{permission:'denied'}, {supported:false}, {configured:false}]) {
    const p = await page({ ...options, settings:true });
    assert.equal(p.elements['push-enable'].hidden, true);
  }
});
