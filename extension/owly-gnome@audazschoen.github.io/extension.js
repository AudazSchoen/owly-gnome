import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';

import {OwlyService, run} from './owlyService.js';
import {AirDropIndicator, ICON} from './quickSettings.js';
import {DevicePickerDialog} from './dialogs.js';

export default class OwlyExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._service = new OwlyService(this._settings);
        this._requests = new Map(); // request id -> notification

        this._service.connect('request', (_s, id, text) => this._showRequest(id, text));
        this._service.connect('request-gone', (_s, id) => {
            this._requests.get(id)?.destroy();
            this._requests.delete(id);
        });
        this._service.connect('withdrawn', () => this._notify('AirDrop request cancelled',
            'The sender withdrew it, or it wasn’t answered within 15 seconds.'));
        this._service.connect('received', (_s, text) => this._notify('Received via AirDrop', text, n =>
            n.addAction('Open folder', () => this._openDownloads())));
        this._service.connect('error', (_s, title, body) => this._notify(title, body));
        this._service.onSendFiles = paths => this._pickDevice(paths);

        this._indicator = new AirDropIndicator(this, this._service);
        Main.panel.statusArea.quickSettings.addExternalIndicator(this._indicator);
    }

    disable() {
        this._indicator?.destroy();
        this._indicator = null;
        this._service?.destroy(); // stops owly receive/radio, so owlyd gives Wi-Fi back
        this._service = null;
        this._source?.destroy();
        this._source = null;
        this._requests = null;
        this._settings = null;
    }

    // --- notifications ---------------------------------------------------------

    _getSource() {
        if (!this._source) {
            this._source = new MessageTray.Source({title: 'AirDrop', iconName: ICON});
            this._source.connect('destroy', () => {
                this._source = null;
            });
            Main.messageTray.add(this._source);
        }
        return this._source;
    }

    _notify(title, body, decorate = null) {
        const source = this._getSource();
        const n = new MessageTray.Notification({source, title, body});
        decorate?.(n);
        source.addNotification(n);
        return n;
    }

    _showRequest(id, text) {
        const n = this._notify('AirDrop request', text, notification => {
            notification.urgency = MessageTray.Urgency.CRITICAL; // stays until answered
            notification.resident = true;
            notification.addAction('Decline', () => this._answer(id, false));
            notification.addAction('Accept', () => this._answer(id, true));
        });
        // Dismissing the banner counts as declining, so owly receive isn't left waiting.
        n.connect('destroy', (_n, reason) => {
            if (this._requests?.get(id) === n && reason === MessageTray.NotificationDestroyedReason.DISMISSED)
                this._answer(id, false);
        });
        this._requests.set(id, n);
    }

    _answer(id, accept) {
        const n = this._requests.get(id);
        this._requests.delete(id);
        this._service.respond(id, accept);
        n?.destroy();
    }

    // --- sending ---------------------------------------------------------------

    async pickFilesAndSend(receiver) {
        // shortcut: zenity because the Shell has no file chooser of its own; switch to the
        // FileChooser portal if zenity ever stops being installed by default.
        let out;
        try {
            out = await run(['zenity', '--file-selection', '--multiple', '--separator=\n',
                `--title=Send to ${receiver} via AirDrop`]);
        } catch (e) {
            this._notify('Could not open the file picker', e.message);
            return;
        }
        const paths = out.stdout.split('\n').filter(p => p);
        if (out.ok && paths.length)
            this._send(receiver, paths);
    }

    _pickDevice(paths) {
        new DevicePickerDialog(this._service, paths, receiver => this._send(receiver, paths)).open();
    }

    async _send(receiver, paths) {
        const what = paths.length === 1 ? GLib.path_get_basename(paths[0]) : `${paths.length} files`;
        const progress = this._notify('Sending via AirDrop', `${what} to ${receiver}…`);
        try {
            const delivered = await this._service.send(receiver, paths);
            progress.destroy();
            if (delivered)
                this._notify('Sent via AirDrop', `${what} to ${receiver}`);
            else
                this._notify('AirDrop declined', `${receiver} declined ${what}`);
        } catch (e) {
            progress.destroy();
            this._notify(`Could not send to ${receiver}`, e.message);
        }
    }

    _openDownloads() {
        Gio.AppInfo.launch_default_for_uri(Gio.File.new_for_path(this._service.downloadDir).get_uri(), null);
    }
}
