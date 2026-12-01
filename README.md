# owly-gnome

AirDrop for GNOME: a GNOME Shell extension that puts a UI on [owly](https://github.com/t4t5/owly), the AirDrop-for-Linux tool, so you can send and receive files with Apple devices. It also adds a "Send via AirDrop…" entry to the Files (Nautilus) right-click menu.

- **AirDrop toggle in Quick Settings.** Turning it on makes the computer visible to nearby Apple devices. It turns itself off after a few minutes (10 by default).
- **Incoming requests** show a notification with Accept and Decline. Dismissing it declines. You're also told when a file arrives (with "Open folder"), when the sender cancels, and when a transfer fails.
- **Sending:** "Search for devices" in the toggle's menu lists nearby receivers. Pick one and choose files. Or right-click files in Files and choose "Send via AirDrop…".
- **Settings:** where received files go, the name other devices see, and the auto-off time.

## Requirements

- GNOME Shell 50 (developed on Fedora 44, Wayland). Other versions aren't declared in `metadata.json` and are untested.
- [owly](https://github.com/t4t5/owly) 0.4.3 with its `owlyd` system service, and a Wi-Fi card owly supports (see owly's hardware list).
- `zenity`, for the file picker when sending from the menu.
- Optional: `nautilus-python`, for the Files menu entry.

## Install

### 1. Install owly

Install [owly](https://github.com/t4t5/owly) 0.4.3 and its `owlyd` service by following its README. Run `owly doctor` to check that your Wi-Fi card is supported.

### 2. Install the extension

From the [latest release](https://github.com/AudazSchoen/owly-gnome/releases/latest):

```sh
curl -LO https://github.com/AudazSchoen/owly-gnome/releases/latest/download/owly-gnome@audazschoen.github.io.shell-extension.zip
gnome-extensions install --force owly-gnome@audazschoen.github.io.shell-extension.zip
```

Or from source:

```sh
git clone https://github.com/AudazSchoen/owly-gnome.git
cd owly-gnome
make install
```

Then log out and back in (on Wayland, GNOME only loads new extensions at login) and enable it:

```sh
gnome-extensions enable owly-gnome@audazschoen.github.io
```

The AirDrop toggle appears in Quick Settings.

### 3. Optional: "Send via AirDrop…" in Files

```sh
sudo dnf install nautilus-python
mkdir -p ~/.local/share/nautilus-python/extensions
curl -L -o ~/.local/share/nautilus-python/extensions/owly-send.py \
  https://raw.githubusercontent.com/AudazSchoen/owly-gnome/v0.1.0/nautilus/owly-send.py
nautilus -q   # restart Files so it loads the entry
```

From a source checkout, `make install-nautilus` does the same.

### 4. Set up your Apple device

Set AirDrop to "Everyone for 10 minutes" on the Apple device you want to send to or receive from.

### Update and uninstall

To update, install a newer release the same way (`--force` replaces the old version), then log out and back in. To uninstall, run `gnome-extensions uninstall owly-gnome@audazschoen.github.io` and delete `~/.local/share/nautilus-python/extensions/owly-send.py`.

## Known issues

- **Wi-Fi may drop while AirDrop is on.** On many cards (Intel included) owly runs in exclusive mode, which takes over the Wi-Fi card. That's why the extension never turns the radio on by itself, and why receiving switches off automatically.
- **Sharing several photos at once from an Apple device fails.** owly 0.4.3 rejects the request (`400 Bad Request`) before anything is shown, so you can't accept it. This is an owly bug. Send photos one at a time.
- **The Apple device can stop seeing the computer**, especially after a failed multi-photo share. Restart the Apple device (owly's README lists this too).
- **"Request cancelled" shows up late.** owly waits up to 15 s for your answer before it reports that the sender cancelled.
- **Firewall:** receiving needs TCP 8771 open on `awdl0`. Fedora Workstation's default firewall zone already allows it. Stricter zones, or firewalls on other distros, need the port opened.

## Development

```sh
make test     # parser tests and schema check
make logs     # follow gnome-shell's journal for errors
make pack     # build the zip for extensions.gnome.org
```

`extension/owly-gnome@audazschoen.github.io/parsers.js` turns owly's terminal output into events. It's checked against real captures in `tests/fixtures/`. To record new ones, run `owly radio up` and then `tools/capture.sh`. See `CLAUDE.md` for the architecture and the details of owly's behaviour.

## License

[MIT](LICENSE). owly itself is a separate project with its own license.
