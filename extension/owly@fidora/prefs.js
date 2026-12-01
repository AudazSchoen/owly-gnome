import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export default class OwlyPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const page = new Adw.PreferencesPage();
        window.add(page);

        const receive = new Adw.PreferencesGroup({title: 'Receiving'});
        page.add(receive);

        const folder = new Adw.ActionRow({title: 'Save received files to', subtitle: folderLabel(settings)});
        const choose = new Gtk.Button({label: 'Choose…', valign: Gtk.Align.CENTER});
        choose.connect('clicked', () => {
            new Gtk.FileDialog({title: 'Save received files to'}).select_folder(window, null, (dialog, res) => {
                try {
                    settings.set_string('download-dir', dialog.select_folder_finish(res).get_path());
                } catch {
                    // dismissed
                }
            });
        });
        const reset = new Gtk.Button({icon_name: 'edit-undo-symbolic', valign: Gtk.Align.CENTER,
            tooltip_text: 'Use the Downloads folder'});
        reset.add_css_class('flat');
        reset.connect('clicked', () => settings.reset('download-dir'));
        folder.add_suffix(reset);
        folder.add_suffix(choose);
        settings.connect('changed::download-dir', () => {
            folder.subtitle = folderLabel(settings);
        });
        receive.add(folder);

        const autoOff = new Adw.SpinRow({
            title: 'Stop receiving after (minutes)',
            subtitle: '0 keeps receiving until you turn it off. The radio may pause Wi-Fi while it is on.',
            adjustment: new Gtk.Adjustment({lower: 0, upper: 240, step_increment: 5}),
        });
        settings.bind('auto-off-minutes', autoOff, 'value', Gio.SettingsBindFlags.DEFAULT);
        receive.add(autoOff);

        const identity = new Adw.PreferencesGroup({title: 'Identity'});
        page.add(identity);
        const name = new Adw.EntryRow({title: 'Name nearby devices see (empty: host name)'});
        settings.bind('device-name', name, 'text', Gio.SettingsBindFlags.DEFAULT);
        identity.add(name);
    }
}

function folderLabel(settings) {
    return settings.get_string('download-dir') || 'Downloads';
}
