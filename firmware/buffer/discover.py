"""Run locally via mpremote before installing main.py. No network required."""
import ds18x20
import machine
import onewire
import time
import ubinascii

bus = ds18x20.DS18X20(onewire.OneWire(machine.Pin(28)))
roms = bus.scan()
print("Found", len(roms), "probe(s) on GP28")
if roms:
    bus.convert_temp()
    time.sleep_ms(750)
    for rom in roms:
        address = ubinascii.hexlify(rom).decode()
        try:
            print(address, bus.read_temp(rom), "C")
        except Exception as error:
            print(address, "read failed", error)
