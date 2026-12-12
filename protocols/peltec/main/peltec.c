#include "peltec.h"

#include <string.h>

enum { IDLE, BODY, ESCAPED, CHECK, END };
static const uint8_t ESCAPES[] = { 0xBB, 0xCC, 0xCD, 0xEE, 0xAA };

static uint8_t crc8(uint8_t crc, uint8_t byte)
{
    crc ^= byte;
    for (int bit = 0; bit < 8; bit++) crc = crc & 0x80 ? (uint8_t)(crc << 1) ^ 0x07 : (uint8_t)(crc << 1);
    return crc;
}

static uint32_t crc32(uint32_t crc, uint8_t byte)
{
    crc ^= byte;
    for (int bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >> 1) ^ 0xEDB88320u : crc >> 1;
    return crc;
}

static bool complete(const peltec_parser_t *parser, peltec_frame_t *frame)
{
    const uint8_t *b = parser->bytes;
    if (parser->used < 8 || b[2] < 1 || parser->used != 7u + b[2]) return false;
    uint32_t crc = 0xFFFFFFFFu;
    for (size_t i = 7; i < parser->used; i++) crc = crc32(crc, b[i]);
    crc = ~crc;
    if (b[3] != (crc & 0xFF) || b[4] != ((crc >> 8) & 0xFF) || b[5] != ((crc >> 16) & 0xFF) || b[6] != (crc >> 24)) return false;

    memset(frame, 0, sizeof(*frame));
    frame->from = b[0];
    frame->to = b[1];
    frame->length = b[2];
    frame->type = b[7];
    // A box reply has two status bytes between the sequence number and the text.
    size_t header = b[0] == PELTEC_WIFI_BOX ? 5 : 3;
    if (b[2] >= header) {
        frame->seq = (uint16_t)(b[8] | b[9] << 8);
        frame->payload = b + 7 + header;
        frame->size = b[2] - header;
    } else {
        frame->payload = b + 8;
        frame->size = b[2] - 1u;
    }
    return true;
}

peltec_result_t peltec_feed(peltec_parser_t *parser, uint8_t byte, peltec_frame_t *frame)
{
    if (byte == 0xBB) {  // Never sent inside a frame, so it always starts one.
        peltec_result_t cut = parser->state == IDLE ? PELTEC_NONE : PELTEC_BAD;
        parser->state = BODY;
        parser->used = 0;
        parser->check = crc8(0, byte);
        return cut;
    }
    switch (parser->state) {
    case BODY:
        if (byte == 0xCC || byte == 0xCD) {
            parser->marker = byte;
            parser->state = CHECK;
            return PELTEC_NONE;
        }
        if (byte == 0xEE) goto bad;  // ended without its checksum
        parser->check = crc8(parser->check, byte);
        if (byte == 0xAA) {
            parser->state = ESCAPED;
            return PELTEC_NONE;
        }
        break;
    case ESCAPED:
        parser->check = crc8(parser->check, byte);
        if (byte >= sizeof(ESCAPES)) goto bad;
        byte = ESCAPES[byte];
        parser->state = BODY;
        break;
    case CHECK:
        if (byte != (parser->check & 0x7F) || (parser->marker == 0xCD) != ((parser->check & 0x80) != 0)) goto bad;
        parser->state = END;
        return PELTEC_NONE;
    case END:
        parser->state = IDLE;
        if (byte != 0xEE) return PELTEC_BAD;
        return complete(parser, frame) ? PELTEC_FRAME : PELTEC_LOCAL;
    default:
        return PELTEC_NONE;
    }
    if (parser->used == sizeof(parser->bytes)) goto bad;
    parser->bytes[parser->used++] = byte;
    return PELTEC_NONE;
bad:
    parser->state = IDLE;
    return PELTEC_BAD;
}

size_t peltec_reply(uint8_t *out, size_t capacity, uint8_t type, uint16_t seq, const char *text)
{
    return peltec_frame(out, capacity, PELTEC_WIFI_BOX, PELTEC_CONTROLLER, type, seq, true, text);
}

size_t peltec_frame(uint8_t *out, size_t capacity, uint8_t from, uint8_t to, uint8_t type, uint16_t seq,
                    bool status, const char *text)
{
    size_t size = strlen(text), header = status ? 5 : 3;
    if (size > 250) return 0;
    uint8_t inner[7 + 5 + 250] = { from, to, (uint8_t)(header + size) };
    uint8_t *counted = inner + 7;
    counted[0] = type;
    counted[1] = (uint8_t)seq;
    counted[2] = (uint8_t)(seq >> 8);
    if (status) {
        counted[3] = 0x1F;  // "internet status" and "wifi signal", as the published
        counted[4] = 0x39;  // BioTec-L replacement sends them
    }
    memcpy(counted + header, text, size);
    size += header;

    uint32_t crc = 0xFFFFFFFFu;
    for (size_t i = 0; i < size; i++) crc = crc32(crc, counted[i]);
    crc = ~crc;
    for (int i = 0; i < 4; i++) inner[3 + i] = (uint8_t)(crc >> (8 * i));

    size_t used = 0;
    uint8_t check = crc8(0, 0xBB);
    if (capacity < 4) return 0;
    out[used++] = 0xBB;
    for (size_t i = 0; i < 7 + size; i++) {
        size_t code = 0;
        while (code < sizeof(ESCAPES) && ESCAPES[code] != inner[i]) code++;
        if (used + 5 > capacity) return 0;
        if (code < sizeof(ESCAPES)) {
            out[used++] = 0xAA;
            out[used++] = (uint8_t)code;
            check = crc8(crc8(check, 0xAA), (uint8_t)code);
        } else {
            out[used++] = inner[i];
            check = crc8(check, inner[i]);
        }
    }
    out[used++] = check & 0x80 ? 0xCD : 0xCC;
    out[used++] = check & 0x7F;
    out[used++] = 0xEE;
    return used;
}
