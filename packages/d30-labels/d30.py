# /// script
# dependencies = ["bleak", "pillow"]
# ///
"""Print a text label on a Phomemo D30 over Bluetooth LE.

The wire format follows polskafan/phomemo_d30, which sniffed the
"Printer Master" app: init packets, then an ESC/POS raster image
(GS v 0) 96 dots wide, one byte per 8 dots, MSB first, 1 = black.
That project talks classic Bluetooth (rfcomm); this one talks BLE,
writing to the first writable characteristic of service 0xff00.

Usage:
    uv run d30.py --preview out.png "USB-C" "to USB-C"
    uv run d30.py --print "USB-C" "to USB-C"

See https://github.com/polskafan/phomemo_d30
"""

import argparse
import asyncio
import logging
from io import BytesIO

from PIL import Image, ImageDraw, ImageFont

DOTS_PER_MM = 8  # 203 dpi
HEAD_DOTS = 96  # 12 mm print head

INIT_PACKETS = [
    "1f1138",
    "1f11121f1113",
    "1f1109",
    "1f1111",
    "1f1119",
    "1f1107",
    "1f110a",
]
# Last init packet the app sent was 1f 11 02 02. Guess: 02 is print
# density. (Faint prints turned out to be a low battery.)
DENSITY_CMD = "1f1102"
SERVICE = "0000ff00-0000-1000-8000-00805f9b34fb"


def render(lines, font_at, length_mm=40, margin_mm=3):
    """Lay the text along the label, largest font that fits.

    font_at(size) gives the font at a point size.
    Returns a landscape image: length_mm across, HEAD_DOTS high.

    >>> img = render(["USB-C"], ImageFont.load_default)
    >>> img.size
    (320, 96)
    """
    w, h = length_mm * DOTS_PER_MM, HEAD_DOTS
    room_w, room_h = w - 2 * margin_mm * DOTS_PER_MM, h - 8
    img = Image.new("1", (w, h), 1)
    draw = ImageDraw.Draw(img)
    text = "\n".join(lines)
    for size in range(h, 6, -1):
        font = font_at(size)
        left, top, right, bottom = draw.multiline_textbbox(
            (0, 0), text, font=font, align="center", spacing=2
        )
        if right - left <= room_w and bottom - top <= room_h:
            break
    x = (w - (right - left)) / 2 - left
    y = (h - (bottom - top)) / 2 - top
    draw.multiline_text((x, y), text, font=font, fill=0, align="center", spacing=2)
    return img


def raster(landscape):
    """ESC/POS raster bytes for a landscape label image.

    The head runs across the tape, so the image goes in rotated.

    >>> data = raster(Image.new("1", (320, 96), 1))
    >>> data[:14].hex(), len(data) - 14
    ('1f1124001b401d7630000c004001', 3840)
    """
    img = landscape.rotate(270, expand=True)  # 96 wide, length tall
    width_bytes, rows = img.width // 8, img.height
    head = bytes.fromhex("1f1124001b40") + bytes.fromhex("1d763000")
    head += width_bytes.to_bytes(2, "little") + rows.to_bytes(2, "little")
    px = img.load()
    body = bytearray()
    for y in range(rows):
        for xb in range(width_bytes):
            byte = 0
            for bit in range(8):
                if px[xb * 8 + bit, y] == 0:
                    byte |= 0x80 >> bit
            body.append(byte)
    return head + bytes(body)


class Printer:
    """The first BLE device whose name starts with name_prefix."""

    def __init__(self, scanner_cls, client_cls, name_prefix):
        self.__scanner_cls = scanner_cls
        self.__client_cls = client_cls
        self.__name_prefix = name_prefix

    async def send(self, data, density, chunk=128, pause=0.02):
        """Write init packets, then data, to the writable characteristic."""
        prefix = self.__name_prefix
        dev = await self.__scanner_cls.find_device_by_filter(
            lambda d, adv: (d.name or adv.local_name or "").startswith(prefix),
            timeout=15,
        )
        if dev is None:
            raise SystemExit(f"no BLE device named {prefix}*: is the printer on?")
        logging.info("printing via %s %s", dev.address, dev.name)
        async with self.__client_cls(dev) as client:
            svc = client.services.get_service(SERVICE)
            char = next(
                c for c in svc.characteristics
                if "write-without-response" in c.properties
            )
            for packet in INIT_PACKETS + [DENSITY_CMD + f"{density:02x}"]:
                await client.write_gatt_char(char, bytes.fromhex(packet), response=False)
                await asyncio.sleep(pause)
            for i in range(0, len(data), chunk):
                await client.write_gatt_char(char, data[i:i + chunk], response=False)
                await asyncio.sleep(pause)
            await asyncio.sleep(1)  # let the buffer drain before disconnecting


DEFAULT_FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"


def main(argv, cwd, scanner_cls, client_cls):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("lines", nargs="+")
    ap.add_argument("--font", default=DEFAULT_FONT)
    ap.add_argument("--length-mm", type=int, default=40)
    ap.add_argument("--preview", metavar="PNG")
    ap.add_argument("--print", action="store_true")
    ap.add_argument("--name", default="D30")
    ap.add_argument("--density", type=int, default=2)
    args = ap.parse_args(argv[1:])

    font_data = (cwd / args.font).read_bytes()
    img = render(args.lines, lambda size: ImageFont.truetype(BytesIO(font_data), size),
                 args.length_mm)
    if args.preview:
        with (cwd / args.preview).open("wb") as out:
            img.save(out, format="PNG")
    if args.print:
        printer = Printer(scanner_cls, client_cls, args.name)
        asyncio.run(printer.send(raster(img), args.density))


if __name__ == "__main__":
    def _script_io():
        from pathlib import Path
        from sys import argv

        # XXX bleak is a namespace of powers, so it's imported here, but its
        # classes reach for more on their own (bleak 1.x, read 2026-12-25):
        # on Linux, MessageBus(BusType.SYSTEM) in bluezdbus/manager.py, one
        # manager per event loop shared process-wide (_global_instances),
        # DBUS_SYSTEM_BUS_ADDRESS, BLEAK_DBUS_AUTH_UID and BLEAK_LOGGING from
        # os.environ; backend picked by sys.platform. On macOS it's
        # CoreBluetooth in-process, gated only by Terminal.app's TCC grant.
        # On Linux bleak talks nothing but D-Bus to bluetoothd, so the
        # injectable authority is one connected bus. Alternatives:
        # - jeepney: messages are data; main gets one opened router and
        #   wraps it as a D30Link(router, device_path) exposing write() and
        #   notifications (~100 lines of BlueZ calls; Linux only).
        # - xdg-dbus-proxy --filter, allowing org.bluez calls on the D30's
        #   path only, run under bwrap so the real bus socket is out of
        #   reach. Gap: BlueZ drops an unpaired device's object, so the
        #   policy must also allow Adapter1.ConnectDevice (experimental)
        #   or StartDiscovery, which leaks every neighbor's InterfacesAdded.
        # None of this helps over the air: the D30 takes writes unpaired.
        from bleak import BleakClient, BleakScanner

        logging.basicConfig(level=logging.INFO, format="%(message)s")
        return main(
            argv=list(argv),
            cwd=Path.cwd(),
            scanner_cls=BleakScanner,
            client_cls=BleakClient,
        )

    raise SystemExit(_script_io())
