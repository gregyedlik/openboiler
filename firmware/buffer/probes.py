"""Position mapping and reading checks for the three DS18B20s."""
try:
    import ubinascii as binascii
except ImportError:
    import binascii

CONVERSION_WAIT_MS = 750
SENSOR_RETRY_COUNT = 2


def probe_ids(sensors):
    if len(sensors) != 3:
        raise ValueError("Configure top, middle and bottom probes")
    ids = []
    for sensor in sensors:
        address = sensor["rom_hex"].replace(" ", "").replace(":", "").lower()
        if address:
            if len(address) != 16 or not address.startswith("28") or any(
                c not in "0123456789abcdef" for c in address
            ):
                raise ValueError("Invalid DS18B20 address for " + sensor["name"])
            if address in ids:
                raise ValueError("A probe cannot occupy two positions")
        ids.append(address)
    return ids


def resolve(ids, roms):
    found = {binascii.hexlify(rom).decode(): rom for rom in roms}
    return [found.get(address) for address in ids]


async def read_cycle(bus, ids, sleep_ms, feed):
    # Re-scan each cycle so an unplugged probe can rejoin without a reboot.
    probes = resolve(ids, bus.scan())
    values = [None, None, None]
    pending = [i for i, rom in enumerate(probes) if rom is not None]
    for attempt in range(SENSOR_RETRY_COUNT + 1):
        if not pending:
            break
        feed()
        try:
            bus.convert_temp()
        except Exception as error:
            print("[sensor] conversion failed", error)
            await sleep_ms(200)
            continue
        await sleep_ms(CONVERSION_WAIT_MS)
        retry = []
        for i in pending:
            try:
                raw = bus.read_temp(probes[i])
                # The device powers up at 85 C. A persistent exact 85 is ambiguous.
                if raw is not None and 0 <= raw <= 110 and raw != 85:
                    values[i] = int(round(raw))
                    continue
            except Exception as error:
                print("[sensor] read failed", i, error)
            retry.append(i)
        pending = retry
    return values
