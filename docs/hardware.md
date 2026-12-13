# Hardware

Run the [demo](../README.md) and open [Hardware 3D](http://127.0.0.1:3000/boilers/hardware/). Select a model, drag to orbit and scroll or pinch to zoom. The keyboard controls are the arrow keys, +, − and Home. Choose a part to isolate it, then choose Inside to see the full assembly again.

For a boiler bridge with **Inside** selected, use **All wires** to trace a single named connection, filter by signal, power or ground, or hide the wiring. **Exploded** lifts the jumpers with the boards and hides the conductors from the cable jacket. Onyx has a separate USB-C power cable.

Select **Controller plug** to inspect the latch and contacts. DEFRO and Onyx use 6P6C plugs. PelTec uses an 8P8C (RJ45) plug. The double slash represents a longer cable run. It gives no distance rating. See the wiring diagram for the controller pinout.

The 3D plug and exposed UTP leads use the reference cables’ insulation colours. White bands distinguish the striped conductors. Select a wire under **Inside** to see its colour and endpoints. The board jumpers, routes and pad locations are illustrative. Check the wiring diagram and your own controller revision.

| Pin | DEFRO · 6P6C | Onyx · 6P6C | PelTec · 8P8C (T568B) |
| --- | --- | --- | --- |
| 1 | White-orange · RX | White-orange · unused | White-orange · A+ |
| 2 | White-green · GND | White-green · GND | Orange · B− |
| 3 | Blue · TX | Blue · RX | White-green · GND |
| 4 | White-blue · GND | White-blue · TX | Blue · 12 V |
| 5 | Green · ~12.5 V | Green · 5 V unused | White-blue · 12 V |
| 6 | Orange · ~12.5 V | Orange · unused | Green · GND |
| 7 | — | — | White-brown · GND |
| 8 | — | — | Brown · GND |

The table shows controller-side signals with contacts up, latch down and the cable towards you. Pin 1 is on the left. The Mini 560 PRO drawings illustrate one choice of supply and return contacts. They do not establish which conductors were joined in the finished harnesses. Check the actual cable and controller revision before connecting equipment.

The tray and lid meshes come from the original designs. The coloured circuit boards are illustrative. Connector placement, electronic parts and exploded spacing are for orientation only. Use the actual boards to check fit.

## Buffer tank monitor

The [monitor](../firmware/buffer/) uses a dedicated Pico 2 W, a portrait 170 × 320 ST7789 display and three DS18B20 probes on GP28. [Wiring diagram](https://openboiler.com/demo/hardware/?wiring=buffer) · [Interactive screen](https://openboiler.com/#buffer)

[Explore the enclosure in 3D](https://openboiler.com/demo/hardware/?model=buffer). The original Fusion design has a 64.12 × 111 × 3.9 mm tray and a 61.02 × 101 × 16 mm cover with a 25 × 50 mm display opening. The assembled height is 19.9 mm. Cable ties through the two side slots secure the cover. The exposed hole is for hanging or mounting the monitor. Check the raised cover in your slicer for overhangs and supports.

Choose **Inside → Internal wiring** for a close-up. Use the same menu to isolate the top, middle or bottom probe, the display, the pull-up resistor or one conductor. The three shortened cables pass through the three slots at the raised end. One, two and three bands identify the top, middle and bottom probes in this illustration. The firmware assigns positions by sensor address. The illustrated colours, pad order and cable lengths are examples.

## Enclosures

| Design | STL files | Wiring diagram |
| --- | --- | --- |
| Buffer monitor | [Tray](../server/public/hardware/buffer-tray.stl) · [Lid](../server/public/hardware/buffer-lid.stl) | [ST7789 and probes](https://openboiler.com/demo/hardware/?wiring=buffer) |
| DEFRO Pico 2 W | [Tray](../server/public/hardware/defro-tray.stl) · [Lid](../server/public/hardware/defro-lid.stl) | [TECH RS](https://openboiler.com/demo/hardware/?wiring=defro) |
| Mareli Onyx, single screw | [Tray](../server/public/hardware/onyx-tray.stl) · [Lid](../server/public/hardware/onyx-lid.stl) | [Tiemme RS-232](https://openboiler.com/demo/hardware/?wiring=onyx) |
| Centrometal PelTec 24 | [Tray](../server/public/hardware/peltec-tray.stl) · [Lid](../server/public/hardware/peltec-lid.stl) | [RS-485](https://openboiler.com/demo/hardware/?wiring=peltec) |

Import the STLs in millimetres. Select your own printer and material profile. Check the first layer and the fit of each part before making a full set.

- **DEFRO** uses the two triangulated bodies stored in the original Fusion archive. The tray measures 81 × 85.5 × 6.4 mm including the projecting cable support. The cover measures 84 × 59.5 × 34.2 mm. The exports preserve the DEFRO-LSTNR engraving. The viewer shows a UTP jacket through the original raised lip with ties at both slot pairs. These are tessellated surfaces, not editable feature histories.
- **PelTec** uses the DEFRO cover with PELTEC lettering, a tray with a continuous front rim and one UTP cable for RS-485 and power. See the [print guide](#peltec-enclosure).
- **Onyx** uses the single-screw design fitted to the reference installation. The case body is 57 × 62 × 23 mm assembled, with a 59.6 × 64.6 mm lid skirt. The original used PETG with a 0.4 mm nozzle and 0.20 mm layers. The design has a recessed seat for a 3.5 × 30 mm countersunk screw, a 4.2 mm bore and two cable-tie openings. The lid has OPENBOILER lettering recessed 0.2 mm into the 0.6 mm face. The STL tray splits four collinear triangles along the same surface to avoid zero-area facets.

The closed bridge views show illustrative countersunk wood screws seated in the lid recesses. The STL files contain only the printed parts.

## PelTec enclosure

[Editable geometry and clearance checks](../hardware/peltec.py) · [Explore in the demo](http://127.0.0.1:3000/boilers/hardware/?model=peltec)

**Tall dividers.** The two 1.4 mm walls rise 27 mm above the inner floor, leaving 0.4 mm beneath the seated cover. Route wires around their ends. The lid is unchanged from both the closed USB and tall divider versions. Print only the tray if you already have that lid.

**Cable entry.** The 30 mm tongue carries one UTP cable. The RS-485 conductors run to the PRG232 and the supply conductors feed the Mini 560 PRO. The ESP32-C6 faces the continuous 6.4 mm rim. The overlapping cover encloses USB-C without an extra wall inside the tray or an exterior opening.

**Dust protection.** The original DEFRO skirt overlaps the 6.4 mm tray rim with about 0.5 mm side clearance. The cover extends 5 mm below the tray. Its scalloped sides form feet, with the recesses below the tray floor. A raised lip fits over the cable. These features limit direct dust paths. The enclosure has no gasket or tested dust rating.

**Check the jacket first.** The DEFRO cable throat is nominally 5 mm across. A 4.8 mm round gauge fits digitally, with little margin for print variation. Measure the actual cable before printing. Check that the cover seats without pinching the jacket.

**First fit.** The 81 × 85.5 mm tray reaches 28 mm at the dividers. The hood measures 84 × 59.5 × 34.2 mm. Together they occupy 84 × 87 × 34.2 mm. Check enclosure fit against your parts. The controller port’s current limit is unknown.

Print one set in PETG at 100% scale with a 0.4 mm nozzle, 0.20 mm layers, two perimeters and 20% infill. Leave supports off. Place the tray on its back and the PELTEC lid lettering against the bed. The tie channels bridge across their short dimension. Check the preview after slicing.

| Looking into the tray, tongue down | Assumed board outline | Position |
| --- | --- | --- |
| PRG232, [XY-017 layout](https://make.epfl.ch/storage/media/1258/RS485_Uart.pdf) | 15.22 × 42.8 mm | Left, RS-485 pads toward the cable |
| Mini 560 PRO | 18 × 33 mm | Centre |
| Compact ESP32-C6 | 18 × 27 mm | Right, USB-C facing the front rim |

1. Complete USB setup before mounting the ESP32-C6. With the cable disconnected from the controller, dry fit the boards. The 9 mm wide mounting pads leave room for solder joints. The checked envelope allows 1 mm of insulating mounting tape and 16 mm of board and components above it. Use tape only on a clear underside area.
2. Lay the cable along the tongue. Thread two 2.5 × 0.8 mm ties through the four slots and around the intact jacket. Seat the straps in the underside recesses and keep the heads on top, clear of the cover. Keep individual conductors clear of the central post.
3. Lower the cover over the jacket and seat it on the centre post. Check the original DEFRO countersink, 4.2 mm cover bore and 3 mm tray pilot against the actual fastener. The screw fastens the cover to the tray. Keep its tip within the space behind the tray, clear of the surface supporting the feet.
4. To use USB again, disconnect the controller cable and lift off the cover. The rim can still obstruct a plug. Lift the board if needed.

To regenerate the meshes, install the Python packages listed at the top of the design file and run `python3 hardware/peltec.py` from the repository root. The script reads the DEFRO lid STL as its source and replaces only the two PelTec STL files. Update the viewer coordinates and dimension tests if you change the layout.

## Interpreting the drawings

The drawings show low-voltage connections for specific controller revisions. Colours refer to the reference cable. Have a qualified installer verify the connector pinout, polarity, available current, isolation and module markings before connecting equipment.

- **DEFRO** uses a [Pico 2 W](https://datasheets.raspberrypi.com/picow/pico-2-w-pinout.pdf) with a [MAX3232](https://www.ti.com/product/MAX3232) RS-232 interface. The controller's transmit line goes to the receiver on the converter.
- **Onyx** uses the HW-044's pad marked TXD with GPIO 19 and RXD with GPIO 18. The tested board answered only with this orientation.
- **PelTec** uses a [PRG232](https://www.nemethelektronika.hu/termekek/ketiranyu-ttl-konverter-usart-rs485-re-prg232) automatic-direction RS-485 module. The firmware settings call this layout XY-017. The RXD pad connects to GPIO 19 on the ESP32-C6 and the TXD pad connects to GPIO 18.

### Mini 560 PRO power supply

The [MINI560-PRO-5V](https://www.hestore.eu/en/prod_10049277.html) is a fixed 5 V, non-isolated buck converter. The 18 × 33 mm board sits in a recess on DEFRO and on a raised bed on PelTec. Both designs supply the serial module from the microcontroller board's 3.3 V output.

- **DEFRO reference build.** On the K1Pv4 cable, green and orange are on the positive rail (about 12.5 V). White-green and white-blue are ground. The Mini 560 PRO feeds 5 V to [Pico VSYS](https://datasheets.raspberrypi.com/picow/pico-2-w-datasheet.pdf#page=18).
- **PelTec reference build.** One UTP cable carries RS-485 and 12 V from the CM WiFi-box port. The Mini 560 PRO supplies 5 V to the ESP32-C6 board. With brown (pin 8) as the reference, blue (4) and white-blue (5) both measured +12 V. Neither is the negative lead. White-green (3), green (6) and white-brown (7) measured 0 V. The installed power return conductor has not been traced. Other revisions may differ. The socket's current limit is unknown. The drawing assumes a fused feed and an ESP32-C6 development board with a documented 5 V input. Check your board's power options against its own manual. [Espressif's DevKitM-1 guide](https://docs.espressif.com/projects/esp-dev-kits/en/latest/esp32c6/esp32-c6-devkitm-1/user_guide.html#power-supply-options) is one example.

Never apply the controller rail directly to either board. Check the converter output before attaching the board. Disconnect the external supply before using USB with these layouts.

## ESP32-C6 builds

Use [ESP-IDF](https://docs.espressif.com/projects/esp-idf/en/v5.5.6/esp32c6/get-started/index.html) v5.5.6 in an activated development shell. From the repository root, copy the example header once. This command preserves any existing local settings.

```sh
cd firmware/esp32-c6
cp -n main/local_config.example.h main/local_config.h
```

Set all five values in the private header, including the private MQTT broker URI and matching publisher login. **The compiled images contain those credentials.** Keep the local header and build directories private. Blank settings produce an inert application. Never publish a provisioned image.

The following commands compile both profiles into separate directories. They do not flash a device.

```sh
idf.py -B build-onyx -DOB_ROLE=onyx build
idf.py -B build-peltec -DOB_ROLE=peltec build
```

Onyx queries 17 Tiemme fields. PelTec defaults to passive reception. Its communication mode is a local build option under OpenBoiler in `idf.py -B build-peltec -DOB_ROLE=peltec menuconfig`. Reply mode acknowledges controller polls. Request mode also asks for readings and counters. The bridge has no remote configuration, raw capture upload or over-the-air update route. The new firmware was compiled with fictional settings. Physical board validation of this release is outstanding.
