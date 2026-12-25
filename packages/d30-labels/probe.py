# /// script
# dependencies = ["bleak"]
# ///
"""Ask a Phomemo D30 the status queries its app sends; print the replies.

Lists GATT services first, then for each 1f 11 NN query prints what
came back on the notify characteristics.

Replies seen (one printer, fw 0.2.1?):
  1f1108 -> 1a 04 NN   battery %: 0x13 on battery, 0x64 minutes after
                       plugging into USB (so on USB it reads 100)
  1f1109 -> 1a 08 ...  serial number, ASCII
  1f1107 -> 1a 07 00 02 01  firmware version?
Each write also gets 01 01, apparently an ack.

At 19% the prints came out faint in bands; on USB power, clean.
"""
import asyncio

QUERIES = ["1f1138", "1f1112", "1f1113", "1f1109", "1f1111", "1f1119",
           "1f1107", "1f110a", "1f1108", "1f110e"]


async def probe(scanner_cls, client_cls, stdout, name_prefix="D30"):
    dev = await scanner_cls.find_device_by_filter(
        lambda d, adv: (d.name or adv.local_name or "").startswith(name_prefix),
        timeout=15)
    if dev is None:
        raise SystemExit("printer not found")
    async with client_cls(dev) as client:
        writer = None
        replies = []
        for svc in client.services:
            print("service", svc.uuid, file=stdout)
            for c in svc.characteristics:
                print("  char", c.uuid, c.properties, file=stdout)
                if "notify" in c.properties:
                    await client.start_notify(
                        c, lambda ch, data: replies.append(bytes(data)))
                if writer is None and svc.uuid.startswith("0000ff00") and (
                        "write-without-response" in c.properties):
                    writer = c
        for q in QUERIES:
            replies.clear()
            await client.write_gatt_char(writer, bytes.fromhex(q), response=False)
            await asyncio.sleep(0.7)
            print(q, "->", " ".join(r.hex() for r in replies) or "(none)", file=stdout)


def main(scanner_cls, client_cls, stdout):
    asyncio.run(probe(scanner_cls, client_cls, stdout))


if __name__ == "__main__":
    def _script_io():
        from sys import stdout

        from bleak import BleakClient, BleakScanner

        return main(scanner_cls=BleakScanner, client_cls=BleakClient, stdout=stdout)

    raise SystemExit(_script_io())
