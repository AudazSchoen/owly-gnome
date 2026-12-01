import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';
import Clutter from 'gi://Clutter';
import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';

// "Send N files to…": searches on open and lists receivers as buttons.
export const DevicePickerDialog = GObject.registerClass(
class DevicePickerDialog extends ModalDialog.ModalDialog {
    _init(service, paths, onPick) {
        super._init({styleClass: 'owly-picker-dialog'});
        this._service = service;
        this._onPick = onPick;

        const what = paths.length === 1 ? GLib.path_get_basename(paths[0]) : `${paths.length} files`;
        this.contentLayout.add_child(new St.Label({text: `Send ${what} via AirDrop`, style_class: 'owly-picker-title'}));
        this._status = new St.Label({style_class: 'owly-picker-status'});
        this.contentLayout.add_child(this._status);
        this._list = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'owly-picker-list'});
        this.contentLayout.add_child(this._list);

        this.setButtons([
            {label: 'Search again', action: () => this._search()},
            {label: 'Cancel', action: () => this.close(), key: Clutter.KEY_Escape},
        ]);
        this.connect('opened', () => this._search());
    }

    async _search() {
        if (this._searching)
            return;
        this._searching = true;
        this._list.destroy_all_children();
        this._status.text = this._service.exclusive
            ? 'Looking for devices… (Wi-Fi pauses while searching)'
            : 'Looking for devices…';
        try {
            const names = await this._service.browse();
            this._status.text = names.length ? 'Choose a device:' : 'No devices found. Is the phone set to “Everyone”?';
            for (const name of names) {
                const button = new St.Button({label: name, style_class: 'button owly-picker-device', x_expand: true, can_focus: true});
                button.connect('clicked', () => {
                    this.close();
                    this._onPick(name);
                });
                this._list.add_child(button);
            }
        } catch (e) {
            this._status.text = e.message;
        } finally {
            this._searching = false;
        }
    }
});
