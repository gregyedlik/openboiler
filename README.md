# OpenBoiler

Self-hosted monitoring for pellet and biomass boilers. Track temperatures, fuel use and alarms on DEFRO K1Pv4, Centrometal PelTec 24 and Mareli Onyx Hydro. The public demo replays seven days of recorded boiler data.

[Dashboard demo](https://openboiler.com/demo/) · [Mobile app](https://openboiler.com/#mobile) · [3D viewer](https://openboiler.com/demo/hardware/) · [Wiring and print files](docs/hardware.md#enclosures) · [Firmware](firmware/) · [Server setup](docs/setup.md)

## 🔥 Contribute a boiler integration

I built OpenBoiler for my own boilers. If you’ve decoded a controller, built a bridge or tested a new model, I’d love to see what you’ve learned.

[Share your findings](https://github.com/gregyedlik/openboiler/issues/new) with the boiler model, controller revision and what you verified. If you’ve written a driver or added a controller mapping, [open a pull request](https://github.com/gregyedlik/openboiler/compare).

For custom integration work, [contact me about paid consulting](https://gregmarton.com/en#contact).

![Recorded boiler temperatures and equipment readings](docs/dashboard.png)

## Run the demo locally

With Git and Docker Compose installed, run the following commands. Skip the first two if you already have this directory open.

```sh
git clone https://github.com/gregyedlik/openboiler.git
cd openboiler
docker compose up --build
```

Open [the home page](http://127.0.0.1:3000/) for the hardware and software links, or go straight to [the dashboard](http://127.0.0.1:3000/boilers/). Pick a fuel tile to see the recorded week or open [alarm history](http://127.0.0.1:3000/boilers/alarms.html) to inspect recorded controller codes. On a phone, swipe between boilers or tap the dots. [See the mobile view](docs/mobile.png) or [add the web app to your home screen](docs/setup.md#mobile-web-app).

The [temperatures](server/landing/recording.js) and [equipment readings](server/equipment.js) cover a seven-day window at roughly ten-minute intervals. Some controller codes cover only the last day. Short events between samples may be absent. The demo replays it on a weekly loop starting Monday at 00:00 UTC. The homepage shows one recorded DEFRO Agro heating cycle. Move along the chart to compare water and flue gas temperatures at the same time. PelTec starts partway through the week, Onyx has a gap and Sigma has no flue temperature. Missing readings stay blank. The fuel chart shows the controller percentages for Sigma and PelTec in the original sequence. Other boilers have no recorded fuel level. The demo omits weight estimates and room readings. The recording contains no original dates, addresses or device identifiers.

Press Ctrl+C to stop. The broker repeats the current recorded sample every five seconds. Chart clocks indicate replay time. The demo uses a temporary SQLite directory, disables notifications and leaves the device MQTT port closed.

### Run directly with Node.js

Use Node.js 24 and npm. These commands install pinned dependencies and start the same demo.

```sh
cd server
npm ci --ignore-scripts
npm run demo
```

## Explore the hardware

[Open the interactive 3D viewer](http://127.0.0.1:3000/boilers/hardware/) with the demo running. Explore Onyx, [DEFRO](http://127.0.0.1:3000/boilers/hardware/?model=defro) and [PelTec](http://127.0.0.1:3000/boilers/hardware/?model=peltec). Lift the lid, trace individual wires, isolate a board or download the print files. DEFRO and PelTec share a cover design with a single UTP entry and raised feet. The [PelTec print guide](docs/hardware.md#peltec-enclosure) includes the editable tray design and fit checks for the enclosed USB-C port. [Wiring diagrams, dimensions and firmware builds](docs/hardware.md) are also available offline.

[![DEFRO bridge with its UTP cable, strain relief, Pico 2 W, Mini 560 PRO and MAX3232](docs/hardware.png)](docs/hardware.md)

## What works today

The three DEFRO profiles use a K1Pv4 controller over TECH RS. The PelTec bridge takes RS-485 data and 12 V power over one UTP cable from the CM WiFi-box port. The Onyx bridge reads a Tiemme MB250 over the 4Heat serial interface. The server accepts device readings over MQTT, decodes them, stores them in SQLite and streams updates to the browser. The protocol notes distinguish checked readings from inferred labels.

| Boiler | Profile | Included in this preview |
| --- | --- | --- |
| DEFRO Agro 35 kW | `agro` | TECH RS parser, Pico 2 W firmware and [three-probe buffer tank monitor](firmware/buffer/) with display |
| DEFRO Sigma 24 kW | `sigma` | TECH RS parser, Pico 2 W firmware and dashboard |
| DEFRO Duo Uni 50 kW | `duo-uni` | TECH RS parser, Pico 2 W firmware and hot water readings |
| Centrometal PelTec 24 | `peltec` | ESP32-C6 firmware, MQTT dashboard and a C frame codec with a host test |
| Mareli Onyx Hydro 24 kW | `onyx` | ESP32-C6 firmware, MQTT dashboard and the Tiemme query list |

The ESP32 bridges use private local settings. Remote administration and automatic firmware updates are excluded. The separate [Pico 2 W buffer tank monitor](firmware/buffer/) includes a [cable-tied enclosure](https://openboiler.com/demo/hardware/?model=buffer), probe discovery, [wiring](https://openboiler.com/demo/hardware/?wiring=buffer), the ST7789 driver and firmware. [Try its screen](https://openboiler.com/#buffer) alongside the recorded heating cycle. This release has been tested with recorded data and compiled for the ESP32-C6. It has not been validated on physical boilers.

## Connecting equipment

Read the [setup guide](docs/setup.md) and [protocol notes](docs/protocols.md) before starting hardware mode. OpenBoiler is for observation. It cannot certify safe operation. A missing report can mean lost connectivity, and a repeated reading may be cached. Keep the controller's alarms and protection systems independent.

## Development

Run `npm test` from `server/` for the HTTP, MQTT, storage, notifications, demo and decoder tests. The protocol notes include the Python and C test commands. To contribute a controller mapping, include the model, controller revision, a synthetic example and how you checked the units. Keep site identifiers, configuration files and real telemetry out of submissions.

## Credits

[OpenBoiler](https://openboiler.com/) · [MIT license](LICENSE)

[Greg Marton](https://gregmarton.com/en) built OpenBoiler, including the bridge electronics, firmware, enclosures, app icons and dashboard. [Discuss a custom integration](https://gregmarton.com/en#contact).

### Protocol credits

- **DEFRO K1Pv4.** The [MicroPython parser](firmware/pico/protocol.py) builds on [@agirilovich’s TECH RS MQTT gateway](https://github.com/agirilovich/Tech_RS-mqtt-gateway). Its author credits [@rapit79 on Elektroda](https://github.com/agirilovich/Tech_RS-mqtt-gateway/blob/2973af7542c41830dfa790e6506bdec48dda8387/README.md?plain=1#L6-L7) for the core of `CTechManager`. The [TECH dictionary](https://dzien.net/tech/?baza=slownik) helped identify command fields.
- **Centrometal PelTec 24.** [Győrvári Gábor (@scr34m)](https://github.com/scr34m/centrometal-reverse-engineering) documented the Cm Pelet-set bus. [Robert Barbirič (@RobertBarbo)](https://github.com/RobertBarbo/Centrometal_Biotec_L) published a BioTec-L WiFiBox proxy and protocol notes. Their descriptions of serial frames informed the [PelTec codec](protocols/peltec/main/peltec.h). We checked the frame format on a PelTec 24 running `v2.87d_30`.
- **Mareli Onyx Hydro.** [@leoshusar’s 4Heat for ESPHome](https://github.com/leoshusar/4heat-esphome) helped identify Tiemme data points. The [field notes](server/public/command-evidence.js) record the evidence for individual readings.

### AI assistance

Greg used [Claude](https://claude.ai/) and [ChatGPT](https://chatgpt.com/) to help develop and document OpenBoiler.

### Libraries

The 3D viewer uses [Three.js](https://threejs.org/) under its MIT license.

The Pico uses [Holdfast](https://github.com/gregyedlik/micropython-holdfast) under its [own MIT notice](firmware/pico/holdfast/LICENSE). Charts use [TradingView Lightweight Charts™](https://www.tradingview.com/) © 2025 TradingView, Inc., under Apache 2.0. Controller and product names identify compatible equipment. This is an independent project.
