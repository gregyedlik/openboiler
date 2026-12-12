import time


BLACK = 0x0000
WHITE = 0xFFFF
RED = 0xF800
YELLOW = 0xFFE0
BLUE = 0x05FF
GRAY = 0x8410
DIVIDER = 0x18C3

_SWRESET = 0x01
_SLPOUT = 0x11
_NORON = 0x13
_INVOFF = 0x20
_INVON = 0x21
_DISPON = 0x29
_CASET = 0x2A
_RASET = 0x2B
_RAMWR = 0x2C
_MADCTL = 0x36
_COLMOD = 0x3A

_MADCTL_MY = 0x80
_MADCTL_MX = 0x40
_MADCTL_MV = 0x20
_MADCTL_BGR = 0x08

_SEGMENTS = {
    "-": "g",
    "0": "abcdef",
    "1": "bc",
    "2": "abdeg",
    "3": "abcdg",
    "4": "bcfg",
    "5": "acdfg",
    "6": "acdefg",
    "7": "abc",
    "8": "abcdefg",
    "9": "abcdfg",
}


class ST7789:
    def __init__(
        self,
        spi,
        cs,
        dc,
        rst,
        width,
        height,
        x_offset=0,
        y_offset=0,
        rotation=0,
        invert=True,
        bgr=False,
    ):
        self.spi = spi
        self.cs = cs
        self.dc = dc
        self.rst = rst
        self.base_width = width
        self.base_height = height
        self.width = width
        self.height = height
        self.x_offset = x_offset
        self.y_offset = y_offset
        self.rotation = rotation % 4
        self.invert = invert
        self.bgr = bgr
        self._xstart = x_offset
        self._ystart = y_offset

    def _write(self, command=None, data=None):
        self.cs.off()
        if command is not None:
            self.dc.off()
            self.spi.write(bytes([command]))
        if data:
            self.dc.on()
            self.spi.write(data)
        self.cs.on()

    def reset(self):
        if self.rst is None:
            return
        self.cs.on()
        self.rst.on()
        time.sleep_ms(50)
        self.rst.off()
        time.sleep_ms(50)
        self.rst.on()
        time.sleep_ms(150)

    def init(self):
        self.reset()
        self._write(_SWRESET)
        time.sleep_ms(150)
        self._write(_SLPOUT)
        time.sleep_ms(120)
        self._write(_COLMOD, b"\x55")
        time.sleep_ms(10)
        self.set_rotation(self.rotation)
        self._write(_INVON if self.invert else _INVOFF)
        self._write(_NORON)
        time.sleep_ms(10)
        self._write(_DISPON)
        time.sleep_ms(120)
        self.fill(BLACK)

    def set_rotation(self, rotation):
        rotation %= 4
        color_order = _MADCTL_BGR if self.bgr else 0x00

        if rotation == 0:
            madctl = _MADCTL_MX | _MADCTL_MY | color_order
            self.width = self.base_width
            self.height = self.base_height
            self._xstart = self.x_offset
            self._ystart = self.y_offset
        elif rotation == 1:
            madctl = _MADCTL_MY | _MADCTL_MV | color_order
            self.width = self.base_height
            self.height = self.base_width
            self._xstart = self.y_offset
            self._ystart = self.x_offset
        elif rotation == 2:
            madctl = color_order
            self.width = self.base_width
            self.height = self.base_height
            self._xstart = self.x_offset
            self._ystart = self.y_offset
        else:
            madctl = _MADCTL_MX | _MADCTL_MV | color_order
            self.width = self.base_height
            self.height = self.base_width
            self._xstart = self.y_offset
            self._ystart = self.x_offset

        self.rotation = rotation
        self._write(_MADCTL, bytes([madctl]))

    def _set_window(self, x0, y0, x1, y1):
        x0 += self._xstart
        x1 += self._xstart
        y0 += self._ystart
        y1 += self._ystart
        self._write(_CASET, bytes([
            (x0 >> 8) & 0xFF, x0 & 0xFF,
            (x1 >> 8) & 0xFF, x1 & 0xFF,
        ]))
        self._write(_RASET, bytes([
            (y0 >> 8) & 0xFF, y0 & 0xFF,
            (y1 >> 8) & 0xFF, y1 & 0xFF,
        ]))
        self._write(_RAMWR)

    def fill(self, color):
        self.fill_rect(0, 0, self.width, self.height, color)

    def fill_rect(self, x, y, width, height, color):
        if width <= 0 or height <= 0:
            return
        if x >= self.width or y >= self.height:
            return
        if x < 0:
            width += x
            x = 0
        if y < 0:
            height += y
            y = 0
        if width <= 0 or height <= 0:
            return

        x1 = min(self.width, x + width) - 1
        y1 = min(self.height, y + height) - 1
        self._set_window(x, y, x1, y1)

        hi = (color >> 8) & 0xFF
        lo = color & 0xFF
        pixels = (x1 - x + 1) * (y1 - y + 1)
        chunk_pixels = 256
        chunk = bytearray(chunk_pixels * 2)
        for idx in range(0, len(chunk), 2):
            chunk[idx] = hi
            chunk[idx + 1] = lo

        self.cs.off()
        self.dc.on()
        while pixels:
            count = chunk_pixels if pixels > chunk_pixels else pixels
            self.spi.write(memoryview(chunk)[: count * 2])
            pixels -= count
        self.cs.on()


def _draw_segment_char(display, char, x, y, width, height, color):
    segments = _SEGMENTS.get(char, "g")
    thickness = max(6, min(width, height) // 8)
    inset = max(2, thickness // 2)

    top_y = y
    mid_y = y + ((height - thickness) // 2)
    bottom_y = y + height - thickness

    left_x = x + inset
    right_x = x + width - thickness - inset
    horiz_x = x + thickness + inset
    horiz_w = width - (2 * (thickness + inset))
    if horiz_w < thickness:
        horiz_w = thickness

    upper_y = top_y + thickness
    lower_y = mid_y + thickness
    upper_h = mid_y - upper_y
    lower_h = bottom_y - lower_y
    if upper_h < thickness:
        upper_h = thickness
    if lower_h < thickness:
        lower_h = thickness

    if "a" in segments:
        display.fill_rect(horiz_x, top_y, horiz_w, thickness, color)
    if "g" in segments:
        display.fill_rect(horiz_x, mid_y, horiz_w, thickness, color)
    if "d" in segments:
        display.fill_rect(horiz_x, bottom_y, horiz_w, thickness, color)
    if "f" in segments:
        display.fill_rect(left_x, upper_y, thickness, upper_h, color)
    if "b" in segments:
        display.fill_rect(right_x, upper_y, thickness, upper_h, color)
    if "e" in segments:
        display.fill_rect(left_x, lower_y, thickness, lower_h, color)
    if "c" in segments:
        display.fill_rect(right_x, lower_y, thickness, lower_h, color)


def _temp_color(value, blue_max, yellow_max):
    if value is None:
        return GRAY
    if value > yellow_max:
        return RED
    if value > blue_max:
        return YELLOW
    return BLUE


class BufferScreen:
    def __init__(self, display, blue_max=39, yellow_max=65):
        self.display = display
        self.blue_max = blue_max
        self.yellow_max = yellow_max
        self._last_values = None

    def render(self, values):
        values = tuple(values)
        line_height = self.display.height // 3

        if self._last_values is None:
            self.display.fill(BLACK)
            dirty = range(len(values))
        else:
            dirty = [
                idx for idx, value in enumerate(values)
                if idx >= len(self._last_values) or self._last_values[idx] != value
            ]
            if not dirty:
                return

        for idx in dirty:
            value = values[idx]
            top = idx * line_height
            self.display.fill_rect(0, top, self.display.width, line_height, BLACK)
            if idx:
                self.display.fill_rect(12, top, self.display.width - 24, 2, DIVIDER)

            text = "--" if value is None else str(int(value))
            color = _temp_color(value, self.blue_max, self.yellow_max)
            self._draw_line(text, top, line_height, color)

        self._last_values = values

    def _draw_line(self, text, top, height, color):
        margin_x = 8
        margin_y = 8
        count = len(text)
        if count <= 0:
            return

        available_w = self.display.width - (margin_x * 2)
        available_h = height - (margin_y * 2)
        gap = max(6, available_h // 14)
        char_w = (available_w - (gap * max(0, count - 1))) // count
        char_h = available_h
        max_char_w = int(char_h * 0.8)
        if char_w > max_char_w:
            char_w = max_char_w

        total_w = (count * char_w) + (gap * max(0, count - 1))
        x = (self.display.width - total_w) // 2
        y = top + margin_y

        for idx, char in enumerate(text):
            _draw_segment_char(
                self.display,
                char,
                x + (idx * (char_w + gap)),
                y,
                char_w,
                char_h,
                color,
            )
