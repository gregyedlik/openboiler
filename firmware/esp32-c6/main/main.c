#include <stdbool.h>
#include <stdint.h>
#include <stdatomic.h>
#include <stdio.h>
#include <string.h>
#include <time.h>

#include "cJSON.h"
#include "driver/gpio.h"
#include "driver/uart.h"
#include "esp_event.h"
#include "esp_log.h"
#include "mqtt_client.h"
#include "esp_netif.h"
#include "esp_system.h"
#include "esp_timer.h"
#include "esp_wifi.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "freertos/task.h"
#include "nvs_flash.h"
#include "sdkconfig.h"
#if CONFIG_CM_ROLE_PELTEC
#include "peltec.h"
#endif

#define UART_PORT UART_NUM_1

#include "local_config.h"
static const char *TAG = "OpenBoiler";
#if CONFIG_CM_ROLE_ONYX
#define MQTT_CLIENT "openboiler-onyx"
#define CONFIG_CM_MQTT_PREFIX "defro/onyx"
#else
#define MQTT_CLIENT "openboiler-peltec"
#define CONFIG_CM_MQTT_PREFIX "defro/peltec"
#endif
static esp_mqtt_client_handle_t mqtt;
static atomic_bool mqtt_up;
static void mqtt_event(void *unused, esp_event_base_t base, int32_t id, void *data)
{
    if (id == MQTT_EVENT_CONNECTED) atomic_store(&mqtt_up, true);
    else if (id == MQTT_EVENT_DISCONNECTED) atomic_store(&mqtt_up, false);
}
#if CONFIG_CM_ROLE_ONYX
// Tiemme "4Heat" serial link, 9600 8N1: 0x08, a six-character datapoint, twelve data
// characters, 0x0D. "I" asks for a read-only datapoint and the board answers with "J".
// "A" asks for the current value of a setting and the board answers with "B"; a "B"
// frame sent to the board would change that setting, and this firmware never builds one.
// ask() is the only code that transmits.
#define POWER_SETTING "A20364"
#define LISTEN_MS 15000
#define REPLY_MS 1500
#define GAP_MS 300
#define CYCLE_WAIT_MS 25000
#define QUIET_CYCLES 3
#define BACKOFF_MS 120000
#define FAST_MS 1000

#include "onyx-queries.h"
#define QUERY_COUNT (sizeof(QUERIES) / sizeof(QUERIES[0]))

// Latest numeric reply per datapoint and the cycle that produced it. Flag datapoints use
// all twelve digits, so the value is 64-bit.
static long long values[QUERY_COUNT];
static unsigned answered[QUERY_COUNT];

// One retained message per datapoint answered in this cycle: defro/onyx/_30017 = "36".
static void publish_cycle(unsigned cycle)
{
    if (!atomic_load(&mqtt_up)) return;
    char topic[48], payload[16];
    for (size_t i = 0; i < QUERY_COUNT; i++) {
        if (answered[i] != cycle) continue;
        snprintf(topic, sizeof(topic), CONFIG_CM_MQTT_PREFIX "/_%s", QUERIES[i] + 1);
        int size = snprintf(payload, sizeof(payload), "%lld", values[i]);
        esp_mqtt_client_publish(mqtt, topic, payload, size, 0, 1);
    }
}
// Publishes one datapoint at once, outside the cycle: defro/onyx/_40007 = "100".
static void publish_now(size_t i)
{
    if (!atomic_load(&mqtt_up)) return;
    char topic[48], payload[16];
    snprintf(topic, sizeof(topic), CONFIG_CM_MQTT_PREFIX "/_%s", QUERIES[i] + 1);
    int size = snprintf(payload, sizeof(payload), "%lld", values[i]);
    esp_mqtt_client_publish(mqtt, topic, payload, size, 0, 1);
}

// Waits while discarding anything the line carries outside a reply.
static void idle(unsigned ms)
{
    int64_t deadline = esp_timer_get_time() + (int64_t)ms * 1000;
    uint8_t bytes[64];
    while (esp_timer_get_time() < deadline) uart_read_bytes(UART_PORT, bytes, sizeof(bytes), pdMS_TO_TICKS(100));
}

static bool ask(size_t index, unsigned cycle)
{
    const char *id = QUERIES[index];
    // Only read-only datapoints, plus the one setting that may be read.
    bool setting = strcmp(id, POWER_SETTING) == 0;
    if ((id[0] != 'I' && !setting) || strlen(id) != 6 || strspn(id + 1, "0123456789") != 5) return false;
    uint8_t frame[20], reply[64];
    frame[0] = 0x08;
    memcpy(frame + 1, id, 6);
    memset(frame + 7, '0', 12);
    frame[19] = 0x0D;
    uart_write_bytes(UART_PORT, frame, sizeof(frame));
    uart_wait_tx_done(UART_PORT, pdMS_TO_TICKS(200));

    size_t used = 0;
    bool complete = false;
    int64_t deadline = esp_timer_get_time() + (int64_t)REPLY_MS * 1000;
    while (!complete && used < sizeof(reply) && esp_timer_get_time() < deadline) {
        if (uart_read_bytes(UART_PORT, reply + used, 1, pdMS_TO_TICKS(20)) != 1) continue;
        complete = reply[used++] == 0x0D;
    }
    // The frame is the last twenty bytes; the first reply after power-up had a stray
    // zero byte in front of it.
    size_t start = used >= sizeof(frame) ? used - sizeof(frame) : 0;
    bool framed = complete && used >= sizeof(frame) && reply[start] == 0x08;
    for (size_t i = start + 1; framed && i < start + 19; i++) framed = reply[i] >= 0x20 && reply[i] < 0x7f;
    // An echo of the query, or a reply to a different datapoint, is not an answer.
    if (!framed || reply[start + 1] != (setting ? 'B' : 'J') || memcmp(reply + start + 2, id + 1, 5) != 0) return false;

    long long value = 0;
    for (size_t i = start + 7; i < start + 19; i++) {
        if (reply[i] < '0' || reply[i] > '9') return true;  // answered, not a number
        value = value * 10 + (reply[i] - '0');
    }
    values[index] = value;
    answered[index] = cycle;
    return true;
}

static size_t query_index(const char *id)
{
    for (size_t i = 0; i < QUERY_COUNT; i++) if (strcmp(QUERIES[i], id) == 0) return i;
    return QUERY_COUNT;
}

// Between cycles the thermostat contact (40007) and the state (30001) are read about
// once a second and a change is published at once, so a short opening of the contact
// and the stove's reaction to it are timed to about a second.
static void watch_fast(unsigned ms, unsigned cycle)
{
    static const char *const FAST[] = { "I40007", "I30001" };
    int64_t deadline = esp_timer_get_time() + (int64_t)ms * 1000;
    while (esp_timer_get_time() < deadline) {
        for (size_t k = 0; k < sizeof(FAST) / sizeof(FAST[0]); k++) {
            size_t i = query_index(FAST[k]);
            if (i == QUERY_COUNT) continue;
            long long before = values[i];
            if (ask(i, cycle) && answered[i] == cycle && values[i] != before) publish_now(i);
            idle(GAP_MS);
        }
        idle(FAST_MS);
    }
}

static void receive_bus(void *unused)
{
    idle(LISTEN_MS);
    unsigned quiet = 0;
    for (unsigned cycle = 1;; cycle++) {
        size_t answers = 0;
        for (size_t i = 0; i < QUERY_COUNT; i++) {
            answers += ask(i, cycle);
            idle(GAP_MS);
        }
        publish_cycle(cycle);
        quiet = answers ? 0 : quiet + 1;
        // Nothing answers: transmit less often and keep listening.
        if (quiet >= QUIET_CYCLES) idle(BACKOFF_MS);
        else watch_fast(CYCLE_WAIT_MS, cycle);
        if (quiet >= QUIET_CYCLES) quiet = 0;
    }
}
#else
#define MODE_ANSWER 1   // acknowledge the controller's frames and answer its polls
#define MODE_ASK 2      // also ask for the readings and the counters in poll replies
#define MODE_MAX 3
#define FIRST_ASK_MS 10000
#define READINGS_MS 60000
#define COUNTERS_MS 600000
#define REPEAT_MS 60000
#define LINK_MS 30000

// Everything this firmware can transmit besides the bare acknowledgement and the empty
// poll reply. None of it changes the boiler: the controller's write commands (CMD, PWR,
// SCCMD) appear nowhere in this image. The identity is made up; a real box sends its own.
// The controller asks for it with {"wf_req":"?"} until it has one, and shows it as the
// Wifi ID and WiFi version on its information screen.
static const char ASK_READINGS[] = "{\"REFRESH\":0}";
static const char ASK_COUNTERS[] = "{\"RSTAT\":\"ALL\"}";
static const char BOX_ID[] = "{\"_MQTT_ID\":\"00000001\",\"_WIFI_VER\":\"v1.15\"}";

#if CONFIG_OB_PELTEC_REQUEST
static const uint8_t mode = MODE_ANSWER | MODE_ASK;
#elif CONFIG_OB_PELTEC_REPLY
static const uint8_t mode = MODE_ANSWER;
#else
static const uint8_t mode = 0;
#endif
static bool identity_asked;
static atomic_uint frames, bad_frames, polls, data_frames, other_frames, sent_frames, skipped;
static atomic_bool halted;

// Times measured on the line itself, from the falling edges of the receive pin, because
// the UART hands bytes over in batches. A pause of more than BURST_GAP_US starts a new
// burst: one frame, or a request together with a reply that follows it at once. Every
// frame ends with EE, whose last falling edge is five bit times before the frame's end.
#define BURST_GAP_US 300
#define LAST_EDGE_US 87
typedef struct {
    uint32_t count, shortest, longest;
    uint64_t sum;
} span_t;
static portMUX_TYPE edge_lock = portMUX_INITIALIZER_UNLOCKED;
static int64_t burst_start, last_fall;
// How long the controller waits after a WiFi-box poll nobody answered, after its poll of
// the absent address 82, and for its own board's reply; and how long after a frame for
// the box this firmware gets to look at it. `late`: the line had already moved on by then.
static span_t wait_span, absent_span, board_span, react_span;
static uint32_t late;
// When the frame now being handled ended on the line; 0 if the line has moved on since.
static int64_t frame_end;
// The controller stays silent for at least 15.4 ms after a frame for the box (measured
// over 477 polls). A reply has to be over before that, with a margin.
#define REPLY_BUDGET_US 14000
#define IDENTITY_MS 10000

static void add_span(span_t *span, int64_t us)
{
    uint32_t value = us < 0 ? 0 : us > UINT32_MAX ? UINT32_MAX : (uint32_t)us;
    if (!span->count || value < span->shortest) span->shortest = value;
    if (value > span->longest) span->longest = value;
    span->sum += value;
    span->count++;
}

// Whether a burst that lasted `us` from its first to its last falling edge is one frame
// of `bytes` bytes.
static bool spans_bytes(int64_t us, size_t bytes)
{
    int64_t expected = (int64_t)(bytes - 1) * 1736 / 10 + LAST_EDGE_US;  // 173.6 µs a byte at 57,600 baud
    return us > expected - 60 && us < expected + 60;
}

static void IRAM_ATTR on_falling_edge(void *unused)
{
    int64_t now = esp_timer_get_time();
    portENTER_CRITICAL_ISR(&edge_lock);
    if (now - last_fall > BURST_GAP_US) {
        int64_t lasted = last_fall - burst_start, pause = now - last_fall - LAST_EDGE_US;
        // An unescaped poll is 14 bytes, the poll of address 82 is 9, and the two requests
        // to the controller's board are 8 and 11.
        if (spans_bytes(lasted, 14)) {
            if (!(mode & MODE_ANSWER)) add_span(&wait_span, pause);
        } else if (spans_bytes(lasted, 9)) {
            add_span(&absent_span, pause);
        } else if (spans_bytes(lasted, 8) || spans_bytes(lasted, 11)) {
            add_span(&board_span, pause);
        }
        burst_start = now;
    }
    last_fall = now;
    portEXIT_CRITICAL_ISR(&edge_lock);
}

// Called as soon as a frame for the box has been checked; `wire` is its length on the line.
static void note_reaction(size_t wire)
{
    int64_t now = esp_timer_get_time();
    portENTER_CRITICAL(&edge_lock);
    frame_end = spans_bytes(last_fall - burst_start, wire) ? last_fall + LAST_EDGE_US : 0;
    if (frame_end) add_span(&react_span, now - frame_end);
    else late++;
    portEXIT_CRITICAL(&edge_lock);
}

typedef struct {
    char key[49], value[48];
    int64_t sent;
    bool waiting;  // changed since it was last sent
} reading_t;
static reading_t readings[160];
static size_t reading_count;
static SemaphoreHandle_t readings_lock;

static int64_t now_ms(void)
{
    return esp_timer_get_time() / 1000;
}

// One retained message per value: defro/peltec/_b_tk1 = "65.3". The server only takes
// lower-case topics, so the controller's names are lowered and other characters become
// "_". A value goes out when it changes and at most once a minute while it does not.
static void publish(const char *name, const char *value)
{
    char key[sizeof(readings[0].key)];
    size_t length = 0;
    for (; name[length] && length < sizeof(key) - 1; length++) {
        char c = name[length];
        key[length] = c >= 'A' && c <= 'Z' ? c + 32 : (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') ? c : '_';
    }
    key[length] = '\0';
    if (!length || name[length] || strlen(value) >= sizeof(readings[0].value)) return;

    // The bus task only notes the value here. send_readings() does the sending: the
    // controller's full read-out comes two seconds after the box appears, long before
    // the broker is reached, and afterwards it sends only what changes.
    xSemaphoreTake(readings_lock, portMAX_DELAY);
    size_t i = 0;
    while (i < reading_count && strcmp(readings[i].key, key) != 0) i++;
    if (i == reading_count && reading_count < sizeof(readings) / sizeof(readings[0])) {
        memset(&readings[i], 0, sizeof(readings[i]));
        strcpy(readings[reading_count++].key, key);
    }
    if (i < reading_count && (readings[i].waiting || !readings[i].sent || strcmp(readings[i].value, value) != 0 ||
                              now_ms() - readings[i].sent >= REPEAT_MS)) {
        strcpy(readings[i].value, value);
        readings[i].waiting = true;
    }
    xSemaphoreGive(readings_lock);
}

// Sends the waiting readings one by one, in its own task. The MQTT library's own queue
// is not used: it sends one queued message a second and drops what waited 30 seconds,
// and taking its lock could hold up the bus task while it writes to the network.
static void send_readings(void *unused)
{
    size_t next = 0;
    for (;;) {
        char key[sizeof(readings[0].key)], value[sizeof(readings[0].value)];
        size_t found = SIZE_MAX;
        if (!atomic_load(&mqtt_up) || !mqtt) {
            vTaskDelay(pdMS_TO_TICKS(250));
            continue;
        }
        xSemaphoreTake(readings_lock, portMAX_DELAY);
        for (size_t looked = 0; looked < reading_count && found == SIZE_MAX; looked++, next++) {
            if (next >= reading_count) next = 0;
            if (readings[next].waiting) found = next;
        }
        if (found != SIZE_MAX) {
            strcpy(key, readings[found].key);
            strcpy(value, readings[found].value);
        }
        xSemaphoreGive(readings_lock);
        if (found == SIZE_MAX) {
            vTaskDelay(pdMS_TO_TICKS(50));
            continue;
        }
        char topic[sizeof(CONFIG_CM_MQTT_PREFIX) + 2 + sizeof(key)];
        snprintf(topic, sizeof(topic), CONFIG_CM_MQTT_PREFIX "/_%s", key);
        if (esp_mqtt_client_publish(mqtt, topic, value, strlen(value), 0, 1) < 0) {
            vTaskDelay(pdMS_TO_TICKS(500));
            continue;
        }
        xSemaphoreTake(readings_lock, portMAX_DELAY);
        // A value that changed while this one was on its way stays waiting.
        if (strcmp(readings[found].value, value) == 0) readings[found].waiting = false;
        readings[found].sent = now_ms();
        xSemaphoreGive(readings_lock);
    }
}

// The controller sends its values as small JSON objects under the names the Centrometal
// portal uses. Names starting with "~" are the link settings it hands to a WiFi-box,
// among them the Wi-Fi name and password typed on the boiler: those are never published.
static void publish_values(const uint8_t *text, size_t size)
{
    if (size < 2 || text[0] != '{') return;
    cJSON *root = cJSON_ParseWithLength((const char *)text, size);
    for (cJSON *item = root ? root->child : NULL; item; item = item->next) {
        const char *name = item->string;
        if (!name || name[0] == '~') continue;
        if (strcmp(name, "wf_req") == 0) {  // the controller wants the box's identity
            identity_asked = true;
            continue;
        }
        // E15 and E16 are the controller losing its own boards on this bus. Stop
        // transmitting until the next restart, whatever caused them.
        if ((strncmp(name, "E15", 3) == 0 || strncmp(name, "E16", 3) == 0) && (name[3] < '0' || name[3] > '9')) {
            atomic_store(&halted, true);
        }
        char value[48];
        if (cJSON_IsNumber(item)) snprintf(value, sizeof(value), "%.10g", item->valuedouble);
        else if (cJSON_IsString(item)) snprintf(value, sizeof(value), "%s", item->valuestring);
        else if (cJSON_IsBool(item)) snprintf(value, sizeof(value), "%d", cJSON_IsTrue(item));
        else continue;
        if (cJSON_IsString(item) && strlen(item->valuestring) >= sizeof(value)) continue;
        publish(name, value);
    }
    cJSON_Delete(root);
}

// The only code that transmits. It answers one frame the controller has just addressed
// to the WiFi-box, with the same type and sequence number, and only while the line is
// quiet behind that frame.
static bool answer(const peltec_frame_t *frame, const char *text, bool quiet)
{
    uint8_t out[160];
    size_t buffered = 0;
    if (!(mode & MODE_ANSWER) || atomic_load(&halted)) return false;
    size_t size = peltec_reply(out, sizeof(out), frame->type, frame->seq, text);
    // Not when the line has moved on, and not when the reply could no longer finish
    // inside the controller's silence (173.6 µs a byte).
    if (!size || !quiet || uart_get_buffered_data_len(UART_PORT, &buffered) != ESP_OK || buffered || !frame_end ||
        esp_timer_get_time() - frame_end + (int64_t)size * 1736 / 10 > REPLY_BUDGET_US) {
        atomic_fetch_add(&skipped, 1);
        return false;
    }
    uart_write_bytes(UART_PORT, out, size);
    uart_wait_tx_done(UART_PORT, pdMS_TO_TICKS(100));
    atomic_fetch_add(&sent_frames, 1);
    return true;
}

static void handle(const peltec_frame_t *frame, bool quiet, size_t wire)
{
    static int64_t next_readings, next_counters, last_link;
    static unsigned link_frames;
    atomic_fetch_add(&frames, 1);
    // Everything else on the pair is the controller talking to its own boards.
    if (frame->from != PELTEC_CONTROLLER || frame->to != PELTEC_WIFI_BOX) return;
    note_reaction(wire);
    int64_t now = now_ms();
    link_frames++;
    if (frame->type == PELTEC_POLL && frame->size == 0) {
        atomic_fetch_add(&polls, 1);
        if (!next_readings) {
            next_readings = now + FIRST_ASK_MS;
            next_counters = now + 2 * FIRST_ASK_MS;
        }
        static int64_t identity_sent;
        if (identity_asked && (!identity_sent || now - identity_sent >= IDENTITY_MS)) {
            // The controller asks again about every 30 seconds and takes the same answer
            // each time. Not more often than this, should it ever ask without pause.
            if (answer(frame, BOX_ID, quiet)) {
                identity_asked = false;
                identity_sent = now;
            }
        } else if ((mode & MODE_ASK) && now >= next_readings) {
            if (answer(frame, ASK_READINGS, quiet)) next_readings = now + READINGS_MS;
        } else if ((mode & MODE_ASK) && now >= next_counters) {
            if (answer(frame, ASK_COUNTERS, quiet)) next_counters = now + COUNTERS_MS;
        } else {
            answer(frame, "", quiet);
        }
        // Shows on the dashboard that the controller is talking to this box.
        if (now - last_link >= LINK_MS) {
            char count[12];
            snprintf(count, sizeof(count), "%u", link_frames);
            publish("link", count);
            last_link = now;
            link_frames = 0;
        }
    } else if (frame->type == PELTEC_DATA) {
        atomic_fetch_add(&data_frames, 1);
        answer(frame, "", quiet);  // before decoding: the controller is waiting
        publish_values(frame->payload, frame->size);
    } else {
        atomic_fetch_add(&other_frames, 1);
    }
}

static void receive_bus(void *unused)
{
    static peltec_parser_t parser;
    peltec_frame_t frame;
    uint8_t bytes[128];
    size_t wire = 0;  // bytes of the current frame as sent, from its BB
    for (;;) {
        // Returns with the first byte; the rest of what has arrived is taken at once.
        int length = uart_read_bytes(UART_PORT, bytes, 1, pdMS_TO_TICKS(200));
        size_t waiting = 0;
        if (length == 1 && uart_get_buffered_data_len(UART_PORT, &waiting) == ESP_OK && waiting) {
            if (waiting > sizeof(bytes) - 1) waiting = sizeof(bytes) - 1;
            int more = uart_read_bytes(UART_PORT, bytes + 1, waiting, 0);
            if (more > 0) length += more;
        }
        for (int i = 0; i < length; i++) {
            wire = bytes[i] == 0xBB ? 1 : wire + 1;
            peltec_result_t result = peltec_feed(&parser, bytes[i], &frame);
            if (result == PELTEC_FRAME) handle(&frame, i == length - 1, wire);
            else if (result == PELTEC_LOCAL) atomic_fetch_add(&other_frames, 1);
            else if (result == PELTEC_BAD) atomic_fetch_add(&bad_frames, 1);
        }
    }
}
#endif

static void start_receiver(void)
{
    const uart_config_t config = {
#if CONFIG_CM_ROLE_ONYX
        .baud_rate = 9600,
#else
        .baud_rate = 57600,
#endif
        .data_bits = UART_DATA_8_BITS, .parity = UART_PARITY_DISABLE,
        .stop_bits = UART_STOP_BITS_1, .flow_ctrl = UART_HW_FLOWCTRL_DISABLE,
        .source_clk = UART_SCLK_DEFAULT,
    };
    ESP_ERROR_CHECK(uart_param_config(UART_PORT, &config));
#if CONFIG_CM_ROLE_ONYX
    ESP_ERROR_CHECK(uart_set_pin(UART_PORT, CONFIG_CM_UART_TX, CONFIG_CM_UART_RX,
                                UART_PIN_NO_CHANGE, UART_PIN_NO_CHANGE));
    // Idle high when the converter is unplugged, so an open input reads as silence.
    ESP_ERROR_CHECK(gpio_set_pull_mode(CONFIG_CM_UART_RX, GPIO_PULLUP_ONLY));
#else
    // While only listening the UART has no transmit pin. That pin is held at the idle
    // level, which keeps an automatic-direction module receiving, and a transceiver's
    // driver-enable pin is held low.
    bool answering = mode & MODE_ANSWER;
    int enable = CONFIG_CM_UART_DE;
    if (!answering) {
        ESP_ERROR_CHECK(gpio_set_level(CONFIG_CM_UART_TX, 1));
        ESP_ERROR_CHECK(gpio_set_direction(CONFIG_CM_UART_TX, GPIO_MODE_OUTPUT));
    }
    if (enable >= 0 && !answering) {
        ESP_ERROR_CHECK(gpio_set_level(enable, 0));
        ESP_ERROR_CHECK(gpio_set_direction(enable, GPIO_MODE_OUTPUT));
    }
    ESP_ERROR_CHECK(uart_set_pin(UART_PORT, answering ? CONFIG_CM_UART_TX : UART_PIN_NO_CHANGE, CONFIG_CM_UART_RX,
                                answering && enable >= 0 ? enable : UART_PIN_NO_CHANGE, UART_PIN_NO_CHANGE));
    ESP_ERROR_CHECK(gpio_set_pull_mode(CONFIG_CM_UART_RX, GPIO_PULLUP_ONLY));
#endif
    ESP_ERROR_CHECK(uart_driver_install(UART_PORT, 8192, 0, 0, NULL, 0));
#if CONFIG_CM_ROLE_PELTEC
    // The driver raises the enable pin for exactly as long as it transmits.
    if (answering && enable >= 0) ESP_ERROR_CHECK(uart_set_mode(UART_PORT, UART_MODE_RS485_HALF_DUPLEX));
    // Hand a frame over two character times after its last byte, not ten.
    ESP_ERROR_CHECK(uart_set_rx_timeout(UART_PORT, 2));
    ESP_ERROR_CHECK(gpio_install_isr_service(0));
    ESP_ERROR_CHECK(gpio_set_intr_type(CONFIG_CM_UART_RX, GPIO_INTR_NEGEDGE));
    ESP_ERROR_CHECK(gpio_isr_handler_add(CONFIG_CM_UART_RX, on_falling_edge, NULL));
#endif
#if CONFIG_CM_ROLE_PELTEC
    readings_lock = xSemaphoreCreateMutex();
    ESP_ERROR_CHECK(readings_lock ? ESP_OK : ESP_ERR_NO_MEM);
    ESP_ERROR_CHECK(xTaskCreate(send_readings, "readings", 4096, NULL, 3, NULL) == pdPASS ? ESP_OK : ESP_ERR_NO_MEM);
#endif
    ESP_ERROR_CHECK(xTaskCreate(receive_bus, "bus-rx", 8192, NULL, 8, NULL) == pdPASS
                    ? ESP_OK : ESP_ERR_NO_MEM);
}

static void wifi_event(void *unused, esp_event_base_t base, int32_t id, void *data)
{
    if (id == WIFI_EVENT_STA_DISCONNECTED) {
        // 201 = network name not found on 2.4 GHz, 15 or 202 = wrong password.
        ESP_LOGW(TAG, "Wi-Fi disconnected, reason %d", ((wifi_event_sta_disconnected_t *)data)->reason);
        esp_wifi_connect();
    } else if (id == WIFI_EVENT_STA_START) {
        esp_wifi_connect();
    }
}

static void start_wifi(wifi_config_t *wifi)
{
    ESP_ERROR_CHECK(esp_netif_init());
    ESP_ERROR_CHECK(esp_event_loop_create_default());
    ESP_ERROR_CHECK(esp_netif_create_default_wifi_sta() ? ESP_OK : ESP_ERR_NO_MEM);
    const wifi_init_config_t config = WIFI_INIT_CONFIG_DEFAULT();
    ESP_ERROR_CHECK(esp_wifi_init(&config));
    ESP_ERROR_CHECK(esp_event_handler_register(WIFI_EVENT, ESP_EVENT_ANY_ID, wifi_event, NULL));
    ESP_ERROR_CHECK(esp_wifi_set_storage(WIFI_STORAGE_RAM));
    ESP_ERROR_CHECK(esp_wifi_set_mode(WIFI_MODE_STA));
    ESP_ERROR_CHECK(esp_wifi_set_config(WIFI_IF_STA, wifi));
    ESP_ERROR_CHECK(esp_wifi_start());

}

void app_main(void)
{
    if (!strlen(OB_WIFI_SSID) || !strlen(OB_WIFI_PASSWORD) || !strlen(OB_MQTT_URI)
            || !strlen(OB_MQTT_USER) || !strlen(OB_MQTT_PASSWORD)) {
        ESP_LOGE(TAG, "Configure local_config.h before connecting the bridge");
        return;
    }
    wifi_config_t wifi = {0};
    if (strlcpy((char *)wifi.sta.ssid, OB_WIFI_SSID, sizeof(wifi.sta.ssid)) >= sizeof(wifi.sta.ssid)
        || strlcpy((char *)wifi.sta.password, OB_WIFI_PASSWORD, sizeof(wifi.sta.password)) >= sizeof(wifi.sta.password)) {
        ESP_LOGE(TAG, "Wi-Fi settings too long");
        return;
    }
    ESP_ERROR_CHECK(nvs_flash_init());
    start_wifi(&wifi);
    const esp_mqtt_client_config_t config = {
        .broker.address.uri = OB_MQTT_URI,
        .credentials.username = OB_MQTT_USER,
        .credentials.authentication.password = OB_MQTT_PASSWORD,
        .credentials.client_id = MQTT_CLIENT,
        .session.keepalive = 60,
    };
    mqtt = esp_mqtt_client_init(&config);
    ESP_ERROR_CHECK(mqtt ? ESP_OK : ESP_ERR_NO_MEM);
    ESP_ERROR_CHECK(esp_mqtt_client_register_event(mqtt, ESP_EVENT_ANY_ID, mqtt_event, NULL));
    ESP_ERROR_CHECK(esp_mqtt_client_start(mqtt));
    start_receiver();
}
