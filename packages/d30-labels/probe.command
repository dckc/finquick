#!/bin/sh
cd "$(dirname "$0")"
~/.local/bin/uv run -q probe.py > last.log 2>&1
echo "exit $?" >> last.log
