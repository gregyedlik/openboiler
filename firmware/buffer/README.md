# Buffer tank monitor

A dedicated Raspberry Pi Pico 2 W reads three DS18B20 probes on one bus. A portrait ST7789 shows the top, middle and bottom temperatures in °C, in that order. The screen runs locally. OpenBoiler receives the same readings over MQTT and displays them on the Agro dashboard.

[Try the recorded display](https://openboiler.com/#buffer) · [3D enclosure](https://openboiler.com/demo/hardware/?model=buffer) · [Tray STL](../../server/public/hardware/buffer-tray.stl) · [Lid STL](../../server/public/hardware/buffer-lid.stl) · [Wiring diagram](https://openboiler.com/demo/hardware/?wiring=buffer) · [Display driver](display.py) · [Server setup](../../docs/setup.md)

The public build uses the original display driver, explicit probe positions and the [shared Holdfast library](../pico/holdfast/). It omits site credentials, probe serial numbers and the private updater. This version has been tested on a host computer. Verify it on a bench before installing it. This is a monitor. Keep the tank and boiler protection systems independent.

## Parts and wiring

- Raspberry Pi Pico 2 W with MicroPython, USB data cable and a suitable power supply
- 170 × 320 SPI ST7789 display breakout with 3.3 V logic
- Three externally powered DS18B20 probes, a 4.7 kΩ resistor and wiring

Disconnect power before wiring. Use a separate Pico from the TECH RS boiler bridge. This monitor has no connection to the boiler control bus. Use the [Pico 2 W pinout](https://pip-assets.raspberrypi.com/categories/1088-raspberry-pi-pico-2-w/documents/RP-008305-DS-1-pico-2-w-pinout.pdf) with the USB connector at the top.

[![Pico 2 W, ST7789 signals and three probes sharing a 1-Wire bus](../../server/public/hardware/buffer.svg)](https://openboiler.com/demo/hardware/?wiring=buffer)

| Pico signal | Physical pin | Connection |
| --- | --- | --- |
| GP18 | 24 | Display SCK or SCL |
| GP19 | 25 | Display MOSI or SDA |
| GP17 | 22 | Display CS |
| GP20 | 26 | Display DC |
| GP21 | 27 | Display RST or RES |
| GP28 | 34 | All three probes’ DQ pins |
| 3V3 OUT | 36 | Display VCC and all three probes’ VDD pins |
| GND | 38 | Probe and display grounds |

Use one 4.7 kΩ pull-up between GP28 and 3V3. Check probe leads against the manufacturer’s markings. See the [DS18B20 data sheet](https://www.analog.com/media/en/technical-documentation/data-sheets/ds18b20.pdf) and [MicroPython 1-Wire guide](https://docs.micropython.org/en/latest/esp8266/tutorial/onewire.html).

The reference build powers the display from 3V3 OUT. Check your breakout specification. Check the regulator and backlight current requirements before using a supply. Keep Pico signals at 3.3 V. The reference build leaves BLK control unassigned. Set `DISPLAY_BL` only for a suitable logic enable input. The supplied settings use SPI0 at 40 MHz, rotation 2 and a 35-pixel X offset. Other ST7789 boards can need different offsets, color order, inversion or clock speed.

## Identify the probes

Use a fresh bench board with [Pico 2 W MicroPython](https://micropython.org/download/RPI_PICO2_W/) and [mpremote](https://docs.micropython.org/en/latest/reference/mpremote.html). Run these commands from the repository root with only the target board attached.

```sh
cd firmware/buffer
cp -n config.example.py config.py
mpremote run discover.py
```

Discovery uses GP28 and prints the address and temperature of each probe over USB. If you use another pin, change it in both the discovery script and private configuration. Identify each position by warming one probe at a time in your hand and rerunning discovery. Record its 16 hexadecimal characters in the matching `rom_hex` field in `config.py`. Do not commit this file.

The firmware requires at least one configured address. A blank or absent probe stays in its own row as two gray dashes. Duplicate or malformed addresses stop startup. The firmware rescans each cycle so a reconnected probe can return to the correct row.

## Install

1. Start a [private server](../../docs/setup.md) with the `agro` profile enabled. Set the server’s MQTT listener to its private network interface. Keep it on a trusted isolated network. MQTT here is unencrypted.
2. Set Wi-Fi and broker settings in the Pico’s local `config.py`. Use the server’s publisher credentials, a unique client ID and the default `defro/agro-buffer` prefix. The public demo does not accept device traffic.
3. From `firmware/buffer`, install the MQTT client, the shared library and the monitor files. Copy the entry point last.

```sh
mpremote mip install umqtt.simple
mpremote cp -r ../pico/holdfast/ :holdfast/
mpremote cp display.py probes.py config.py :
mpremote cp main.py :main.py
mpremote reset
```

4. Check the three rows against the identified probes. The initial conversion takes at least 750 ms. Verify the same readings on the dashboard after the Pico connects. If the screen is blank, check power, BLK, SPI wiring and offsets. Use the serial console to distinguish a display error from missing sensors.

## Readings

Every ten seconds the Pico samples the probes and independently publishes retained whole-degree values at QoS 1. Blue means up to 39 °C, yellow means 40–65 °C and red means above 65 °C. These are configurable display colors. The screen refreshes only changed rows.

| Suffix under `defro/agro-buffer/` | Meaning |
| --- | --- |
| `_buffer_top`, `_buffer_mid`, `_buffer_bottom` | Temperature in °C, top to bottom |
| `_blue_max`, `_yellow_max` | Inclusive display thresholds for the dashboard |

The monitor retries failed reads twice. It rejects readings outside 0–110 °C and exact 85.0 °C, the sensor’s power-up value. A genuine reading of exactly 85.0 °C can therefore be missing. After a failed cycle the screen shows dashes and the next successful publish clears that probe’s retained topic. An offline device cannot clear a retained reading. Check freshness separately.

## Test and reproduce the screen

From this directory, run `python3 -m unittest` with Python 3 and Node.js installed. For a refreshed recording, run `python3 preview.py` to regenerate the site’s LCD commands from [the recorded channels](../../server/equipment.js). The chart and monitor both use observations 60–96 inclusive, counting from zero. Only `main.py`, `probes.py`, `display.py`, the local configuration, Holdfast and the MQTT dependency are needed on the Pico.
