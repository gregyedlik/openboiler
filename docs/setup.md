# From the demo to a private installation

## Start with one profile

Use the Node.js installation in the [README](../README.md). Stop the demo. From the server directory, copy the example to a private configuration file and restrict its permissions.

```sh
cp -n .env.example .env
chmod 600 .env
```

Set `MQTT_PASS` to a new random password and `BOILERS=agro` for one dashboard column. Run `npm start` from the server directory. The server refuses to start hardware mode without a publisher password. The dashboard is at [localhost](http://127.0.0.1:3000/boilers/).

| Variable | Purpose |
| --- | --- |
| `HTTP_HOST`, `HTTP_PORT` | Browser and WebSocket listener, initially 127.0.0.1 on port 3000 |
| `MQTT_HOST`, `MQTT_PORT` | Device listener, initially 127.0.0.1 on port 1883 |
| `MQTT_USER`, `MQTT_PASS` | Publisher credentials |
| `BOILERS` | Comma-separated dashboard profiles. The fixed profile IDs are in the README. |
| `DATA_DIR` | Local SQLite history, subscription data and keys. Defaults to server/data. |
| `PUSH_SUBJECT` | Optional Web Push contact URI. Blank disables push. |
| `RETENTION_DAYS`, `RETENTION_SHORT_HOURS` | History windows, initially seven days and 24 hours for shorter-lived signals |

The profile selection is a display preference. The broker and history API can still contain other topics. The detailed decoder view uses fixed TECH and Onyx columns. Times use Europe/Budapest. Alarm labels are in English. Fuel-to-weight estimates use example hopper capacities in `server/storage.js`.

## Network boundary

The dashboard and telemetry reads have no login. MQTT publishers authenticate, but TCP MQTT here is unencrypted and allows anonymous subscriptions. Keep both listeners private. For a device on a trusted isolated network, bind the broker only to the appropriate private interface. Do not forward the service directly to the internet. Use authenticated HTTPS with WebSocket support for browser access beyond localhost. The optional push feature needs a compatible secure browser context and sends notifications via the browser's push provider.

See the [hardware guide](hardware.md) for all wiring diagrams and ESP32-C6 build settings.

## Mobile web app

[Try the public demo](https://openboiler.com/demo/) on your phone. Swipe to another boiler or tap a dot. Tap the chart icon to review history. The demo replays a week of temperatures and sends no notifications.

To monitor your own installation, open your dashboard over authenticated HTTPS on your phone. Use the dashboard URL (normally `/boilers/`) so the home screen icon opens your own server.

- **iPhone.** In Safari, tap Share, choose Add to Home Screen, turn on Open as Web App and tap Add. [Apple’s instructions](https://support.apple.com/guide/iphone/iphea86e5236/ios)
- **Android.** Open Chrome’s menu, select Install and create shortcut, then Install. Follow the prompts. [Chrome’s instructions](https://support.google.com/chrome/answer/9658361?co=GENIE.Platform%3DAndroid&hl=en)

For optional alarm notifications, configure `PUSH_SUBJECT` on your server and restart it. Open the installed app on a compatible device, allow notifications and use the test in Alarms & notifications. Readings need a network connection. The app does not cache telemetry for offline use.

## TECH RS reference bridge

The reference setup uses a Raspberry Pi Pico 2 W, MicroPython, the `umqtt.simple` package and a MAX3232 interface. The [Mini 560 PRO supply](hardware.md#mini-560-pro-power-supply) feeds 5 V to VSYS. Disconnect it while using USB. Have a qualified installer verify electrical levels, isolation, wiring and power before connecting equipment. A connector shape alone cannot establish compatibility.

1. Copy `firmware/pico/config.example.py` to the ignored `config.py` in the same directory. Fill in the local network and publisher credentials. Set the broker address as seen by the Pico.
2. Give each bridge a unique MQTT client ID. Choose `defro/agro`, `defro/sigma` or `defro/duo-uni` as its topic prefix.
3. On a bench Pico with MicroPython and `umqtt.simple` installed, copy `holdfast/`, `protocol.py`, your private `config.py` and finally `main.py` to the board. The firmware acknowledges valid frames on the serial bus. It does not change setpoints.
4. Verify the readings against the controller and check what the dashboard displays when the bridge loses contact. The bridge can republish cached values. Do not rely on a recent MQTT timestamp alone.

## Buffer tank monitor

Use the [probe discovery and installation guide](../firmware/buffer/) for the separate Pico 2 W with the ST7789 screen. Enable the Agro profile to see the three tank readings.

## Optional rooms

Set `BOILER_THERMOSTAT_URL` to a trusted JSON feed and `ROOMS` to a JSON array, for example `[{"boiler":"agro","deviceId":"room1","label":"Kitchen"}]`. Use public aliases. These IDs and labels are visible in the browser. The feed should return an array with matching `id`, a numeric `temperature` in °C and `observedAt` in Unix milliseconds. Thermostat controls also need `hasThermostat`, `target_temp`, `relay_on`, `targetObservedAt` and `relayObservedAt`.
