import unittest
from protocol import FrameParser, ACK_FRAME, FRAME_MAGIC, CMD_CRC, compute_crc

class FrameTest(unittest.TestCase):
    def test_decodes_and_recovers_after_corrupt_crc(self):
        words = [FRAME_MAGIC, 0, 0x157d, 623, 0x157c, 0]
        packet = b''.join(word.to_bytes(2, 'big') for word in words + [CMD_CRC,compute_crc(words)])
        parser = FrameParser()
        reports = [report for byte in b'noise' + packet[:-1] + bytes([packet[-1] ^ 1]) + packet
                   if (report := parser.feed(byte)) is not None]
        self.assertEqual([report['crc_ok'] for report in reports], [False, True])
        self.assertEqual(reports[-1]['readings'], [(0x157d,623),(0x157c,0)])
        self.assertEqual(len(ACK_FRAME),8)

if __name__ == '__main__':
    unittest.main()
