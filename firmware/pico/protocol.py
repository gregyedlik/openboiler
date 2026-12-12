"""
Tech RS protocol parser for DEFRO K1Pv4 — MicroPython port.

Based on @agirilovich's TECH RS MQTT gateway:
https://github.com/agirilovich/Tech_RS-mqtt-gateway
The gateway credits @rapit79 for the core of CTechManager:
https://github.com/agirilovich/Tech_RS-mqtt-gateway/blob/2973af7542c41830dfa790e6506bdec48dda8387/README.md?plain=1#L6-L7

Frame format (all multi-byte values big-endian):
    [0x02][0x26][addr_hi][addr_lo][cmd_hi][cmd_lo][val_hi][val_lo]...
    [0x02][0x18][crc_hi][crc_lo]

All command/value pairs are returned as raw 16-bit integers.
Decoding (temperatures, booleans, etc.) is handled server-side.
"""

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------

FRAME_MAGIC_HI = 0x02
FRAME_MAGIC_LO = 0x26
CRC_MARKER_HI  = 0x02
CRC_MARKER_LO  = 0x18

FRAME_MAGIC    = 0x0226
CMD_CRC        = 0x0218
ADDRESS_ALL    = 0x0000
MAX_FRAME_SIZE = 500

# ---------------------------------------------------------------------------
# CRC-16 (polynomial 0x8408)
# ---------------------------------------------------------------------------

def _crc16_cycle(crc, byte):
    crc ^= byte & 0xFF
    for _ in range(8):
        if crc & 0x0001:
            crc = (crc >> 1) ^ 0x8408
        else:
            crc >>= 1
    return crc & 0xFFFF


def compute_crc(words):
    crc = 0xFFFF
    for word in words:
        crc = _crc16_cycle(crc, (word >> 8) & 0xFF)
        crc = _crc16_cycle(crc, word & 0xFF)
    return crc


# Pre-computed ACK frame (never changes).
_ack_words = [FRAME_MAGIC, ADDRESS_ALL]
_ack_crc   = compute_crc(_ack_words)
_ack_raw   = bytearray()
for _w in _ack_words:
    _ack_raw.append((_w >> 8) & 0xFF)
    _ack_raw.append(_w & 0xFF)
_ack_raw.append((CMD_CRC >> 8) & 0xFF)
_ack_raw.append(CMD_CRC & 0xFF)
_ack_raw.append((_ack_crc >> 8) & 0xFF)
_ack_raw.append(_ack_crc & 0xFF)
ACK_FRAME = bytes(_ack_raw)

# ---------------------------------------------------------------------------
# Parser states (plain ints — no Enum on MicroPython)
# ---------------------------------------------------------------------------

_WAIT_MAGIC_HI = 0
_WAIT_MAGIC_LO = 1
_WAIT_ADDR_HI  = 2
_WAIT_ADDR_LO  = 3
_WAIT_CMD_HI   = 4
_WAIT_CMD_LO   = 5
_WAIT_VAL_HI   = 6
_WAIT_VAL_LO   = 7
_WAIT_CRC_HI   = 8
_WAIT_CRC_LO   = 9

# ---------------------------------------------------------------------------
# Frame parser (state machine)
# ---------------------------------------------------------------------------

class FrameParser:
    """
    Byte-by-byte state-machine parser for Tech RS frames.

    feed() returns a dict on a complete frame:
        {"address": int, "readings": [(cmd_int, raw_int), ...], "crc_ok": bool}
    or None if the frame is not yet complete.

    No value decoding is performed — all values are raw 16-bit integers.
    """

    def __init__(self):
        self._state = _WAIT_MAGIC_HI
        self._reset_frame()

    def _reset_frame(self):
        self._address     = 0
        self._words       = [FRAME_MAGIC]
        self._current_cmd = 0
        self._current_hi  = 0
        self._readings    = []   # list of (cmd, raw_value)
        self._byte_count  = 0

    def _reset(self):
        self._state = _WAIT_MAGIC_HI
        self._reset_frame()

    def feed(self, byte):
        self._byte_count += 1
        if self._byte_count > MAX_FRAME_SIZE:
            self._reset()
            return None

        s = self._state

        if s == _WAIT_MAGIC_HI:
            if byte == FRAME_MAGIC_HI:
                self._state = _WAIT_MAGIC_LO
                self._byte_count = 1
            return None

        if s == _WAIT_MAGIC_LO:
            if byte == FRAME_MAGIC_LO:
                self._reset_frame()
                self._byte_count = 2
                self._state = _WAIT_ADDR_HI
            elif byte == FRAME_MAGIC_HI:
                pass  # could be start of new magic
            else:
                self._state = _WAIT_MAGIC_HI
            return None

        if s == _WAIT_ADDR_HI:
            self._current_hi = byte
            self._state = _WAIT_ADDR_LO
            return None

        if s == _WAIT_ADDR_LO:
            self._address = (self._current_hi << 8) | byte
            self._words.append(self._address)
            self._state = _WAIT_CMD_HI
            return None

        if s == _WAIT_CMD_HI:
            self._current_hi = byte
            self._state = _WAIT_CMD_LO
            return None

        if s == _WAIT_CMD_LO:
            cmd = (self._current_hi << 8) | byte
            self._current_cmd = cmd
            if cmd == CMD_CRC:
                self._state = _WAIT_CRC_HI
            else:
                self._words.append(cmd)
                self._state = _WAIT_VAL_HI
            return None

        if s == _WAIT_VAL_HI:
            self._current_hi = byte
            self._state = _WAIT_VAL_LO
            return None

        if s == _WAIT_VAL_LO:
            val = (self._current_hi << 8) | byte
            self._words.append(val)
            self._readings.append((self._current_cmd, val))
            self._state = _WAIT_CMD_HI
            return None

        if s == _WAIT_CRC_HI:
            self._current_hi = byte
            self._state = _WAIT_CRC_LO
            return None

        if s == _WAIT_CRC_LO:
            received_crc = (self._current_hi << 8) | byte
            expected_crc = compute_crc(self._words)
            crc_ok = (received_crc == expected_crc)

            frame = {
                "address":  self._address,
                "readings": list(self._readings),  # [(cmd, raw_int), ...]
                "crc_ok":   crc_ok,
            }

            self._reset()
            return frame

        self._reset()
        return None
