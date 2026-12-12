import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { initializeAlarmHistory, reportedState, describeState, isAlert, ALARM_TOPIC } from './alarms.js';

export const BOILER_IDS = ['agro', 'sigma', 'duo-uni', 'onyx', 'peltec'];
const LONG_CMDS = new Set(['157d', '1589', '15ac', '15b7', '1614', '16f8', '16f1']);
const LONG_TOPICS = new Set([
  ...['_buffer_top', '_buffer_mid', '_buffer_bottom'].map(c => `defro/agro-buffer/${c}`),
  // Onyx: state, flue, boiler water, fan speed, output flags (pump) and input flags (thermostat).
  ...['_30001', '_30005', '_30017', '_30025', '_40016', '_40007'].map(c => `defro/onyx/${c}`),
  // PelTec, under the controller's own names: boiler, flue gas, return, fan, pump, stage, pellet level.
  ...['_b_tk1', '_b_tdpl1', '_b_tpov1', '_b_fan', '_b_p1', '_b_state', '_b_razp'].map(c => `defro/peltec/${c}`),
]);
const NO_HISTORY = new Set(['01f6', '0245', '028e', '0298', '0299', '0405', '169e', '169f', '16c3']);
const STATE_CMDS = new Set(['1589', '158b', '1588', '1587', '16b9', '_30084', '_40016', '_40007', '_b_p1']);
// Example hopper capacities in kg per percentage point. Calibrate for your installation.
const KG_PER_PCT = { sigma: 1.25, 'duo-uni': 2, agro: 1.5, peltec: 2.25 };
// The reading that carries a boiler's fuel level in percent, where it is not 16f1.
const FUEL_CMD = { peltec: '_b_razp' };
// A pump or feeder reading keeps every switch in a graph. The Sigma's pump switches about
// 330 times a day, so a week needs some 3,300 points; this allows a thousand switches a day.
const MAX_STATE_POINTS = 8000;
const MAX_PENDING = 1000;
const MAX_TOPICS = 512;

function openDatabase(filename) {
  const db = new DatabaseSync(filename, { timeout: 100 });
  try {
    db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA cache_size=-8192; PRAGMA temp_store=FILE;');
    return db;
  } catch (error) {
    db.close();
    throw error; // Never rename or replace a database on an arbitrary open error.
  }
}

function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try { fn(); db.exec('COMMIT'); }
  catch (error) { db.exec('ROLLBACK'); throw error; }
}

export class Storage {
  constructor({ dataDir, retentionDays = 7, shortHours = 24, replayInterval, logger = console, now = () => Math.floor(Date.now() / 1000) }) {
    this.logger = logger;
    this.now = now;
    this.retentionDays = retentionDays;
    this.shortHours = shortHours;
    this.replayInterval = replayInterval;
    this.alarmDays = replayInterval ? 7 : 90;
    this.pending = [];
    this.alarmPending = [];
    this.alarmDropped = 0;
    this.dirty = new Map();
    this.activityDirty = new Map();
    this.fuelPending = new Map();
    this.closed = false;
    this.purging = false;
    this.dropped = 0;
    this.lastFlushAt = null;
    this.lastError = null;
    fs.mkdirSync(dataDir, { recursive: true });
    try {
      this.db = openDatabase(path.join(dataDir, 'readings.db'));
      this.fuelDb = openDatabase(path.join(dataDir, 'fuel.db'));
      this.initialize();
    } catch (error) {
      this.db?.close(); this.fuelDb?.close();
      throw error;
    }
    this.timer = setInterval(() => this.flush(), 5000);
    this.timer.unref();
  }

  initialize() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS readings (id INTEGER PRIMARY KEY AUTOINCREMENT, topic TEXT NOT NULL, value TEXT NOT NULL, ts INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS idx_readings_ts ON readings(ts);
      CREATE INDEX IF NOT EXISTS idx_readings_topic_ts ON readings(topic, ts);
      CREATE TABLE IF NOT EXISTS boiler_activity (boiler TEXT PRIMARY KEY, last_seen INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS latest_readings (topic TEXT PRIMARY KEY, value TEXT NOT NULL, ts INTEGER NOT NULL);
    `);
    // One migration, not a history scan at every restart. Ties use the last insert.
    if (this.db.prepare('PRAGMA user_version').get().user_version < 1) {
      transaction(this.db, () => {
        this.db.exec(`DELETE FROM latest_readings;
          INSERT OR REPLACE INTO latest_readings (topic,value,ts)
          SELECT r.topic,r.value,r.ts FROM (SELECT DISTINCT topic FROM readings) t
          JOIN readings r ON r.id = (SELECT id FROM readings WHERE topic=t.topic ORDER BY ts DESC,id DESC LIMIT 1)`);
        const seed = this.db.prepare(`INSERT INTO boiler_activity VALUES (?,?)
          ON CONFLICT(boiler) DO UPDATE SET last_seen=MAX(last_seen,excluded.last_seen)`);
        for (const row of this.db.prepare('SELECT topic,ts FROM latest_readings').iterate()) {
          const boiler = row.topic.split('/')[1];
          if (BOILER_IDS.includes(boiler)) seed.run(boiler, row.ts);
        }
        this.db.exec('PRAGMA user_version=1');
      });
    }
    this.latest = new Map(this.db.prepare('SELECT * FROM latest_readings LIMIT ?').all(MAX_TOPICS).map(r => [r.topic, { value:r.value, ts:r.ts }]));
    this.activity = Object.fromEntries(BOILER_IDS.map(id => [id,0]));
    for (const row of this.db.prepare('SELECT * FROM boiler_activity').iterate()) {
      if (BOILER_IDS.includes(row.boiler)) this.activity[row.boiler] = row.last_seen;
    }
    this.insert = this.db.prepare('INSERT INTO readings (topic,value,ts) VALUES (?,?,?)');
    this.writeAlarmReport = initializeAlarmHistory(this.db, this.replayInterval);
    this.db.function('is_controller_alert', { deterministic: true }, (value, boiler) => Number(isAlert(describeState(value, boiler))));
    this.upsert = this.db.prepare('INSERT INTO latest_readings VALUES (?,?,?) ON CONFLICT(topic) DO UPDATE SET value=excluded.value,ts=excluded.ts');
    this.remove = this.db.prepare('DELETE FROM latest_readings WHERE topic=?');
    this.upsertActivity = this.db.prepare('INSERT INTO boiler_activity VALUES (?,?) ON CONFLICT(boiler) DO UPDATE SET last_seen=excluded.last_seen');
    this.fuelDb.exec(`
      CREATE TABLE IF NOT EXISTS fuel_readings (id INTEGER PRIMARY KEY AUTOINCREMENT, boiler TEXT NOT NULL, value REAL NOT NULL, ts INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS idx_fuel_boiler_ts ON fuel_readings(boiler,ts);
    `);
    this.insertFuel = this.fuelDb.prepare('INSERT INTO fuel_readings (boiler,value,ts) VALUES (?,?,?)');
    this.fuelLast = new Map();
    this.fuelUsed = new Map();
    for (const row of this.fuelDb.prepare('SELECT boiler,value,ts FROM fuel_readings ORDER BY boiler,ts,id').iterate()) this.accountFuel(row);
  }

  accountFuel(row) {
    const previous = this.fuelLast.get(row.boiler);
    this.fuelUsed.set(row.boiler, (this.fuelUsed.get(row.boiler) || 0) + (previous && row.value < previous.value ? previous.value - row.value : 0));
    this.fuelLast.set(row.boiler, row);
  }

  record(topic, value, ts = this.now()) {
    if (this.closed) return;
    // Bound the in-memory batch and current-state inventory even on bad input.
    if (typeof topic !== 'string' || !/^defro\/[a-z0-9-]{1,32}\/(?:[0-9a-f]{4}|_[a-z0-9_]{1,48})$/.test(topic)
      || typeof value !== 'string' || Buffer.byteLength(value) > 1024 || !Number.isSafeInteger(ts)) { this.dropped++; return; }
    if (!this.latest.has(topic) && this.latest.size + this.dirty.size >= MAX_TOPICS) { this.dropped++; return; }
    const [,boiler,cmd] = topic.split('/');
    // An empty replay slot clears the previous sample without reporting a controller event.
    if (ALARM_TOPIC[boiler] === cmd && !(this.replayInterval && value === '')) {
      if (this.alarmPending.length === MAX_PENDING) { this.alarmPending.shift(); this.alarmDropped++; }
      this.alarmPending.push({ topic, value, ts });
    }
    if (value === '') {
      this.latest.delete(topic);
      this.dirty.set(topic, null);
      return;
    }
    const entry = {value,ts};
    this.latest.set(topic, entry);
    this.dirty.set(topic, entry);
    if (BOILER_IDS.includes(boiler)) {
      this.activity[boiler] = ts;
      this.activityDirty.set(boiler,ts);
    }
    if (!NO_HISTORY.has(cmd)) {
      if (this.pending.length === MAX_PENDING) { this.pending.shift(); this.dropped++; }
      this.pending.push({topic,value,ts});
    }
    if (cmd === (FUEL_CMD[boiler] || '16f1') && BOILER_IDS.includes(boiler)) {
      const last = this.fuelPending.get(boiler) || this.fuelLast.get(boiler);
      const numeric = Number(value);
      if ((!last || ts-last.ts >= 3600) && Number.isFinite(numeric)) this.fuelPending.set(boiler,{boiler,value:numeric,ts});
    }
  }

  flush() {
    if (this.closed) return false;
    try {
      if (this.pending.length || this.dirty.size || this.activityDirty.size || this.alarmPending.length) {
        transaction(this.db, () => {
          for (const r of this.alarmPending) this.writeAlarmReport(r);
          for (const r of this.pending) this.insert.run(r.topic,r.value,r.ts);
          for (const [topic,r] of this.dirty) {
            if (r) this.upsert.run(topic,r.value,r.ts); else this.remove.run(topic);
          }
          for (const [boiler,ts] of this.activityDirty) this.upsertActivity.run(boiler,ts);
        });
        this.pending = []; this.alarmPending = []; this.dirty.clear(); this.activityDirty.clear();
        this.lastFlushAt = this.now();
      }
      if (this.fuelPending.size) {
        transaction(this.fuelDb, () => {
          for (const r of this.fuelPending.values()) this.insertFuel.run(r.boiler,r.value,r.ts);
        });
        for (const r of this.fuelPending.values()) this.accountFuel(r);
        this.fuelPending.clear();
      }
      this.lastError = null;
      return true;
    } catch (error) {
      // Keep a bounded batch for the next tick; live MQTT/current values continue.
      if (this.lastError !== error.message) this.logger.error('[db] batch write failed:',error.message);
      this.lastError = error.message;
      return false;
    }
  }

  status() {
    return { ok: !this.lastError, pending: this.pending.length, dropped: this.dropped, alarmDropped: this.alarmDropped, lastFlushAt: this.lastFlushAt };
  }

  snapshot() { return { topics:Object.fromEntries(this.latest), boilerActivity:{...this.activity} }; }

  alarms({ boiler, before, limit = 100, filter } = {}) {
    if (boiler !== undefined && !BOILER_IDS.includes(boiler)) throw new RangeError('Invalid boiler');
    if (filter !== undefined && filter !== 'alerts') throw new RangeError('Invalid alarm history filter');
    limit = Number(limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new RangeError('limit must be between 1 and 500');
    const cursor = before === undefined ? Number.MAX_SAFE_INTEGER : Number(before);
    if (!Number.isSafeInteger(cursor) || cursor < 1) throw new RangeError('Invalid before cursor');
    const rows = this.db.prepare(`SELECT * FROM controller_state_reports WHERE id<?
      ${boiler ? 'AND boiler=?' : ''}
      ${filter === 'alerts' ? 'AND is_controller_alert(value, boiler)' : ''}
      ORDER BY id DESC LIMIT ?`).all(...(boiler ? [cursor,boiler,limit+1] : [cursor,limit+1]));
    const more = rows.length > limit;
    if (more) rows.pop();
    const now = this.now();
    return { generatedAt: now, retentionDays: this.alarmDays, pending: this.alarmPending.length,
      storageOk: !this.lastError, droppedSinceRestart: this.alarmDropped,
      current: Object.fromEntries((boiler ? [boiler] : BOILER_IDS).filter(id => ALARM_TOPIC[id]).map(id => [id,reportedState(this.latest.get(`defro/${id}/${ALARM_TOPIC[id]}`), now, id, this.replayInterval)])),
      history: rows.map(r => ({ id:r.id, boiler:r.boiler, rawValue:r.value,
        firstReceived:r.first_received, lastReceived:r.last_received, ...describeState(r.value, r.boiler) })),
      nextCursor: more ? rows.at(-1).id : null };
  }

  readings({ hours = 24, boiler, topic, topics } = {}, historyTopics = []) {
    hours = Number(hours);
    if (!Number.isInteger(hours) || hours < 1 || hours > 168) throw new RangeError('hours must be between 1 and 168');
    if (boiler && !/^[a-z0-9-]{1,32}$/.test(boiler)) throw new RangeError('Invalid boiler');
    const commands = topics ? String(topics).split(',') : topic ? [String(topic)] : null;
    if (commands && (commands.length > 16 || commands.some(c => !/^(?:[0-9a-f]{4}|_[a-z0-9_]{1,48})$/.test(c)))) throw new RangeError('Invalid topics (maximum 16)');
    // Include demo channels with historical readings during a gap in the replay.
    const selected = [...new Set([...this.latest.keys(), ...historyTopics])].filter(t => {
      const [,b,c] = t.split('/');
      return (!boiler || b === boiler) && (!commands || commands.includes(c));
    });
    const now = this.now(), since = now - hours*3600;
    const maxPoints = Math.min(2000, Math.max(20, Math.floor(12000 / Math.max(1,selected.length))));
    const bucketSec = Math.max(1,Math.ceil((hours*3600+1)/Math.floor(maxPoints/2)));
    const series = {};
    for (const t of selected) {
      let rows;
      if (STATE_CMDS.has(t.split('/')[2])) {
        // Preserve actual ON/OFF transitions. Refuse an over-dense state graph
        // rather than silently discarding short pump/feeder cycles.
        const stateMax = Math.max(maxPoints, MAX_STATE_POINTS);
        rows = this.db.prepare(`WITH ordered AS (
          SELECT value,ts,LAG(value) OVER (ORDER BY ts) AS prev FROM (
            SELECT value,ts,MAX(id) AS id FROM readings WHERE topic=? AND ts>=? AND ts<=? GROUP BY ts
          )
        ) SELECT value,ts FROM ordered WHERE prev IS NULL OR value<>prev
          UNION SELECT value,MAX(ts) AS ts FROM ordered GROUP BY CAST((ts-?)/? AS INTEGER)
          ORDER BY ts LIMIT ?`).all(t,since,now,since,bucketSec,stateMax+1);
        if (rows.length > stateMax) throw new RangeError('Too many state changes; select fewer topics or a shorter time range');

      } else {
        rows = this.db.prepare(`SELECT value,MAX(ts) AS ts FROM readings
          WHERE topic=? AND ts>=? AND ts<=? GROUP BY CAST((ts-?)/? AS INTEGER) ORDER BY ts LIMIT ?`).all(t,since,now,since,bucketSec,maxPoints);
      }
      if (rows.length) series[t] = rows.map(r => ({time:r.ts,value:r.value}));
    }
    return {hours,bucketSec,series};
  }

  uptime(days = 7) {
    days = Number(days);
    if (!Number.isInteger(days) || days < 1 || days > 7) throw new RangeError('days must be between 1 and 7 (retained history)');
    const now = this.now();
    if (this.uptimeCache?.days === days && now-this.uptimeCache.ts < 60) return this.uptimeCache.data;
    const startHour = Math.floor(now/3600)-days*24, endHour = Math.floor(now/3600);
    const hours = Array.from({length:endHour-startHour+1},(_,i)=>(startHour+i)*3600);
    const boilers = {};
    for (const row of this.db.prepare(`SELECT substr(topic,7,instr(substr(topic,7),'/')-1) AS boiler,
      ts/3600 AS hour FROM readings WHERE ts>=? GROUP BY boiler,hour`).iterate(startHour*3600)) {
      if (!boilers[row.boiler]) boilers[row.boiler] = hours.map(()=>false);
      const index = row.hour-startHour;
      if (index >= 0 && index < hours.length) boilers[row.boiler][index] = true;
    }
    const data = {days,hours,boilers};
    this.uptimeCache = {days,ts:now,data};
    return data;
  }

  fuelHistory() {
    const series = {};
    for (const row of this.fuelDb.prepare('SELECT boiler,MIN(ts) AS first,MAX(ts) AS last FROM fuel_readings GROUP BY boiler').iterate()) {
      const bucket = Math.max(1,Math.ceil((row.last-row.first+1)/2000));
      series[row.boiler] = this.fuelDb.prepare(`SELECT value,MAX(ts) AS time FROM fuel_readings
        WHERE boiler=? GROUP BY CAST((ts-?)/? AS INTEGER) ORDER BY time LIMIT 2000`).all(row.boiler,row.first,bucket);
    }
    return {series};
  }

  fuelStats() {
    return {stats:Object.fromEntries(Object.entries(KG_PER_PCT).map(([boiler,kgPerPct]) => {
      const used = this.fuelUsed.get(boiler) || 0;
      return [boiler,{totalPctUsed:Math.round(used*10)/10,totalKgUsed:Math.round(used*kgPerPct*10)/10,kgPerPct}];
    }))};
  }

  async purge() {
    if (this.purging || this.closed) return;
    this.purging = true;
    try {
      // Retain the latest run for each boiler even if the device has gone quiet.
      this.db.prepare(`DELETE FROM controller_state_reports WHERE id IN (
        SELECT id FROM controller_state_reports WHERE last_received<? AND id NOT IN
        (SELECT MAX(id) FROM controller_state_reports GROUP BY boiler) LIMIT 5000)`).run(this.now()-this.alarmDays*86400);
      const topics = this.db.prepare('SELECT DISTINCT topic FROM readings').all();
      const remove = this.db.prepare('DELETE FROM readings WHERE id IN (SELECT id FROM readings WHERE topic=? AND ts<? LIMIT 5000)');
      for (const {topic} of topics) {
        const cutoff = this.now() - (LONG_CMDS.has(topic.split('/')[2]) || LONG_TOPICS.has(topic) ? this.retentionDays*86400 : this.shortHours*3600);
        while (!this.closed) {
          const {changes} = remove.run(topic,cutoff);
          await new Promise(resolve => setTimeout(resolve,10));
          if (changes < 5000) break;
        }
        if (this.closed) break;
      }
    } catch (error) { this.logger.error('[db] retention failed:',error.message); }
    finally { this.purging = false; }
  }

  close() {
    if (this.closed) return true;
    clearInterval(this.timer);
    const ok = this.flush();
    this.closed = true;
    this.db.close(); this.fuelDb.close();
    return ok;
  }
}
