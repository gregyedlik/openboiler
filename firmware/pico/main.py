"""
Defro Boiler — Pico 2 W main entry point.

Reads UART, parses Tech RS frames, publishes raw command/value pairs to
MQTT. Decoding happens server-side. Network supervision uses Holdfast.

UART reading starts immediately on boot so the boiler controller
receives ACKs without waiting for WiFi/MQTT.
"""

import machine
import uasyncio as asyncio

import config
from protocol import FrameParser, ACK_FRAME
from holdfast import supervisor
from holdfast.mqtt import MqttLink
from holdfast.net import WifiManager

# ---------------------------------------------------------------------------
# Hardware
# ---------------------------------------------------------------------------

led = machine.Pin("LED", machine.Pin.OUT)

uart = machine.UART(
    config.UART_ID,
    baudrate=config.UART_BAUD,
    tx=machine.Pin(config.UART_TX),
    rx=machine.Pin(config.UART_RX),
    bits=8,
    parity=None,
    stop=1,
)

# Hardware watchdog: if the event loop hangs for >8 s the Pico reboots.
wdt = machine.WDT(timeout=8000)

# ---------------------------------------------------------------------------
# Connectivity (holdfast)
# ---------------------------------------------------------------------------

wifi = WifiManager(
    config.WIFI_SSID,
    config.WIFI_PASS,
    hostname=config.TOPIC_PREFIX.replace("/", "-"),
    led=led,
    wdt=wdt,
)

link = MqttLink(
    config.MQTT_HOST,
    config.MQTT_PORT,
    client_id=config.MQTT_CLIENT_ID,
    user=config.MQTT_USER,
    password=config.MQTT_PASS,
    topic_prefix=config.TOPIC_PREFIX,
    wdt=wdt,
)

link.set_meta("_version", "0.1.0")

# ---------------------------------------------------------------------------
# Tasks
# ---------------------------------------------------------------------------

parser = FrameParser()
frame_count = 0


async def uart_reader():
    """Continuously read UART bytes and feed them to the parser.
    Feeds the watchdog, so long network backoffs elsewhere are safe."""
    global frame_count
    while True:
        wdt.feed()
        n = uart.any()
        if n:
            data = uart.read(n)
            if data:
                for byte in data:
                    frame = parser.feed(byte)
                    if frame is not None and frame["crc_ok"]:
                        # Send ACK back to boiler controller.
                        uart.write(ACK_FRAME)
                        link.update({"%04x" % cmd: raw
                                     for cmd, raw in frame["readings"]})
                        frame_count += 1
                        # Brief LED blink to show activity.
                        led.off()
                        await asyncio.sleep_ms(50)
                        led.on()
        else:
            # Nothing in buffer — yield to other tasks.
            await asyncio.sleep_ms(10)


async def publish_loop():
    """Publish the latest readings every PUBLISH_INTERVAL seconds."""
    while True:
        await asyncio.sleep(config.PUBLISH_INTERVAL)
        wdt.feed()
        if not link.connected or not link.has_payloads():
            continue
        if not await link.publish_latest():
            print("[mqtt] publish failed — manager will reconnect")


async def status_printer():
    """Print a status line every 60 s for debugging via USB serial."""
    while True:
        await asyncio.sleep(60)
        wdt.feed()
        ip = wifi.ip() or "no wifi"
        mqtt_status = "connected" if link.connected else "disconnected"
        print("[status] frames=%d ip=%s mqtt=%s" % (frame_count, ip, mqtt_status))


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main():
    print("=" * 40)
    print("  Defro Boiler — Pico 2 W")
    print("  " + config.TOPIC_PREFIX)
    print("=" * 40)

    # All tasks start at once: uart_reader serves the boiler immediately
    # while the manager brings up WiFi/MQTT in the background.
    supervisor.run([
        ("uart", uart_reader()),
        ("manager", link.manager_task(wifi)),
        ("keepalive", link.keepalive_task()),
        ("publish", publish_loop()),
        ("status", status_printer()),
    ])


main()
