# Device firmware

| Boiler | Source | Setup | Wiring |
| --- | --- | --- | --- |
| DEFRO Agro, Sigma and Duo Uni | [Pico 2 W](pico/) | [MicroPython setup](../docs/setup.md#tech-rs-reference-bridge) | [MAX3232](https://openboiler.com/demo/hardware/?wiring=defro) |
| Buffer tank monitor | [Pico 2 W and ST7789](buffer/) | [Probe setup](buffer/#identify-the-probes) | [DS18B20 and screen](https://openboiler.com/demo/hardware/?wiring=buffer) |
| Mareli Onyx Hydro | [ESP32-C6](esp32-c6/) | [Build the Onyx profile](../docs/hardware.md#esp32-c6-builds) | [HW-044](https://openboiler.com/demo/hardware/?wiring=onyx) |
| Centrometal PelTec 24 | [ESP32-C6](esp32-c6/) | [Build the PelTec profile](../docs/hardware.md#esp32-c6-builds) | [PRG232](https://openboiler.com/demo/hardware/?wiring=peltec) |

Onyx and PelTec share the ESP32-C6 code. Select the matching profile at build time. The PelTec bridge receives RS-485 data and 12 V power over the same UTP cable. The Mini 560 PRO supplies 5 V to the board. Check enclosure fit and your controller revision.

Use a [private server](../docs/setup.md) for your devices. The public demo replays recorded readings. Keep credentials, configuration files and compiled images private.
