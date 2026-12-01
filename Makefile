UUID := owly-gnome@audazschoen.github.io
SRC := extension/$(UUID)
DEST := $(HOME)/.local/share/gnome-shell/extensions/$(UUID)
NAUTILUS_DEST := $(HOME)/.local/share/nautilus-python/extensions

.PHONY: test install install-nautilus uninstall pack nested logs

test:
	gjs -m tests/parsers.test.js
	glib-compile-schemas --strict --dry-run $(SRC)/schemas

install:
	glib-compile-schemas $(SRC)/schemas
	mkdir -p $(dir $(DEST))
	rm -rf $(DEST)
	cp -r $(SRC) $(DEST)
	@echo "Installed. Log out and back in (Wayland), then: gnome-extensions enable $(UUID)"

install-nautilus:
	mkdir -p $(NAUTILUS_DEST)
	cp nautilus/owly-send.py $(NAUTILUS_DEST)/
	nautilus -q || true

uninstall:
	-gnome-extensions disable $(UUID)
	rm -rf $(DEST) $(NAUTILUS_DEST)/owly-send.py

pack:
	gnome-extensions pack --force --extra-source=parsers.js --extra-source=owlyService.js \
		--extra-source=quickSettings.js --extra-source=dialogs.js $(SRC)

# A nested GNOME Shell for trying the extension without logging out (needs mutter-devkit).
nested: install
	dbus-run-session gnome-shell --devkit --wayland

logs:
	journalctl -f -o cat /usr/bin/gnome-shell
