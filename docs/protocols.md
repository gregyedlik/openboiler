# Reading the data

MQTT topics follow `defro/<profile>/<field>`. All five profiles retain the original prefix for compatibility. Send UTF-8 decimal values for TECH commands. The server decodes them before forwarding to dashboard subscribers. Send other profiles' fields in display units.

| Example topic | Device payload | Display |
| --- | --- | --- |
| `defro/agro/157d` | `623` | 62.3 °C heating water |
| `defro/sigma/15b7` | `1210` | 121 °C flue gas |
| `defro/duo-uni/1589` | `1` | Pump on |
| `defro/agro/16f1` | `40960` | 80% fuel |
| `defro/agro-buffer/_buffer_top` | `68` | 68 °C at top probe |
| `defro/agro-buffer/_buffer_mid` | `46` | 46 °C at middle probe |
| `defro/agro-buffer/_buffer_bottom` | `34` | 34 °C at bottom probe |
| `defro/onyx/_30017` | `57` | 57 °C heating water |
| `defro/peltec/_b_tk1` | `65.3` | 65.3 °C heating water |

TECH frames contain a start word, address, command/value pairs and a CRC. The [parser](../firmware/pico/protocol.py) keeps raw words. The [server](../server/index.js) decodes signed temperatures and other fields. Open [All Topics](http://127.0.0.1:3000/boilers/detail.html) in the demo and select a command to read its evidence. See [field notes](../server/public/command-evidence.js) for references and uncertainty.

For Onyx, the [query list](../protocols/onyx-queries.h) records the data points used by the original bridge. For PelTec, the [frame codec](../protocols/peltec/main/peltec.c) handles serial framing. Both are used by the [ESP32-C6 application](../firmware/esp32-c6/main/main.c).

## Alarm interpretation

TECH states arrive as `157c`, Onyx errors as `_30002`. For PelTec, the server derives a report from bridge heartbeat and controller flags. The [alarm decoder](../server/alarms.js) distinguishes ordinary states, possible alarms, unknown codes and unavailable reports. The demo includes only the state codes in the recording. Its replay clock shifts the original times. History shows server receipt times, not proof of when a physical event began or ended.

## Test without equipment

From the repository root, the first command verifies TECH frame recovery after a failed CRC. The following commands build and run the PelTec codec test using a temporary output directory.

```sh
python3 firmware/pico/test_protocol.py
build_dir=$(mktemp -d)
cc -Wall -Wextra -Werror -Iprotocols/peltec/main protocols/peltec/test/peltec_test.c protocols/peltec/main/peltec.c -o "$build_dir/peltec_test"
"$build_dir/peltec_test"
```
