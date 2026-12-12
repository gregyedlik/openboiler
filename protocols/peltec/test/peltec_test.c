// Host test for the frame codec: cc -Wall -Wextra -Werror -I../main peltec_test.c ../main/peltec.c -o /tmp/peltec_test
// The frames are synthetic, built from the two published protocol descriptions. No
// capture from a PelTec exists yet, so they prove the code follows those descriptions,
// not that a PelTec speaks this way.
#include <assert.h>
#include <stdio.h>
#include <string.h>

#include "peltec.h"

static const uint8_t POLL[] = { 0xBB, 0x80, 0x71, 0x03, 0x7C, 0xC2, 0x7E, 0x83, 0x0B, 0x00, 0x05, 0xCC, 0x68, 0xEE };
static const uint8_t EMPTY_REPLY[] = { 0xBB, 0x71, 0x80, 0x05, 0x71, 0x82, 0x66, 0x25, 0x0B, 0x00, 0x05, 0x1F, 0x39, 0xCD, 0x1F, 0xEE };
static const uint8_t ACK[] = { 0xBB, 0x71, 0x80, 0x05, 0xC1, 0xAB, 0x06, 0x18, 0x0A, 0x00, 0x05, 0x1F, 0x39, 0xCC, 0x27, 0xEE };
static const uint8_t DATA[] = { 0xBB, 0x80, 0x71, 0x11, 0xB5, 0xAC, 0xA7, 0x43, 0x0A, 0x00, 0x06, 0x7B, 0x22, 0x42, 0x5F,
                                0x54, 0x6B, 0x31, 0x22, 0x3A, 0x36, 0x35, 0x2E, 0x33, 0x7D, 0xCD, 0x2B, 0xEE };

static peltec_result_t feed(peltec_parser_t *parser, const uint8_t *bytes, size_t size, peltec_frame_t *frame)
{
    peltec_result_t result = PELTEC_NONE;
    for (size_t i = 0; i < size; i++) {
        result = peltec_feed(parser, bytes[i], frame);
        assert(result == PELTEC_NONE || i == size - 1);
    }
    return result;
}

int main(void)
{
    peltec_parser_t parser = {0};
    peltec_frame_t frame;
    uint8_t out[600];

    assert(feed(&parser, POLL, sizeof(POLL), &frame) == PELTEC_FRAME);
    assert(frame.from == 0x80 && frame.to == 0x71 && frame.type == PELTEC_POLL && frame.seq == 0x0500 && frame.size == 0);

    assert(feed(&parser, DATA, sizeof(DATA), &frame) == PELTEC_FRAME);
    assert(frame.type == PELTEC_DATA && frame.seq == 0x0600 && frame.length == 0x11 && frame.size == 14);
    assert(memcmp(frame.payload, "{\"B_Tk1\":65.3}", 14) == 0);

    // A box reply carries two status bytes before its text.
    assert(feed(&parser, EMPTY_REPLY, sizeof(EMPTY_REPLY), &frame) == PELTEC_FRAME);
    assert(frame.from == 0x71 && frame.to == 0x80 && frame.seq == 0x0500 && frame.size == 0);

    assert(peltec_reply(out, sizeof(out), PELTEC_POLL, 0x0500, "") == sizeof(EMPTY_REPLY));
    assert(memcmp(out, EMPTY_REPLY, sizeof(EMPTY_REPLY)) == 0);
    assert(peltec_reply(out, sizeof(out), PELTEC_DATA, 0x0500, "") == sizeof(ACK));
    assert(memcmp(out, ACK, sizeof(ACK)) == 0);
    // The generic builder makes the controller's frames too.
    assert(peltec_frame(out, sizeof(out), 0x80, 0x71, PELTEC_POLL, 0x0500, false, "") == sizeof(POLL));
    assert(memcmp(out, POLL, sizeof(POLL)) == 0);
    assert(peltec_frame(out, sizeof(out), 0x80, 0x71, PELTEC_DATA, 0x0600, false, "{\"B_Tk1\":65.3}") == sizeof(DATA));
    assert(memcmp(out, DATA, sizeof(DATA)) == 0);

    // A reply with text survives its own parser, including a sequence number and CRC
    // that need escaping (0xBBEE holds two reserved bytes).
    size_t size = peltec_reply(out, sizeof(out), PELTEC_POLL, 0xBBEE, "{\"REFRESH\":0}");
    assert(size > 0 && feed(&parser, out, size, &frame) == PELTEC_FRAME);
    assert(frame.seq == 0xBBEE && frame.size == 13 && memcmp(frame.payload, "{\"REFRESH\":0}", 13) == 0);
    for (size_t i = 1; i + 1 < size; i++) assert(out[i] != 0xBB && out[i] != 0xEE);

    // One wrong bit anywhere is a bad frame, and the parser recovers on the next one.
    for (size_t i = 1; i < sizeof(DATA); i++) {
        uint8_t broken[sizeof(DATA)];
        memcpy(broken, DATA, sizeof(DATA));
        broken[i] ^= 0x04;
        peltec_result_t result = PELTEC_NONE;
        for (size_t k = 0; k < sizeof(broken); k++) {
            peltec_result_t step = peltec_feed(&parser, broken[k], &frame);
            if (step != PELTEC_NONE) result = step;
        }
        assert(result != PELTEC_FRAME);
        assert(feed(&parser, POLL, sizeof(POLL), &frame) == PELTEC_FRAME);
    }

    // A frame cut off by the next one is reported bad and the next one is still read.
    assert(feed(&parser, DATA, 9, &frame) == PELTEC_NONE);
    assert(peltec_feed(&parser, POLL[0], &frame) == PELTEC_BAD);
    assert(feed(&parser, POLL + 1, sizeof(POLL) - 1, &frame) == PELTEC_FRAME);

    // Noise between frames is ignored; an oversized frame is dropped.
    assert(peltec_feed(&parser, 0x42, &frame) == PELTEC_NONE);
    assert(peltec_feed(&parser, 0xBB, &frame) == PELTEC_NONE);
    peltec_result_t result = PELTEC_NONE;
    for (int i = 0; i < 400 && result == PELTEC_NONE; i++) result = peltec_feed(&parser, 0x11, &frame);
    assert(result == PELTEC_BAD);
    assert(peltec_reply(out, 8, PELTEC_POLL, 1, "") == 0);

    // Frames recorded on the PelTec 24 (v2.87d_30) on 8 December 2026: the controller's
    // poll of the WiFi-box address, and its exchange with its own board, which has no
    // LEN and CRC32 and is not an error.
    static const uint8_t REAL_POLL[] = { 0xBB, 0x80, 0x71, 0x03, 0xF3, 0x36, 0x14, 0xF3, 0x0B, 0x00, 0x00, 0xCD, 0x58, 0xEE };
    static const uint8_t BOARD_REQUEST[] = { 0xBB, 0x80, 0x00, 0x05, 0x00, 0xCC, 0x0E, 0xEE };
    static const uint8_t BOARD_REPLY[] = { 0xBB, 0x00, 0x80, 0x04, 0x82, 0x04, 0x5B, 0x00, 0x5B, 0x05, 0x51, 0x0F,
                                           0xFC, 0x06, 0x34, 0x00, 0x00, 0x0F, 0xFD, 0x08, 0xFC, 0xCD, 0x18, 0xEE };
    assert(feed(&parser, REAL_POLL, sizeof(REAL_POLL), &frame) == PELTEC_FRAME);
    assert(frame.from == PELTEC_CONTROLLER && frame.to == PELTEC_WIFI_BOX && frame.type == PELTEC_POLL);
    assert(frame.seq == 0 && frame.size == 0);
    // Sequence numbers are low byte first: the controller's second poll carried 01 00.
    static const uint8_t SECOND_POLL_SEQ[] = { 0x0B, 0x01, 0x00 };
    size = peltec_frame(out, sizeof(out), PELTEC_CONTROLLER, PELTEC_WIFI_BOX, PELTEC_POLL, 1, false, "");
    assert(size > 10 && memcmp(out + 8, SECOND_POLL_SEQ, 3) == 0);
    assert(feed(&parser, out, size, &frame) == PELTEC_FRAME && frame.seq == 1);
    assert(feed(&parser, BOARD_REQUEST, sizeof(BOARD_REQUEST), &frame) == PELTEC_LOCAL);
    assert(feed(&parser, BOARD_REPLY, sizeof(BOARD_REPLY), &frame) == PELTEC_LOCAL);
    uint8_t damaged[sizeof(BOARD_REPLY)];
    memcpy(damaged, BOARD_REPLY, sizeof(damaged));
    damaged[6] ^= 0x01;
    result = PELTEC_NONE;
    for (size_t i = 0; i < sizeof(damaged) && result == PELTEC_NONE; i++) result = peltec_feed(&parser, damaged[i], &frame);
    assert(result == PELTEC_BAD);
    assert(feed(&parser, REAL_POLL, sizeof(REAL_POLL), &frame) == PELTEC_FRAME);

    puts("peltec codec: ok");
    return 0;
}
