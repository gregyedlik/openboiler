"""OpenBoiler buffer tank monitor for the Raspberry Pi Pico 2 W."""

import time

import ds18x20
import machine
import onewire
import uasyncio as asyncio

import config
from display import BufferScreen, ST7789
from probes import probe_ids, read_cycle
from holdfast import supervisor
from holdfast.mqtt import MqttLink
from holdfast.net import WifiManager

ids = probe_ids(config.SENSORS)
if not any(ids):
    raise ValueError("Run discover.py and configure the probe positions first")

led = machine.Pin("LED", machine.Pin.OUT)
wdt = machine.WDT(timeout=config.WATCHDOG_TIMEOUT_MS)

wifi = WifiManager(
    config.WIFI_SSID,
    config.WIFI_PASS,
    hostname=config.TOPIC_PREFIX.replace("/", "-"),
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

link.set_meta("_blue_max", config.TEMP_BLUE_MAX)
link.set_meta("_yellow_max", config.TEMP_YELLOW_MAX)
bus = ds18x20.DS18X20(onewire.OneWire(machine.Pin(config.ONEWIRE_PIN)))


def _init_screen():
    spi = machine.SPI(
        config.SPI_ID,
        baudrate=config.SPI_BAUD,
        polarity=config.SPI_POLARITY,
        phase=config.SPI_PHASE,
        sck=machine.Pin(config.SPI_SCK),
        mosi=machine.Pin(config.SPI_MOSI),
    )
    cs = machine.Pin(config.DISPLAY_CS, machine.Pin.OUT, value=1)
    dc = machine.Pin(config.DISPLAY_DC, machine.Pin.OUT, value=0)
    rst = machine.Pin(config.DISPLAY_RST, machine.Pin.OUT, value=1)

    if config.DISPLAY_BL is not None:
        machine.Pin(config.DISPLAY_BL, machine.Pin.OUT, value=1)

    lcd = ST7789(
        spi=spi,
        cs=cs,
        dc=dc,
        rst=rst,
        width=config.DISPLAY_WIDTH,
        height=config.DISPLAY_HEIGHT,
        x_offset=config.DISPLAY_X_OFFSET,
        y_offset=config.DISPLAY_Y_OFFSET,
        rotation=config.DISPLAY_ROTATION,
        invert=config.DISPLAY_INVERT,
        bgr=config.DISPLAY_BGR,
    )
    lcd.init()
    screen = BufferScreen(
        lcd,
        blue_max=config.TEMP_BLUE_MAX,
        yellow_max=config.TEMP_YELLOW_MAX,
    )
    screen.render([None, None, None])
    return screen


async def sensor_reader():
    screen = None
    while True:
        started = time.ticks_ms()
        wdt.feed()
        try:
            values = await read_cycle(bus, ids, asyncio.sleep_ms, wdt.feed)
        except Exception as error:
            print("[sensor] bus error", error)
            values = [None, None, None]

        # A None tells Holdfast to clear the retained reading at the broker.
        link.update({sensor["topic"]: value for sensor, value in zip(config.SENSORS, values)})
        try:
            if screen is None:
                screen = _init_screen()
            screen.render(values)
        except Exception as error:
            print("[display] screen unavailable", error)
            screen = None
        led.toggle()
        elapsed = time.ticks_diff(time.ticks_ms(), started)
        await asyncio.sleep_ms(max(0, config.SENSOR_INTERVAL * 1000 - elapsed))


async def publish_loop():
    while True:
        await asyncio.sleep(config.PUBLISH_INTERVAL)
        wdt.feed()
        if link.connected and link.has_payloads():
            if not await link.publish_latest():
                print("[mqtt] publish failed, reconnecting")


supervisor.run([
    ("sensors", sensor_reader()),
    ("manager", link.manager_task(wifi)),
    ("keepalive", link.keepalive_task()),
    ("publish", publish_loop()),
])
