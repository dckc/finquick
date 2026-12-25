#!/bin/sh
cd "$(dirname "$0")"
~/.local/bin/uv run -q d30.py --font "/System/Library/Fonts/Supplemental/Arial Bold.ttf" --print --density 4 USB-C "to USB-C" > last.log 2>&1
echo "exit $?" >> last.log
