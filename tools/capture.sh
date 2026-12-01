#!/usr/bin/env bash
# Records what owly prints, so the parsers in extension/owly@fidora/parsers.js can be checked
# against real output. Run `owly radio up` in another terminal first (Wi-Fi may drop).
# Set your iPhone's AirDrop to "Everyone for 10 minutes".
set -euo pipefail
out="$(dirname "$0")/../tests/fixtures"
mkdir -p "$out"

echo "== browse (10 s): keep the phone awake and unlocked"
owly browse --seconds 10 >"$out/browse.stdout" 2>"$out/browse.stderr" || true
cat "$out/browse.stdout"

echo "== receive: send one photo from the phone and answer the prompt (y), then a second one (n), then Ctrl-C"
# script(1) keeps owly on a tty-like stream while logging everything, prompts included
script -q -c "owly receive --dir /tmp" "$out/receive.typescript"
echo "saved to $out"
