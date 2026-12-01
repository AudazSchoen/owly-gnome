#!/usr/bin/env bash
# Records what owly prints, so the parsers in extension/owly-gnome@audazschoen.github.io/parsers.js can be checked
# against real output. Run `owly radio up` in another terminal first (Wi-Fi may drop).
# Set your iPhone's AirDrop to "Everyone for 10 minutes".
set -euo pipefail
out="$(dirname "$0")/../tests/fixtures"
mkdir -p "$out"

echo "== browse (10 s): keep the phone awake and unlocked"
owly browse --seconds 10 >"$out/browse.stdout" 2>"$out/browse.stderr" || true
cat "$out/browse.stdout"

echo "== receive: send one photo from the phone and answer the prompt (y), then a second one (n), then Ctrl-C"
echo "   output goes to $out/receive.log"
# stdout piped like the extension runs it; stdin stays on the terminal so you can answer y/n
owly receive --dir /tmp 2>&1 | tee "$out/receive.log"
