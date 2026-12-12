"""Host tests. Run python3 -m unittest from this directory."""
import asyncio
import unittest

import display
import preview
from probes import probe_ids, read_cycle


class Bus:
    def __init__(self, readings):
        self.readings = readings
        self.conversions = 0

    def scan(self):
        return list(reversed(self.readings))

    def convert_temp(self):
        self.conversions += 1

    def read_temp(self, rom):
        value = self.readings[bytes(rom)].pop(0)
        if isinstance(value, Exception):
            raise value
        return value


async def sleep(ms):
    assert ms == 750


class Monitor(unittest.TestCase):
    def setUp(self):
        self.roms = [bytes([40, i, 0, 0, 0, 0, 0, 0]) for i in range(3)]
        self.config = [dict(c, rom_hex=r.hex()) for c, r in zip(preview.CONFIG['SENSORS'], self.roms)]

    def read(self, bus):
        return asyncio.run(read_cycle(bus, probe_ids(self.config), sleep, lambda: None))

    def test_positions_survive_missing_and_reconnected_probe(self):
        a,b,c = self.roms
        bus = Bus({a:[73.8,73], c:[34.2,35]})
        self.assertEqual(self.read(bus), [74,None,34])
        bus.readings[b] = [62]
        self.assertEqual(self.read(bus), [73,62,35])
        self.assertEqual(probe_ids(preview.CONFIG['SENSORS']), ['']*3)

    def test_retries_only_bad_probes(self):
        a,b,c = self.roms
        bus = Bus({a:[85, OSError(), 70], b:[-1,111,None], c:[0]})
        self.assertEqual(self.read(bus), [70,None,0])
        self.assertEqual(bus.conversions, 3)

    def test_bad_ids(self):
        for bad in ['bad', self.roms[0].hex(), 'zz'*8]:
            self.config[1]['rom_hex'] = bad
            with self.assertRaises(ValueError):
                probe_ids(self.config)

    def test_screen_updates_and_colors(self):
        canvas = preview.Canvas()
        screen = display.BufferScreen(canvas)
        screen.render([39,65,66])
        self.assertEqual({cmd[-1] for cmd in canvas.commands if cmd[2]<100},
                         {'#00beff','#ffff00','#ff0000'})
        canvas.commands.clear()
        screen.render([39,65,66])
        self.assertEqual(canvas.commands, [])
        screen.render([39,None,66])
        self.assertEqual(len([c for c in canvas.commands if c[2]<100]),2)
        for x,y,w,h,color in canvas.commands:
            self.assertTrue(0 <= x < x+w <= 170 and 106 <= y < y+h <= 212)

    def test_web_preview_matches_driver(self):
        self.assertEqual(preview.generate(),
                         (preview.SERVER / 'landing' / 'buffer-screen.js').read_text())
