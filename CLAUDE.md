# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

GNOME Shell 50–51 extension (GJS, ESM) that puts a UI on [owly](https://github.com/t4t5/owly), the AirDrop-for-Linux CLI, plus a nautilus-python "Send via AirDrop…" menu entry. Target: Fedora 44 (Shell 50) and 45 (Shell 51), Wayland.

## Commands

- `make test`: parser tests (`gjs -m tests/parsers.test.js`) and a schema check. There's no test runner, so to run one case, edit or copy the test file.
- `make install`: compile the schemas and copy `extension/owly-gnome@audazschoen.github.io` to `~/.local/share/gnome-shell/extensions/`. On Wayland the real shell only picks up code changes after logging out and back in.
- `make install-nautilus`: install `nautilus/owly-send.py` (needs `nautilus-python`).
- `make pack`: build the zip for extensions.gnome.org. New `.js` files must be added to its `--extra-source` list.
- `make logs`: follow gnome-shell's journal for JS errors.
- Load test without logging out: run a headless nested shell on a private bus with `GSETTINGS_BACKEND=memory`, then call `org.gnome.Shell.Extensions.EnableExtension owly-gnome@audazschoen.github.io` / `GetExtensionInfo` over `gdbus`. `gnome-shell --headless --wayland --no-x11 --virtual-monitor 1280x800` under `dbus-run-session`.

## Architecture

- **owlyd** (system service, not in this repo) owns the Wi-Fi card. We only *read* it over the system bus (`io.github.t4t5.Owly.Radio1` at `/io/github/t4t5/Owly`: `State`, `Link`, `Probe()`). We never call `Acquire`. Instead we run `owly radio up` as a child process, so the lease belongs to that process and is released when it gets SIGINT or dies.
- `owlyService.js` is the only place that spawns `owly`. The radio process is reference-counted by "users" (`receive`, `browse`, `send:N`), and the last release sends SIGINT. `browse()`/`send()` wait for `radioReady` (derived from owlyd's properties) before running. `owly receive` runs with stdin piped. Its prompt (`… accept? [y/N] `) has no newline, so stdout is read in raw chunks.
- `parsers.js` holds pure functions with no Shell imports, so `gjs -m` can test them. Browse and receive output are checked against real owly 0.4.3 captures in `tests/fixtures/` (`tools/capture.sh`, needs an iPhone and `owly radio up` running). The withdrawn, `timed out` and `transfer failed:` lines come from owly's source (`crates/owly-cli/src/airdrop.rs` at tag `v0.4.3`). They work in practice but have no capture. When output is unclear, read owly's source at the installed version's tag rather than guessing from `strings`.
- GJS's `TextDecoder` has no `{stream: true}`. It throws, so `ChunkDecoder` in `parsers.js` decodes the piped output instead.
- `extension.js` wires the service to the UI: notifications (Accept/Decline for incoming requests, where dismissing means decline), the zenity file picker, and `DevicePickerDialog` for files that come in over the session D-Bus `io.github.audazschoen.OwlyGnome.SendFiles(as)`, which the Nautilus plugin calls.
- `disable()` must stop every child process (this gives Wi-Fi back) and unexport the D-Bus name.

## Gotchas

- On the dev machine's Intel card, owly runs in **exclusive mode: Wi-Fi drops while the radio is up**. Anything that triggers `browse`, `send` or receive cuts the network, including Claude Code's own connection. Don't run `owly radio up` from a session over Wi-Fi. The UI never brings the radio up on its own: no search when the menu opens, and receiving auto-offs after `auto-off-minutes`.
- Receiving needs TCP 8771 open on `awdl0`. Fedora Workstation needs no setup for this: `awdl0` has no zone, so it falls under the default `FedoraWorkstation` zone, which already allows 1025–65535 TCP and UDP. Only a stricter default zone (e.g. `public`) or another distro's firewall (e.g. `ufw`) needs the port opened (owly README, known issues).
- `owly receive` blocks on its `accept? [y/N]` prompt for up to 15 s and prints nothing else meanwhile, so withdrawals arrive late. If the CLI's timeout wins, owly prints only `timed out`, never `the request was withdrawn`. The service treats both lines as one cancel.
- owly 0.4.3 rejects an iPhone's multi-photo share with `400 Bad Request` before any prompt (`tests/fixtures/receive-multi.log`, only visible with `RUST_LOG=debug`). That's an upstream bug, not ours. Afterwards the iPhone may stop listing the laptop until the iPhone is restarted (owly README, known issues).
- `owly send` reports `delivered` or `declined`. A decline is not an error, and `send()` resolves to `false` for it.
