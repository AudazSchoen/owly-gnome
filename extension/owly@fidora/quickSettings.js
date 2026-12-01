import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as QuickSettings from 'resource:///org/gnome/shell/ui/quickSettings.js';

export const ICON = 'network-wireless-hotspot-symbolic';

const AirDropToggle = GObject.registerClass(
class AirDropToggle extends QuickSettings.QuickMenuToggle {
    _init(ext, service) {
        super._init({title: 'AirDrop', iconName: ICON, toggleMode: false});
        this._ext = ext;
        this._service = service;

        this.menu.setHeader(ICON, 'AirDrop', null);

        this._devices = new PopupMenu.PopupMenuSection();
        this.menu.addMenuItem(this._devices);
        this._searchItem = new PopupMenu.PopupImageMenuItem('Search for devices', 'view-refresh-symbolic');
        this._searchItem.activate = () => this._search(); // skip the 'activate' signal so the menu stays open
        this.menu.addMenuItem(this._searchItem);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this.menu.addAction('Open received folder', () =>
            Gio.AppInfo.launch_default_for_uri(Gio.File.new_for_path(service.downloadDir).get_uri(), null));
        this.menu.addAction('Settings', () => ext.openPreferences());

        this.connect('clicked', () => service.setReceiving(!service.receiving));
        // No search on menu open: browsing brings the radio up, which pauses Wi-Fi in exclusive mode.
        this._setDevices(null, 'Search to find nearby devices');
        this.sync();
    }

    sync() {
        const s = this._service;
        this.checked = s.receiving;
        let subtitle = null;
        if (s.receiving && !s.radioReady)
            subtitle = 'Starting…';
        else if (s.receiving)
            subtitle = s.minutesLeft ? `Visible · ${s.minutesLeft} min left` : 'Visible';
        else if (s.radioRunning)
            subtitle = 'Radio on';
        this.subtitle = subtitle;
        this.menu.setHeader(ICON, 'AirDrop',
            s.exclusive && s.radioRunning ? 'Wi-Fi is paused while the radio is on'
                : s.receiving ? `Receiving into ${GLib.path_get_basename(s.downloadDir)}` : 'Not visible to nearby devices');
    }

    async _search() {
        this._searchItem.setSensitive(false);
        this._setDevices(null, 'Looking for devices…');
        try {
            const names = await this._service.browse();
            this._setDevices(names, names.length ? null : 'No devices found. Is the phone set to “Everyone”?');
        } catch (e) {
            this._setDevices(null, e.message);
        } finally {
            this._searchItem.setSensitive(true);
        }
    }

    _setDevices(names, message) {
        this._devices.removeAll();
        if (message) {
            const item = new PopupMenu.PopupMenuItem(message, {reactive: false});
            this._devices.addMenuItem(item);
        }
        for (const name of names ?? []) {
            const item = new PopupMenu.PopupImageMenuItem(name, 'phone-symbolic');
            item.connect('activate', () => this._ext.pickFilesAndSend(name));
            this._devices.addMenuItem(item);
        }
    }
});

export const AirDropIndicator = GObject.registerClass(
class AirDropIndicator extends QuickSettings.SystemIndicator {
    _init(ext, service) {
        super._init();
        this._indicator = this._addIndicator();
        this._indicator.iconName = ICON;
        this._toggle = new AirDropToggle(ext, service);
        this.quickSettingsItems.push(this._toggle);
        service.connect('changed', () => this.sync());
        this.sync();
    }

    sync() {
        this._indicator.visible = this._toggle._service.radioRunning;
        this._toggle.sync();
    }

    destroy() {
        this.quickSettingsItems.forEach(item => item.destroy());
        super.destroy();
    }
});
