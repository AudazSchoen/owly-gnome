# "Send via AirDrop…" in the Files context menu. Hands the files to the Owly AirDrop
# GNOME Shell extension, which asks for the device and does the sending.
# Needs nautilus-python (sudo dnf install nautilus-python).
from gi.repository import GObject, Gio, GLib, Nautilus


class OwlySendMenu(GObject.GObject, Nautilus.MenuProvider):
    def get_file_items(self, files):
        files = [f for f in files if f.get_uri_scheme() == "file" and not f.is_directory()]
        if not files:
            return []
        item = Nautilus.MenuItem(name="OwlySend::send", label="Send via AirDrop…")
        item.connect("activate", self._send, files)
        return [item]

    def _send(self, _item, files):
        uris = [f.get_uri() for f in files]
        try:
            Gio.bus_get_sync(Gio.BusType.SESSION).call_sync(
                "io.github.audazschoen.OwlyGnome", "/io/github/audazschoen/OwlyGnome", "io.github.audazschoen.OwlyGnome", "SendFiles",
                GLib.Variant("(as)", (uris,)), None, Gio.DBusCallFlags.NONE, 5000, None)
        except GLib.Error as e:
            print(f"owly-send: is the Owly AirDrop extension enabled? {e.message}")
