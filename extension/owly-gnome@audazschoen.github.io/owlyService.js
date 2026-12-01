// Drives the owly CLI and watches owlyd. Emits:
//   'changed'                      radio/receive state changed (read the getters)
//   'request'  (id, text)          an incoming AirDrop request waits for respond(id, accept)
//   'request-gone' (id)            that request was withdrawn or answered elsewhere
//   'withdrawn'                    the sender cancelled, or a request went unanswered
//   'received' (text)              a transfer finished
//   'error'    (title, body)
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';

import {ReceiveParser, ChunkDecoder, parseBrowse, isExclusiveMode} from './parsers.js';

const OWLY = 'owly';
const SIGINT = 2;
const RADIO_READY_TIMEOUT_S = 45;
const RECEIVE_RETRIES = 5;

const Radio1Iface = `
<node>
  <interface name="io.github.t4t5.Owly.Radio1">
    <method name="Probe"><arg type="s" direction="out"/></method>
    <property name="State" type="s" access="read"/>
    <property name="Link" type="a{sv}" access="read"/>
  </interface>
</node>`;
const Radio1Proxy = Gio.DBusProxy.makeProxyWrapper(Radio1Iface);

const OwlyGnomeIface = `
<node>
  <interface name="io.github.audazschoen.OwlyGnome">
    <method name="SendFiles"><arg type="as" name="uris" direction="in"/></method>
  </interface>
</node>`;

const decoder = new TextDecoder();
const encoder = new TextEncoder();

export class OwlyService extends EventEmitter {
    constructor(settings) {
        super();
        this._settings = settings;
        this._radio = null;           // Gio.Subprocess of `owly radio up`
        this._radioUsers = new Set(); // 'receive', 'browse', 'send:<n>'
        this._receive = null;         // Gio.Subprocess of `owly receive`
        this._receiving = false;
        this._receiveRetries = 0;
        this._deadline = 0;           // monotonic µs when receiving turns itself off
        this._offTimer = 0;
        this._requestId = 0;
        this._pending = null;         // id of the request awaiting an answer
        this._readyWaiters = [];
        this._sendSeq = 0;
        this._cancellable = new Gio.Cancellable();
        this.exclusive = false;       // Wi-Fi drops while the radio is up
        this.onSendFiles = null;      // set by the extension: (paths[]) => void

        this._proxy = new Radio1Proxy(Gio.DBus.system, 'io.github.t4t5.Owly', '/io/github/t4t5/Owly',
            (proxy, error) => {
                if (error) {
                    console.warn(`owly: owlyd not reachable: ${error.message}`);
                    return;
                }
                proxy.ProbeRemote((res, err) => {
                    if (!err)
                        this.exclusive = isExclusiveMode(res[0]);
                    this.emit('changed');
                });
            }, this._cancellable, Gio.DBusProxyFlags.NONE);
        this._proxy.connectObject('g-properties-changed', () => this._onRadioProps(), this);

        this._exportDBus();
    }

    // --- state -----------------------------------------------------------------

    get receiving() {
        return this._receiving;
    }

    get radioState() {
        return this._proxy.State ?? 'unavailable';
    }

    get radioRunning() {
        return this._radio !== null;
    }

    // shortcut: only "idle" is a known State value; "up" names are guesses, confirm with a live session.
    get radioReady() {
        if (!this.radioRunning || this.radioState === 'idle')
            return false;
        const link = this._proxy.Link;
        return (!!link && Object.keys(link).length > 0) || /^(up|ready|running|active|held|leased)$/i.test(this.radioState);
    }

    get minutesLeft() {
        if (!this._deadline)
            return 0;
        return Math.max(0, Math.ceil((this._deadline - GLib.get_monotonic_time()) / 60e6));
    }

    get downloadDir() {
        const dir = this._settings.get_string('download-dir');
        return dir || GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOWNLOAD) || GLib.get_home_dir();
    }

    _nameArgs() {
        const name = this._settings.get_string('device-name');
        return name ? ['--name', name] : [];
    }

    _onRadioProps() {
        if (this.radioReady) {
            this._readyWaiters.splice(0).forEach(w => w.resolve());
            if (this._receiving && !this._receive)
                this._startReceive();
        }
        this.emit('changed');
    }

    // --- radio -----------------------------------------------------------------

    _acquireRadio(user) {
        this._radioUsers.add(user);
        if (this._radio)
            return;
        try {
            this._radio = Gio.Subprocess.new([OWLY, 'radio', 'up'],
                Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_PIPE);
        } catch (e) {
            this._radioUsers.clear();
            this.emit('error', 'Could not start the AirDrop radio', e.message);
            return;
        }
        const proc = this._radio;
        readAll(proc.get_stderr_pipe(), this._cancellable).then(stderr => {
            this._radioStderr = stderr;
        }).catch(() => {});
        proc.wait_check_async(null, (p, res) => {
            let ok = true;
            try {
                p.wait_check_finish(res);
            } catch {
                ok = false;
            }
            if (this._radio !== proc)
                return;
            this._radio = null;
            const expected = this._radioUsers.size === 0;
            this._radioUsers.clear();
            this._readyWaiters.splice(0).forEach(w => w.reject(new Error('the radio stopped')));
            this._stopReceiveProcess();
            this._setReceivingFlag(false);
            if (!expected || !ok) {
                // give stderr a moment to be collected
                GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, () => {
                    this.emit('error', 'The AirDrop radio stopped',
                        lastLines(this._radioStderr) || 'owly radio up exited. Run `owly doctor` for details.');
                    return GLib.SOURCE_REMOVE;
                });
            }
            this.emit('changed');
        });
        this.emit('changed');
    }

    _releaseRadio(user) {
        this._radioUsers.delete(user);
        if (this._radioUsers.size === 0 && this._radio)
            this._radio.send_signal(SIGINT); // the Ctrl-C path: owlyd gives Wi-Fi back
    }

    _whenRadioReady() {
        if (this.radioReady)
            return Promise.resolve();
        return new Promise((resolve, reject) => {
            const waiter = {resolve, reject};
            this._readyWaiters.push(waiter);
            GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, RADIO_READY_TIMEOUT_S, () => {
                const i = this._readyWaiters.indexOf(waiter);
                if (i >= 0) {
                    this._readyWaiters.splice(i, 1);
                    reject(new Error('The radio did not come up in time. Run `owly doctor` for details.'));
                }
                return GLib.SOURCE_REMOVE;
            });
        });
    }

    // --- receive ---------------------------------------------------------------

    setReceiving(on) {
        if (on === this._receiving)
            return;
        if (on) {
            this._setReceivingFlag(true);
            this._receiveRetries = 0;
            this._acquireRadio('receive');
            if (this.radioReady)
                this._startReceive();
        } else {
            this._stopReceiveProcess();
            this._setReceivingFlag(false);
            this._releaseRadio('receive');
        }
        this.emit('changed');
    }

    _setReceivingFlag(on) {
        this._receiving = on;
        if (this._offTimer) {
            GLib.Source.remove(this._offTimer);
            this._offTimer = 0;
        }
        this._deadline = 0;
        const minutes = this._settings.get_int('auto-off-minutes');
        if (on && minutes > 0) {
            this._deadline = GLib.get_monotonic_time() + minutes * 60e6;
            this._offTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 30, () => {
                if (this.minutesLeft > 0) {
                    this.emit('changed'); // refresh "N min left"
                    return GLib.SOURCE_CONTINUE;
                }
                this._offTimer = 0;
                this.setReceiving(false);
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    _startReceive() {
        const argv = [OWLY, 'receive', '--dir', this.downloadDir, ...this._nameArgs()];
        let proc;
        try {
            proc = Gio.Subprocess.new(argv,
                Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_MERGE);
        } catch (e) {
            this.emit('error', 'Could not start receiving', e.message);
            this.setReceiving(false);
            return;
        }
        this._receive = proc;
        const parser = new ReceiveParser();
        const tail = [];
        let ended = false; // the current request already got its "cancelled" notice

        readChunks(proc.get_stdout_pipe(), this._cancellable, text => {
            for (const ev of parser.feed(text)) {
                if (ev.type === 'prompt') {
                    this._dropPending();
                    this._pending = ++this._requestId;
                    ended = false;
                    this.emit('request', this._pending, ev.text);
                } else if (ev.type === 'withdrawn' || ev.type === 'timed-out') {
                    // owly prints either or both: its CLI's 15 s timeout races the library's
                    // own, and when the CLI's wins the withdrawal is never printed.
                    this._dropPending(); // so a late Accept can't answer the next request
                    if (!ended)
                        this.emit('withdrawn');
                    ended = true;
                } else if (ev.type === 'received') {
                    this.emit('received', ev.text);
                } else if (ev.type === 'failed') {
                    this.emit('error', 'AirDrop transfer failed',
                        'The sender cancelled, or the connection was lost. Nothing was saved.');
                }
                if (ev.text) {
                    tail.push(ev.text);
                    if (tail.length > 6)
                        tail.shift();
                }
            }
        });

        proc.wait_async(null, () => {
            if (this._receive !== proc)
                return;
            this._receive = null;
            this._dropPending();
            if (!this._receiving)
                return;
            // owly receive can fail if awdl0 is not quite ready yet: retry a few times.
            if (this._receiveRetries++ < RECEIVE_RETRIES && this.radioRunning) {
                GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 2, () => {
                    if (this._receiving && !this._receive && this.radioReady)
                        this._startReceive();
                    return GLib.SOURCE_REMOVE;
                });
                return;
            }
            this.emit('error', 'Receiving stopped', tail.join('\n') || 'owly receive exited.');
            this.setReceiving(false);
        });
    }

    _stopReceiveProcess() {
        this._dropPending();
        const proc = this._receive;
        this._receive = null;
        proc?.send_signal(SIGINT);
    }

    _dropPending() {
        if (this._pending) {
            this.emit('request-gone', this._pending);
            this._pending = null;
        }
    }

    respond(id, accept) {
        if (id !== this._pending || !this._receive)
            return;
        this._pending = null;
        try {
            const stdin = this._receive.get_stdin_pipe();
            stdin.write_all(encoder.encode(accept ? 'y\n' : 'n\n'), null);
            stdin.flush(null);
        } catch (e) {
            this.emit('error', 'Could not answer the request', e.message);
        }
    }

    // --- browse & send ---------------------------------------------------------

    // Resolves to a list of receiver names. Brings the radio up for the duration if needed.
    async browse(seconds = 8) {
        const user = 'browse';
        this._acquireRadio(user);
        try {
            await this._whenRadioReady();
            const out = await run([OWLY, 'browse', '--seconds', String(seconds), ...this._nameArgs()],
                this._cancellable);
            return parseBrowse(out.stdout);
        } finally {
            this._releaseRadio(user);
        }
    }

    // Resolves to false when the receiver declined, true when it took the files.
    async send(receiver, paths) {
        const user = `send:${++this._sendSeq}`;
        this._acquireRadio(user);
        try {
            await this._whenRadioReady();
            const out = await run([OWLY, 'send', '--to', receiver, ...this._nameArgs(), '--', ...paths],
                this._cancellable);
            // owly ends with "delivered" or "declined"; a decline isn't an error to show raw
            if (/\bdeclined\b/i.test(`${out.stdout}\n${out.stderr}`))
                return false;
            if (!out.ok)
                throw new Error(lastLines(out.stderr || out.stdout) || 'owly send failed');
            return true;
        } finally {
            this._releaseRadio(user);
        }
    }

    // --- session D-Bus for the Nautilus plugin ---------------------------------

    _exportDBus() {
        this._dbusImpl = Gio.DBusExportedObject.wrapJSObject(OwlyGnomeIface, {
            SendFiles: uris => {
                const paths = uris.map(u => (u.includes('://') ? Gio.File.new_for_uri(u) : Gio.File.new_for_path(u)).get_path())
                    .filter(p => p);
                if (paths.length)
                    this.onSendFiles?.(paths);
            },
        });
        this._dbusImpl.export(Gio.DBus.session, '/io/github/audazschoen/OwlyGnome');
        this._nameId = Gio.bus_own_name_on_connection(Gio.DBus.session, 'io.github.audazschoen.OwlyGnome',
            Gio.BusNameOwnerFlags.NONE, null, null);
    }

    destroy() {
        this._cancellable.cancel();
        this._readyWaiters.splice(0).forEach(w => w.reject(new Error('disabled')));
        if (this._offTimer)
            GLib.Source.remove(this._offTimer);
        this._offTimer = 0;
        this._stopReceiveProcess();
        this._receiving = false;
        this._radioUsers.clear();
        const radio = this._radio;
        this._radio = null;
        radio?.send_signal(SIGINT);
        this._proxy.disconnectObject(this);
        if (this._nameId)
            Gio.bus_unown_name(this._nameId);
        this._nameId = 0;
        this._dbusImpl?.unexport();
        this._dbusImpl = null;
        this.disconnectAll();
    }
}

// --- subprocess helpers --------------------------------------------------------

function readChunks(stream, cancellable, onText) {
    const textDecoder = new ChunkDecoder();
    const next = () => stream.read_bytes_async(4096, GLib.PRIORITY_DEFAULT, cancellable, (s, res) => {
        let bytes;
        try {
            bytes = s.read_bytes_finish(res);
        } catch {
            return; // cancelled or closed
        }
        if (bytes.get_size() === 0)
            return;
        onText(textDecoder.decode(bytes.toArray()));
        next();
    });
    next();
}

function readAll(stream, cancellable) {
    return new Promise(resolve => {
        let text = '';
        const textDecoder = new ChunkDecoder();
        const next = () => stream.read_bytes_async(4096, GLib.PRIORITY_DEFAULT, cancellable, (s, res) => {
            let bytes;
            try {
                bytes = s.read_bytes_finish(res);
            } catch {
                resolve(text);
                return;
            }
            if (bytes.get_size() === 0) {
                resolve(text);
                return;
            }
            text += textDecoder.decode(bytes.toArray());
            next();
        });
        next();
    });
}

export function run(argv, cancellable = null) {
    return new Promise((resolve, reject) => {
        let proc;
        try {
            proc = Gio.Subprocess.new(argv, Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
        } catch (e) {
            reject(e);
            return;
        }
        proc.communicate_async(null, cancellable, (p, res) => {
            try {
                const [, out, err] = p.communicate_finish(res);
                resolve({
                    ok: p.get_successful(),
                    stdout: out ? decoder.decode(out.toArray()) : '',
                    stderr: err ? decoder.decode(err.toArray()) : '',
                });
            } catch (e) {
                reject(e);
            }
        });
    });
}

function lastLines(text, n = 4) {
    return (text ?? '').trim().split('\n').slice(-n).join('\n');
}
