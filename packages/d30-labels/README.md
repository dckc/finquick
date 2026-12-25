# d30-labels: text labels on a Phomemo D30

Print a text label on a [Phomemo D30](https://phomemo.com/he/pages/download-center-d30) thermal label
printer over Bluetooth LE, from Linux or macOS, no phone app.

```sh
uv run d30.py --preview out.png "USB-C" "to USB-C"   # look first
uv run d30.py --print --density 4 "USB-C" "to USB-C"
uv run probe.py                                      # battery, serial, firmware
```

Labels are 12×40 mm (96×320 dots); `--length-mm` for others. The default font is DejaVu Sans Bold
at its Linux path; on macOS, pass `--font` a `.ttf` file, as the `.command` files do.

The wire format comes from [polskafan/phomemo_d30](https://github.com/polskafan/phomemo_d30),
which sniffed the vendor app and sends over classic Bluetooth (rfcomm). This sends the same bytes
over BLE with [bleak](https://bleak.readthedocs.io/): writes to characteristic `ff02` of service
`ff00`, replies on `ff03`. What the replies mean is in [probe.py](probe.py).

## Gotchas

- **Faint, banded prints:** low battery. `probe.py` reports it (`1f1108 -> 1a 04 NN`, NN = percent).
- **macOS refuses Bluetooth over ssh** (TCC). Run under Terminal.app, which holds the grant:
  `open -a Terminal usb-c-top.command`. That's what the `.command` files are for.
- **Linux connects, drops, retries** (a desktop notification each time): weak signal. On a desktop
  whose Wi-Fi/Bluetooth card shares the antenna jacks on the back panel, screw the antennas on.
- **Anyone in radio range can print to it:** the D30 takes writes without pairing.
