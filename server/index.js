#!/usr/bin/env node

import "dotenv/config";
import net from "node:net";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { Aedes } from "aedes";
import { WebSocketServer, createWebSocketStream } from "ws";
import { Storage, BOILER_IDS } from "./storage.js";
import { createThermostatCache } from "./thermostats.js";
import { PushService, installPushRoutes } from './push.js';
import { PeltecAlarms, PELTEC_ALARM_TOPIC } from './alarms.js';
import { cycleSeconds, phaseSeconds, bucketSeconds } from './landing/recording.js';
import { startDemo, channels, recordedFuel } from './demo.js';
import os from 'node:os';

// ---------------------------------------------------------------------------
// Prefix every console.log / console.error with a timestamp
// ---------------------------------------------------------------------------

const _origLog = console.log;
const _origErr = console.error;
const _ts = () => new Date().toLocaleTimeString("en-GB", { hour12: false, timeZone: "Europe/Budapest" });
console.log = (...args) => _origLog(_ts(), ...args);
console.error = (...args) => _origErr(_ts(), ...args);

// ---------------------------------------------------------------------------
// Tech RS protocol — value decoder
//
// The Pico publishes every command as a raw 16-bit integer on a topic like:
//   defro/agro/157d  ->  "623"
//
// This table maps hex command codes to decoding metadata so the server can
// turn raw integers into human-readable values before storing them.
// ---------------------------------------------------------------------------

const COMMAND_INFO = {
  // System
  0x15A7: { name: "Device Type",     unit: "",    type: "int"  },
  0x1620: { name: "Device Time",     unit: "",    type: "time" },
  0x1621: { name: "Device Day",      unit: "",    type: "int"  },
  0x16FF: { name: "Device Model",    unit: "",    type: "int"  },
  0x157C: { name: "Device State",    unit: "",    type: "int"  },
  // Temperatures
  0x15B7: { name: "Fumes Temp",                  unit: "°C", type: "temp" },
  0x1681: { name: "External Temp",               unit: "°C", type: "temp" },
  0x157D: { name: "Central Heating Temp",         unit: "°C", type: "temp" },
  0x16C1: { name: "Central Heating Return Temp",  unit: "°C", type: "temp" },
  0x157E: { name: "Central Heating Temp Setpoint",unit: "°C", type: "int"  },
  0x1684: { name: "CO Temp Adjustment",           unit: "",   type: "int"  },
  0x169E: { name: "Central Heating Min/Max",      unit: "°C", type: "minmax" },
  0x166E: { name: "Domestic Hot Water Temp",      unit: "°C", type: "temp" },
  0x1616: { name: "DHW Temp Setpoint",            unit: "°C", type: "int"  },
  0x169F: { name: "DHW Min/Max",                  unit: "°C", type: "minmax" },
  // Pump / Fan
  0x15CD: { name: "Pump Mode",        unit: "",  type: "int"  },
  0x1589: { name: "CO Pump",          unit: "",  type: "bool" },
  0x158B: { name: "DHW Pump",         unit: "",  type: "bool" },
  0x1588: { name: "Fan State",        unit: "",  type: "bool" },
  0x159B: { name: "Fan Speed",        unit: "%", type: "int"  },
  // Feeder
  0x1587: { name: "Feeder State",     unit: "",   type: "bool" },
  0x16F8: { name: "Feeder Temp",      unit: "°C", type: "temp" },
  // Fuel
  0x16F1: { name: "Fuel Level",       unit: "%", type: "fuel" },
  0x16F2: { name: "Time Until Empty", unit: "h", type: "int" },
  // Valve
  0x16EF: { name: "Valve Data Set",       unit: "",   type: "int"    },
  0x16C2: { name: "Valve Address",        unit: "",   type: "int"    },
  0x167F: { name: "Valve Temp Setpoint",  unit: "°C", type: "int"    },
  0x1680: { name: "Valve State",          unit: "",   type: "int"    },
  0x15AC: { name: "Valve Open Level",     unit: "%",  type: "int"    },
  0x1624: { name: "Valve Type",           unit: "",   type: "int"    },
  0x1614: { name: "Valve Temp",           unit: "°C", type: "temp"   },
  0x16C3: { name: "Valve Min/Max",        unit: "°C", type: "minmax" },
  0x16B9: { name: "Valve Pump State",     unit: "",   type: "bool"   },
  0x170A: { name: "CO Valve Adjustment",  unit: "",   type: "int"    },
  // Writable registers
  0x0405: { name: "Set Room Temp",   unit: "°C", type: "int" },
  0x01F6: { name: "Set CO Temp",     unit: "°C", type: "int" },
  0x028E: { name: "Set DHW Temp",    unit: "°C", type: "int" },
  0x0298: { name: "Set Time",        unit: "",   type: "time" },
  0x0299: { name: "Set Day",         unit: "",   type: "int" },
  0x0245: { name: "Set Pump Mode",   unit: "",   type: "int" },
};

/**
 * Decode a raw 16-bit integer value according to the command type.
 * Returns a human-readable string (same format the old Pico code produced).
 *
 * @param {number} cmd  - Command code (integer)
 * @param {number} raw  - Raw 16-bit unsigned integer from MQTT payload
 * @returns {string}
 */
function decodeRawValue(cmd, raw) {
  const info = COMMAND_INFO[cmd];
  if (!info) return String(raw);

  switch (info.type) {
    case "temp": {
      // Signed 16-bit / 10, one decimal place.
      const signed = raw >= 0x8000 ? raw - 0x10000 : raw;
      return (signed / 10).toFixed(1);
    }
    case "bool":
      return raw ? "ON" : "OFF";
    case "time": {
      const hh = String((raw >> 8) & 0xFF).padStart(2, "0");
      const mm = String(raw & 0xFF).padStart(2, "0");
      return `${hh}:${mm}`;
    }
    case "minmax": {
      const max = (raw >> 8) & 0xFF;
      const min = raw & 0xFF;
      return `${min}–${max}`;
    }
    case "fuel":
      return (raw / 512).toFixed(0);
    default:
      return String(raw);
  }
}

/**
 * Given a defro MQTT topic like "defro/agro/157d", extract the command code
 * integer from the hex suffix, then return the decoded value string.
 * Returns null if the topic format is unrecognised.
 *
 * @param {string} topic
 * @param {string} rawPayload  - The raw string payload from MQTT (a decimal integer)
 * @returns {string|null}
 */
function decodeTopicPayload(topic, rawPayload) {
  // Topic must be exactly three segments: defro / <boiler> / <hex_cmd>
  const parts = topic.split("/");
  if (parts.length !== 3 || parts[0] !== "defro") return null;

  const cmd = parseInt(parts[2], 16);
  if (isNaN(cmd)) return null;

  // Preserve malformed state reports as unavailable; parseInt('0junk') must not
  // manufacture a normal-looking state for the alarm view.
  if (parts[2] === '157c') return rawPayload;

  const raw = parseInt(rawPayload, 10);
  if (isNaN(raw)) return null;

  return decodeRawValue(cmd, raw);
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const MQTT_PORT = parseInt(process.env.MQTT_PORT || "1883", 10);
const demo = process.argv.includes('--demo');
const MQTT_USER = process.env.MQTT_USER || "openboiler";
const MQTT_PASS = process.env.MQTT_PASS;
if (!demo && (!MQTT_PASS || MQTT_PASS === 'changeme')) {
  throw new Error("Set MQTT_PASS in server/.env for hardware or run npm run demo");
}
const HTTP_HOST = process.env.HTTP_HOST || '127.0.0.1';
const MQTT_HOST = process.env.MQTT_HOST || '127.0.0.1';
const profiles = !demo && process.env.BOILERS
  ? [...new Set(process.env.BOILERS.split(',').map(id => id.trim()))] : BOILER_IDS;
if (!profiles.every(id => BOILER_IDS.includes(id))) throw new Error('Unknown boiler profile in BOILERS');
const HTTP_PORT = parseInt(process.env.HTTP_PORT || "3000", 10);
const BASE_PATH = process.env.BASE_PATH || "/boilers";
const RETENTION_DAYS = parseInt(process.env.RETENTION_DAYS || "7", 10);
const RETENTION_SHORT_HOURS = parseInt(process.env.RETENTION_SHORT_HOURS || "24", 10);
// Only display labels and aliases go to browsers. Never send the source URL.
const rooms = demo ? [] : JSON.parse(process.env.ROOMS || '[]');
if (!Array.isArray(rooms) || !rooms.every(r => r && BOILER_IDS.includes(r.boiler)
    && typeof r.deviceId === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(r.deviceId)
    && typeof r.label === 'string' && /^[^<>&"']{1,40}$/.test(r.label))) throw new Error('Invalid ROOMS');
const publicRooms = rooms.map(({boiler,deviceId,label}) => ({boiler,deviceId,label,icon:'🌡️'}));
const DATA_DIR = demo ? fs.mkdtempSync(path.join(os.tmpdir(), 'openboiler-demo-'))
  : path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));

async function main() {
  console.log("[server] starting up…");

  const storage = new Storage({ dataDir: DATA_DIR, retentionDays: RETENTION_DAYS, shortHours: demo ? 168 : RETENTION_SHORT_HOURS, replayInterval: demo ? bucketSeconds : undefined });
  // Starts from the last alarm reading, so a restart of this server forgets no active code.
  const peltecAlarms = new PeltecAlarms(storage.snapshot().topics[PELTEC_ALARM_TOPIC]?.value);
  let push;
  if (!demo && process.env.PUSH_SUBJECT) try { push = new PushService({ dataDir: DATA_DIR, basePath: BASE_PATH, subject: process.env.PUSH_SUBJECT,
    getWaterTemperature: boiler => storage.latest.get(`defro/${boiler}/157d`) }); }
  catch { console.error('[push] unavailable; telemetry remains enabled'); }
  let stopping = false;
  storage.purge();
  const retentionTimer = setInterval(() => storage.purge(), 3600_000);
  retentionTimer.unref();

  // -----------------------------------------------------------------------
  // Aedes MQTT broker (v1.0.0 API)
  // -----------------------------------------------------------------------

  // Auth and authorize are passed as constructor options in v1.0.0.
  const aedes = new Aedes({
    authenticate(client, username, password, callback) {
      // Allow anonymous connections (web dashboard subscribers).
      if (!username || username === "") {
        callback(null, true);
        return;
      }
      const passStr = password ? password.toString() : "";
      if (!demo && username === MQTT_USER && passStr === MQTT_PASS) {
        client.defroAuthenticatedPublisher = true;
        callback(null, true);
      } else {
        console.log(`[mqtt] auth failed for user="${username}" client=${client.id}`);
        const err = new Error("Bad credentials");
        err.returnCode = 4;
        callback(err, false);
      }
    },
    authorizePublish(client, packet, callback) {
      // Dashboard clients may subscribe anonymously, but only field devices
      // with the publisher password may change retained or stored readings.
      if (client && !client.defroAuthenticatedPublisher) {
        callback(new Error("Publishing requires authentication"));
        return;
      }
      // Decode raw values in-flight so all subscribers (dashboard, logger)
      // receive human-readable values instead of raw 16-bit integers.
      if (packet.topic.startsWith("defro/")) {
        const decoded = decodeTopicPayload(packet.topic, packet.payload.toString());
        if (decoded !== null) {
          packet.payload = Buffer.from(decoded);
        }
      }
      callback(null);
    },
  });

  // Required in v1.0.0 — initializes internal state.
  await aedes.listen();

  // Log every publish on defro/# to SQLite (all boilers).
  // Values are already decoded by authorizePublish before reaching here.
  aedes.on("publish", function (packet, client) {
    if (!stopping && packet.topic.startsWith("defro/")) {
      const value = packet.payload.toString();
      // The replay records once per source bucket, independently of MQTT delivery.
      if (!demo) storage.record(packet.topic, value);
      // This server's own PelTec alarm reading counts as a field report too.
      const ownAlarm = !client && packet.topic === PELTEC_ALARM_TOPIC;
      if ((client?.defroAuthenticatedPublisher || ownAlarm) && push) {
        try { push.observe(packet.topic, value); }
        catch { console.error('[push] could not record notification event'); }
      }
      if (client?.defroAuthenticatedPublisher) {
        const alarm = peltecAlarms.observe(packet.topic, value);
        if (alarm !== null) {
          aedes.publish({ cmd: 'publish', topic: PELTEC_ALARM_TOPIC, payload: Buffer.from(alarm), qos: 0, retain: true, dup: false },
            error => { if (error) console.error('[mqtt] could not publish the PelTec alarm reading'); });
        }
      }
    }
  });

  aedes.on("client", function (client) {
    console.log(`[mqtt] client connected: ${client.id}`);
  });

  aedes.on("clientDisconnect", function (client) {
    console.log(`[mqtt] client disconnected: ${client.id}`);
  });

  // TCP server for the Pico publisher.
  const mqttServer = net.createServer(aedes.handle);
  if (!demo) mqttServer.listen(MQTT_PORT, MQTT_HOST, function () {
    console.log(`[mqtt] Aedes broker listening on tcp://${MQTT_HOST}:${MQTT_PORT}`);
  });

  // -----------------------------------------------------------------------
  // Express + WebSocket
  // -----------------------------------------------------------------------

  const app = express();
  if (demo) {
    app.disable('x-powered-by');
    app.use((req, res, next) => {
      res.set('X-Content-Type-Options', 'nosniff');
      res.set('Referrer-Policy', 'no-referrer');
      res.set('Content-Security-Policy', "frame-ancestors 'self'");
      next();
    });
  }
  const stopDemo = demo ? startDemo(storage, aedes) : null;
  app.get(BASE_PATH + '/site.js', (req, res) => {
    res.set('Cache-Control', 'no-store').type('js').send('window.OpenBoiler = ' +
      JSON.stringify({demo, profiles, rooms:publicRooms, push: Boolean(push),
        ...(demo ? {replaySeconds:cycleSeconds, replayPhase:phaseSeconds, bucketSeconds, channels:Object.keys(channels)} : {})}) + ';');
  });
  for (const [file, bundle] of Object.entries({
    'three.module.min.js': 'three/build/three.module.min.js',
    'three.core.min.js': 'three/build/three.core.min.js',
    'OrbitControls.js': 'three/examples/jsm/controls/OrbitControls.js',
    'STLLoader.js': 'three/examples/jsm/loaders/STLLoader.js',
    'mqtt.js': 'mqtt/dist/mqtt.min.js',
    'charts.js': 'lightweight-charts/dist/lightweight-charts.standalone.production.js',
  })) app.get(BASE_PATH + '/vendor/' + file, (req, res) =>
    res.sendFile(path.join(__dirname, 'node_modules', bundle)));
  installPushRoutes(app, BASE_PATH, () => push, express.json({ limit:'8kb' }));

  // Each history query and write batch is bounded; latest values are in memory.
  function query(handler) {
    return (req, res) => {
      try { res.json(handler(req)); }
      catch (error) {
        if (error instanceof RangeError) return res.status(400).json({ error: error.message });
        console.error('[db] query failed:', error.message);
        res.status(503).json({ error: 'History temporarily unavailable' });
      }
    };
  }
  const historyTopics = demo ? Object.keys(channels).map(key => 'defro/' + key) : [];
  app.get(BASE_PATH + '/api/readings', query(req => storage.readings(req.query, historyTopics)));
  app.get(BASE_PATH + '/api/latest', query(() => storage.snapshot()));
  app.get(BASE_PATH + '/api/alarms', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store'); next();
  }, query(req => storage.alarms(req.query)));
  app.get(BASE_PATH + '/api/uptime', query(req => storage.uptime(req.query.days)));
  const archive = demo ? recordedFuel() : null;
  app.get(BASE_PATH + '/api/fuel', query(() => demo ? archive : storage.fuelHistory()));
  app.get(BASE_PATH + '/api/fuel/stats', query(() => demo ? {stats:{}} : storage.fuelStats()));
  app.get(BASE_PATH + '/api/health', (req, res) => {
    const status = storage.status();
    res.status(status.ok ? 200 : 503).json({ storage: status });
  });

  // -----------------------------------------------------------------------
  // Optional read-only room data
  const getThermostats = !demo && rooms.length && process.env.BOILER_THERMOSTAT_URL
    ? createThermostatCache({url: process.env.BOILER_THERMOSTAT_URL}) : async () => [];
  app.get(BASE_PATH + '/api/thermostats', async (req, res) => {
    try {
      const readings = await getThermostats();
      res.set('Cache-Control', 'no-store').json(readings
        .filter(item => rooms.some(r => r.deviceId === item.id && profiles.includes(r.boiler)))
        .map(({id,hasThermostat,temperature,target_temp,relay_on,observedAt,targetObservedAt,
          relayObservedAt,freshness,targetFreshness,relayFreshness,sourceUnavailable}) =>
          ({id,hasThermostat,temperature,target_temp,relay_on,observedAt,targetObservedAt,
            relayObservedAt,freshness,targetFreshness,relayFreshness,sourceUnavailable})));
    }
    catch { res.status(502).json({error: 'Room readings unavailable'}); }
  });

  // Static files & routes
  // -----------------------------------------------------------------------

  if (demo) {
    const dir = path.join(__dirname, 'landing');
    // The hosted portrait is optional so a source checkout works offline.
    const portrait = 'greg-engineering.webp';
    const hasPortrait = fs.existsSync(path.join(dir, portrait));
    const page = fs.readFileSync(path.join(dir, 'index.html'), 'utf8')
      .replace('{{portrait}}', hasPortrait
        ? `<img class="portrait" src="/welcome/${portrait}" width="1254" height="1254" alt="Greg Marton" loading="lazy">`
        : '')
      .replaceAll('{{base}}', BASE_PATH);
    app.get('/', (req, res) => res.type('html').send(page));
    const notices = ['mqtt', 'lightweight-charts', 'three'].map(project =>
      project + '\n' + fs.readFileSync(path.join(__dirname, 'node_modules', project, project==='mqtt'?'LICENSE.md':'LICENSE'), 'utf8'));
    app.get('/welcome/notices.txt', (req, res) => res.type('text').send(notices.join('\n\n')));
    for (const file of ['styles.css', 'home.js', 'recording.js', 'buffer-screen.js', 'phone.svg', ...(hasPortrait ? [portrait] : [])]) {
      app.get('/welcome/' + file, (req, res) => res.sendFile(path.join(dir, file)));
    }
  }
  // Old bookmarks should open the viewer. Keep image embeds and file downloads separate.
  for (const board of ['onyx','defro','peltec','buffer']) {
    for (const suffix of board==='buffer' ? [''] : ['', '-mobile']) {
      const file = board + suffix + '.svg';
      app.get(BASE_PATH + '/hardware/' + file, (req, res, next) => {
        if (req.query.download === '1') return res.download(path.join(__dirname, 'public', 'hardware', file));
        res.vary('Sec-Fetch-Dest').vary('Accept');
        const dest = req.get('Sec-Fetch-Dest');
        if (dest === 'document' || (!dest && req.get('Accept')?.includes('text/html')))
          return res.redirect(BASE_PATH + '/hardware/?wiring=' + board);
        next();
      });
    }
  }
  app.use(BASE_PATH, express.static(path.join(__dirname, "public")));

  app.get(BASE_PATH, (req, res) => {
    if (!req.originalUrl.endsWith("/")) {
      return res.redirect(301, BASE_PATH + "/");
    }
    res.sendFile(path.join(__dirname, "public", "index.html"));
  });

  const httpServer = http.createServer(app);

  const wss = new WebSocketServer({ server: httpServer, path: BASE_PATH + "/mqtt", ...(demo ? {maxPayload: 65536} : {}) });
  wss.on("connection", function (ws, req) {
    const stream = createWebSocketStream(ws);
    aedes.handle(stream);
  });

  httpServer.listen(HTTP_PORT, HTTP_HOST, function () {
    console.log(`[http] Dashboard at http://${HTTP_HOST}:${HTTP_PORT}${BASE_PATH}/`);
    console.log(`[ws]   MQTT-WS endpoint at ws://${HTTP_HOST}:${HTTP_PORT}${BASE_PATH}/mqtt`);
  });

  // -----------------------------------------------------------------------
  // Graceful shutdown
  // -----------------------------------------------------------------------

  async function shutdown() {
    if (stopping) return;
    stopping = true;
    clearInterval(retentionTimer);
    console.log('Shutting down…');
    setTimeout(() => process.exit(1), 5000).unref();
    // Stop ingestion before the final small transaction. No overlapping saves.
    stopDemo?.();
    if (!demo) mqttServer.close();
    httpServer.close();
    await push?.close();
    const saved = storage.close();
    if (demo) fs.rmSync(DATA_DIR, {recursive:true, force:true});
    for (const ws of wss.clients) ws.close();
    aedes.close(() => process.exit(saved ? 0 : 1));
  }

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

// ---------------------------------------------------------------------------
// A fatal error requires a clean process restart by the supervisor.
// ---------------------------------------------------------------------------

process.on("uncaughtException", (err) => {
  console.error("[fatal] uncaught exception:", err);
  process.exit(1);
});

process.on("unhandledRejection", (reason) => {
  console.error("[fatal] unhandled rejection:", reason);
  process.exit(1);
});

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
