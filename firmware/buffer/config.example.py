# Copy to config.py. Keep credentials and probe IDs on your own devices.
WIFI_SSID = ""
WIFI_PASS = ""
MQTT_HOST = ""
MQTT_PORT = 1883
MQTT_USER = b"openboiler"
MQTT_PASS = b""
MQTT_CLIENT_ID = b"openboiler-agro-buffer"
TOPIC_PREFIX = "defro/agro-buffer"

# Run discover.py first. Use the 16 hex characters printed for each probe.
# Blank slots stay blank. Scan order does not identify a probe's position.
SENSORS = (
    {"name": "Top", "topic": "_buffer_top", "rom_hex": ""},
    {"name": "Middle", "topic": "_buffer_mid", "rom_hex": ""},
    {"name": "Bottom", "topic": "_buffer_bottom", "rom_hex": ""},
)
ONEWIRE_PIN = 28
SENSOR_INTERVAL = 10
PUBLISH_INTERVAL = 10
WATCHDOG_TIMEOUT_MS = 8000

SPI_ID = 0
SPI_BAUD = 40_000_000
SPI_POLARITY = 0
SPI_PHASE = 0
SPI_SCK = 18
SPI_MOSI = 19
DISPLAY_CS = 17
DISPLAY_DC = 20
DISPLAY_RST = 21
DISPLAY_BL = None
DISPLAY_WIDTH = 170
DISPLAY_HEIGHT = 320
DISPLAY_X_OFFSET = 35
DISPLAY_Y_OFFSET = 0
DISPLAY_ROTATION = 2
DISPLAY_INVERT = True
DISPLAY_BGR = False

TEMP_BLUE_MAX = 39
TEMP_YELLOW_MAX = 65
