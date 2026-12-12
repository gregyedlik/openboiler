import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID, ECDH } from 'node:crypto';
import webpush from 'web-push';
import { describeState, isAlert, hasNewPeltecCode, ALARM_STALE_SECONDS, ALARM_TOPIC } from './alarms.js';

// A flickering controller state (alarm, normal, alarm) must not buzz again until
// that boiler has not reported the same code for this long.
export const PUSH_QUIET_SECONDS = 600;
const BOILERS = { agro:'Agro', sigma:'Sigma', 'duo-uni':'Duo Uni', onyx:'Onyx', peltec:'PelTec' };
// The Onyx's room-thermostat contact: the 3rd digit from the right of 40007, 0 = heat
// demand. An opening that ends within this time is reported; a longer one is the
// thermostat being satisfied, which is normal.
export const SHORT_CONTACT_SECONDS = 300;
const contactOpen = value => /^\d+$/.test(value) ? (value.length >= 3 && value.charAt(value.length-3) === '1') : null;
const STOPPING = new Set(['7','10']);
const hash = value => createHash('sha256').update(value).digest('hex');
const fault = (message, status=400) => Object.assign(new Error(message), {status});

export function validateSubscription(subscription) {
  if (!subscription || typeof subscription.endpoint !== 'string' || subscription.endpoint.length > 2048) throw fault('Invalid push subscription');
  let url;
  try { url = new URL(subscription.endpoint); } catch { throw fault('Invalid push endpoint'); }
  const host = url.hostname;
  // Only browser-vendor push services. Never turn enrollment into an arbitrary
  // server-side HTTP request (loopback, LAN addresses or attacker endpoints).
  const allowed = host === 'fcm.googleapis.com' || host.endsWith('.push.apple.com') || host.endsWith('.push.services.mozilla.com');
  if (!allowed || url.protocol !== 'https:' || url.port || url.username || url.password || url.hash) throw fault('Unsupported push service');
  const { p256dh, auth } = subscription.keys || {};
  const validKey = (s,n) => typeof s === 'string' && /^[A-Za-z0-9_-]+$/.test(s) && Buffer.from(s,'base64url').length === n;
  if (!validKey(p256dh,65) || !validKey(auth,16)) throw fault('Invalid push keys');
  try { ECDH.convertKey(Buffer.from(p256dh,'base64url'),'prime256v1'); } catch { throw fault('Invalid push public key'); }
  return { endpoint:url.href, keys:{p256dh,auth} };
}

export class PushService {
  constructor({ dataDir, basePath='/boilers', subject='https://example.org/boilers/',
    now=()=>Math.floor(Date.now()/1000), send=(...args)=>webpush.sendNotification(...args), autoStart=true, logger=console,
    getWaterTemperature=()=>null, quietSeconds=PUSH_QUIET_SECONDS }) {
    this.now=now; this.send=send; this.basePath=basePath; this.subject=subject; this.logger=logger;
    this.getWaterTemperature=getWaterTemperature;
    this.quietSeconds=quietSeconds;
    this.closed=false; this.lastError=null;
    fs.mkdirSync(dataDir,{recursive:true});
    const keyFile=path.join(dataDir,'push-vapid.json');
    try { fs.writeFileSync(keyFile,JSON.stringify(webpush.generateVAPIDKeys()),{flag:'wx',mode:0o600}); }
    catch (error) { if(error.code!=='EEXIST') throw error; }
    this.keys=JSON.parse(fs.readFileSync(keyFile,'utf8'));
    // Validate persisted keys without sending anything.
    webpush.getVapidHeaders('https://fcm.googleapis.com',subject,this.keys.publicKey,this.keys.privateKey,'aes128gcm');
    const filename=path.join(dataDir,'push.db');
    fs.closeSync(fs.openSync(filename,'a',0o600));
    this.db=new DatabaseSync(filename,{timeout:100});
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS subscriptions (
        id TEXT PRIMARY KEY, subscription TEXT NOT NULL, token_hash TEXT NOT NULL,
        created INTEGER NOT NULL, last_test INTEGER, last_success INTEGER, last_error TEXT);
      CREATE TABLE IF NOT EXISTS push_state (boiler TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS push_alert_seen (boiler TEXT NOT NULL, value TEXT NOT NULL, last_seen INTEGER NOT NULL,
        PRIMARY KEY (boiler,value));
      CREATE TABLE IF NOT EXISTS outbox (id INTEGER PRIMARY KEY, subscription_id TEXT NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
        payload TEXT NOT NULL, expires INTEGER NOT NULL, next_attempt INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS idx_outbox_next ON outbox(next_attempt);
      CREATE TABLE IF NOT EXISTS push_metrics (name TEXT PRIMARY KEY, value INTEGER NOT NULL);
      INSERT OR IGNORE INTO push_metrics VALUES ('dropped',0);`);
    if(autoStart) { this.timer=setInterval(()=>this.process().catch(()=>{this.lastError='Push delivery temporarily unavailable';}),2000); this.timer.unref(); }
  }

  config() { return {enabled:true,publicKey:this.keys.publicKey,policy:'alarms-and-unknown',healthy:!this.lastError,
    dropped:this.db.prepare("SELECT value FROM push_metrics WHERE name='dropped'").get().value}; }

  token(value) {
    if(typeof value!=='string' || !/^[a-f0-9]{64}$/.test(value)) throw fault('Invalid device token',403);
    return hash(value);
  }

  owned(id,token) {
    const tokenHash=this.token(token);
    const row=this.db.prepare('SELECT * FROM subscriptions WHERE id=?').get(String(id));
    if(!row || row.token_hash!==tokenHash) throw fault('This device is not registered',403);
    return row;
  }

  subscribe(subscription,token) {
    const normalized=validateSubscription(subscription), tokenHash=this.token(token), id=hash(normalized.endpoint);
    const existing=this.db.prepare('SELECT * FROM subscriptions WHERE id=?').get(id);
    if(existing && existing.token_hash!==tokenHash) throw fault('Subscription belongs to another device registration',403);
    if(!existing && this.db.prepare('SELECT COUNT(*) n FROM subscriptions').get().n>=100) throw fault('Push subscription limit reached',429);
    this.db.prepare(`INSERT INTO subscriptions (id,subscription,token_hash,created) VALUES (?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET subscription=excluded.subscription`).run(id,JSON.stringify(normalized),tokenHash,this.now());
    return {id,enabled:true};
  }

  deviceStatus(id,token) { const row=this.owned(id,token); return {enabled:true,lastSuccess:row.last_success,lastError:row.last_error}; }
  unsubscribe(id,token) { this.owned(id,token); this.db.prepare('DELETE FROM subscriptions WHERE id=?').run(id); return {enabled:false}; }

  enqueue(ids,payload) {
    if(this.db.prepare('SELECT COUNT(*) n FROM outbox').get().n+ids.length>1000) {
      this.db.prepare("UPDATE push_metrics SET value=value+? WHERE name='dropped'").run(ids.length);
      return false;
    }
    const insert=this.db.prepare('INSERT INTO outbox (subscription_id,payload,expires,next_attempt) VALUES (?,?,?,?)');
    for(const id of ids) insert.run(id,JSON.stringify(payload),this.now()+300,this.now());
    return true;
  }

  test(id,token) {
    const row=this.owned(id,token);
    if(row.last_test!==null && this.now()-row.last_test<60) throw fault('Wait one minute before sending another test',429);
    if(!this.enqueue([id],{title:'Boiler notification test',body:'Push notifications are enabled on this device.',
      tag:'defro-test',url:this.basePath+'/alarms.html',receivedAt:this.now()})) throw fault('Push queue is full',503);
    this.db.prepare('UPDATE subscriptions SET last_test=? WHERE id=?').run(this.now(),id);
    return {queued:true};
  }

  // A short opening of the Onyx thermostat contact: one notification when it closes,
  // saying how long it was open and whether the stove began shutting down meanwhile.
  observeContact(reading,value) {
    const c=this.contact ??= {open:null,since:null,stopped:false,state:null};
    if(reading==='_30001') {
      c.state=value;
      if(c.open && STOPPING.has(value)) c.stopped=true;
      return;
    }
    const open=contactOpen(value);
    if(open===null || open===c.open) return;
    const now=this.now();
    if(open) {
      // Only an opening seen to start can be timed; the first report after a restart is not one.
      c.since=c.open===false ? now : null;
      c.stopped=STOPPING.has(c.state);
    } else if(c.since!==null && now-c.since<=SHORT_CONTACT_SECONDS) {
      const ids=this.db.prepare('SELECT id FROM subscriptions').all().map(r=>r.id);
      const seconds=Math.max(1,now-c.since);
      this.enqueue(ids,{ title:'Onyx · Thermostat contact',
        body:`Opened for ${seconds} s; ${c.stopped?'the stove shut down':c.state==='0'?'the stove was off':'the stove kept running'}`,
        tag:'defro-onyx-contact-'+randomUUID(),url:this.basePath+'/detail.html',receivedAt:now });
    }
    c.open=open;
    if(!open) { c.since=null; c.stopped=false; }
  }

  observe(topic,value) {
    if(topic==='defro/onyx/_40007' || topic==='defro/onyx/_30001') this.observeContact(topic.slice(11),value);
    const [root,boiler,reading,...rest]=topic.split('/');
    if(root!=='defro' || rest.length || !Object.hasOwn(BOILERS,boiler) || ALARM_TOPIC[boiler]!==reading) return;
    const state=describeState(value,boiler);
    if(state.code===null) return;
    const canonical=String(state.code);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const last=this.db.prepare('SELECT value FROM push_state WHERE boiler=?').get(boiler);
      this.db.prepare('INSERT INTO push_state VALUES (?,?) ON CONFLICT(boiler) DO UPDATE SET value=excluded.value').run(boiler,canonical);
      let quiet=false;
      if(isAlert(state)) {
        // Every alarm report restarts the window, including unchanged repeats.
        const now=this.now(), seen=this.db.prepare('SELECT last_seen FROM push_alert_seen WHERE boiler=? AND value=?').get(boiler,canonical);
        quiet=!!seen && now-seen.last_seen<this.quietSeconds;
        this.db.prepare(`INSERT INTO push_alert_seen VALUES (?,?,?)
          ON CONFLICT(boiler,value) DO UPDATE SET last_seen=excluded.last_seen`).run(boiler,canonical,now);
      }
      // Include a boiler's first reported alarm if devices are already opted in.
      // Persisted state prevents restart/cached repeats from notifying again.
      // The PelTec reports all its active codes together: only a code that was not there before is news.
      const changed=boiler==='peltec' ? hasNewPeltecCode(last?.value,canonical) : !last || last.value!==canonical;
      if(changed && isAlert(state) && !quiet) {
        const ids=this.db.prepare('SELECT id FROM subscriptions').all().map(r=>r.id);
        const payload={ title:`${BOILERS[boiler]} · ${state.kind==='unknown'?'Unrecognized controller state':'Alarm'}`,
          body:state.label + (state.kind==='unknown' ? ` (${state.hex || state.codeText})` : ''),
          tag:'defro-'+boiler+'-'+randomUUID(),url:this.basePath+'/alarms.html',receivedAt:this.now() };
        // The compact temperature form belongs to the Defro state word only.
        if(reading==='157c' && (state.code===11 || state.code===24)) {
          const reading=this.getWaterTemperature(boiler);
          const valid=typeof reading?.value==='string' && /^-?\d+(?:\.\d+)?$/.test(reading.value)
            && Number.isFinite(Number(reading.value)) && Number(reading.value)!==-200 && Number.isSafeInteger(reading.ts);
          const recent=valid && reading.ts<=payload.receivedAt && payload.receivedAt-reading.ts<=ALARM_STALE_SECONDS;
          payload.title=BOILERS[boiler];
          payload.body=state.label + (recent ? ` · ${Number(reading.value)}°C` : valid ? ' · temp stale' : ' · temp unavailable');
          // Older installed workers append a timestamp whenever receivedAt is
          // present. Use a separate detail field so they also stay compact.
          payload.reportedAt=payload.receivedAt;
          delete payload.receivedAt;
        }
        this.enqueue(ids,payload);
      }
      this.db.exec('COMMIT'); this.lastError=null;
    } catch(error) { this.db.exec('ROLLBACK'); this.lastError='Push event recording unavailable'; throw error; }
  }

  async process() {
    if(this.closed) return;
    if(this.inflight) return this.inflight;
    this.inflight=this.drain().finally(()=>{this.inflight=null;});
    return this.inflight;
  }

  async drain() {
    this.db.prepare(`UPDATE subscriptions SET last_error='Notification expired before delivery'
      WHERE id IN (SELECT subscription_id FROM outbox WHERE expires<=?)`).run(this.now());
    this.db.prepare('DELETE FROM outbox WHERE expires<=?').run(this.now());
    for(let i=0;i<10 && !this.closed;i++) {
      const row=this.db.prepare(`SELECT o.*,s.subscription FROM outbox o JOIN subscriptions s ON s.id=o.subscription_id
        WHERE o.next_attempt<=? ORDER BY o.id LIMIT 1`).get(this.now());
      if(!row) break;
      try {
        await this.send(JSON.parse(row.subscription),row.payload,{vapidDetails:{subject:this.subject,...this.keys},
          TTL:Math.max(1,row.expires-this.now()),urgency:'high',timeout:8000});
        this.db.prepare('UPDATE subscriptions SET last_success=?,last_error=NULL WHERE id=?').run(this.now(),row.subscription_id);
        this.db.prepare('DELETE FROM outbox WHERE id=?').run(row.id);
      } catch(error) {
        const status=Number(error.statusCode);
        if(status===404 || status===410) { this.db.prepare('DELETE FROM subscriptions WHERE id=?').run(row.subscription_id); continue; }
        this.db.prepare('UPDATE subscriptions SET last_error=? WHERE id=?').run(
          Number.isFinite(status)?`Push service rejected delivery (${status})`:'Push service unavailable',row.subscription_id);
        const retry=!Number.isFinite(status) || status===429 || status>=500;
        if(retry && row.attempts<4) this.db.prepare('UPDATE outbox SET attempts=attempts+1,next_attempt=? WHERE id=?').run(this.now()+Math.min(60,5*2**row.attempts),row.id);
        else this.db.prepare('DELETE FROM outbox WHERE id=?').run(row.id);
      }
    }
  }

  async close() { if(this.closed) return; this.closed=true; clearInterval(this.timer); await this.inflight; this.db.close(); }
}

export function installPushRoutes(app,basePath,getService,jsonMiddleware) {
  app.get(basePath+'/api/push/config',(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    const service=getService(); res.json(service?service.config():{enabled:false});
  });
  // No cookies or shared MQTT password in browsers. Each installation owns its
  // registration via a random device token. Cross-origin writes are rejected.
  const rate=new Map();
  app.use(basePath+'/api/push',(req,res,next)=>{
    if(req.method==='GET') return next();
    let origin;
    try { origin=new URL(req.get('Origin')); } catch { return res.status(403).json({error:'Same-origin request required'}); }
    if(origin.host!==req.get('Host') || !['http:','https:'].includes(origin.protocol)) return res.status(403).json({error:'Same-origin request required'});
    const key=req.socket.remoteAddress, now=Date.now();
    for(const [k,v] of rate) if(now-v.start>60000) rate.delete(k);
    const entry=rate.get(key)||{start:now,count:0};
    if(++entry.count>30 || (!rate.has(key)&&rate.size>=256)) return res.status(429).json({error:'Too many requests; try again shortly'});
    rate.set(key,entry); next();
  },jsonMiddleware);
  for(const action of ['subscribe','unsubscribe','status','test']) app.post(basePath+'/api/push/'+action,(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    const service=getService(); if(!service) return res.status(503).json({error:'Push notifications unavailable'});
    try {
      const token=(req.get('Authorization')||'').replace(/^Bearer /,'');
      const result=action==='subscribe'?service.subscribe(req.body?.subscription,token):
        action==='status'?service.deviceStatus(req.body?.id,token):service[action](req.body?.id,token);
      res.json(result);
    } catch(error) { res.status(error.status||503).json({error:error.status?error.message:'Push notifications temporarily unavailable'}); }
  });
}
