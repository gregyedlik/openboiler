// Frame references: Győrvári Gábor (@scr34m) and Robert Barbirič (@RobertBarbo).
// https://github.com/scr34m/centrometal-reverse-engineering
// https://github.com/RobertBarbo/Centrometal_Biotec_L
//
// Centrometal controller bus, as described for the Cm Pelet-set and the BioTec-L and
// confirmed on a PelTec 24 (v2.87d_30) in December 2026. 57,600 baud 8N1 on an RS-485
// pair. A frame is
//
//   BB  from to  LEN  CRC32 (4, low byte first)  type  ...  CC|CD  check  EE
//
// LEN counts the bytes from `type` up to the trailer and CRC32 (the zlib one) covers
// exactly those. Inside the frame BB, CC, CD, EE and AA are sent as AA 00 .. AA 04. The
// trailer is a CRC-8 (polynomial 07) over every byte sent before it, BB included: CD
// carries its top bit, the next byte the other seven.
//
// 80 71 is the controller talking to the WiFi-box, 71 80 the box answering. The
// controller sends type 0A (a JSON text to acknowledge) and type 0B (a poll to answer);
// both carry a two-byte sequence number (low byte first) after the type, and a reply
// repeats it followed by two status bytes. Once a box answers, the controller also sends
// type 0C about 19 times a second, a short status text in braces that needs no reply.
#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#define PELTEC_CONTROLLER 0x80
#define PELTEC_WIFI_BOX 0x71
#define PELTEC_DATA 0x0A
#define PELTEC_POLL 0x0B
#define PELTEC_MAX_FRAME 262  // two addresses, LEN, CRC32 and up to 255 counted bytes

typedef struct {
    uint8_t bytes[PELTEC_MAX_FRAME];
    size_t used;
    uint8_t check, marker, state;
} peltec_parser_t;

typedef struct {
    uint8_t from, to, type;
    uint16_t seq;            // only meaningful on the WiFi-box address
    uint8_t length;          // LEN as sent
    const uint8_t *payload;  // after type and sequence (and status bytes in a box reply)
    size_t size;
} peltec_frame_t;

typedef enum { PELTEC_NONE, PELTEC_FRAME, PELTEC_LOCAL, PELTEC_BAD } peltec_result_t;

// Feed one received byte. PELTEC_FRAME: `frame` holds a frame whose both checksums match;
// its payload points into the parser and is valid until the next call. PELTEC_LOCAL: a
// frame with a correct trailer that has no LEN and CRC32. That is how the controller and
// its own boards talk (BB from to command ... CC|CD check EE), about 125 frames a second
// on a PelTec 24. PELTEC_BAD: a frame was cut off or its trailer is wrong.
peltec_result_t peltec_feed(peltec_parser_t *parser, uint8_t byte, peltec_frame_t *frame);

// Builds any frame. `status` adds the two status bytes a box reply carries.
size_t peltec_frame(uint8_t *out, size_t capacity, uint8_t from, uint8_t to, uint8_t type, uint16_t seq,
                    bool status, const char *text);

// Builds the box's reply to a frame of `type` and `seq`: an acknowledgement or an empty
// poll reply when `text` is empty, otherwise a poll reply carrying `text`. The CRC-32
// covers the reply's own bytes; the PelTec 24 accepts that. Returns the number of bytes
// to send, or 0 when it does not fit.
size_t peltec_reply(uint8_t *out, size_t capacity, uint8_t type, uint16_t seq, const char *text);
