// Pure parsers for owly's CLI output. No Shell imports, so tests run under plain `gjs -m`.
//
// Checked against real owly 0.4.3 output in tests/fixtures/ (tools/capture.sh).
// The "withdrawn", "timed out" and "transfer failed" lines come from owly's source
// (crates/owly-cli/src/airdrop.rs), not a capture. owly answers the prompt or waits 15 s
// before printing anything else.

const PROMPT_END_RE = /accept\?\s*\[y\/N\]\s*$/i;
const PROMPT_MID_RE = /accept\?\s*\[y\/N\]\s*/i;
const WITHDRAWN_RE = /request was withdrawn/i;
const TIMED_OUT_RE = /^timed out$/; // no answer within 15 s: owly dropped the request
const FAILED_RE = /^transfer failed: /; // after Accept: cut off or reset; owly deletes the partial files
const RECEIVED_RE = /^\//; // owly prints each saved file's absolute path
const REQUEST_START_RE = /wants to send:?$/; // `"<name>" ("<model>") wants to send:`
const CONTEXT_LINES = 4;

// Turns the merged stdout/stderr of `owly receive` into events.
// The prompt has no trailing newline, so the partial last line is checked after every chunk.
export class ReceiveParser {
    constructor() {
        this._buf = '';
        this._recent = []; // lines since the last prompt, for the request description
    }

    feed(text) {
        const events = [];
        this._buf += text;
        const lines = this._buf.split('\n');
        this._buf = lines.pop();

        for (let i = 0; i < lines.length; i++) {
            // A prompt followed by more output on the same line ("… accept? [y/N] the request was withdrawn").
            const mid = lines[i].match(PROMPT_MID_RE);
            if (mid) {
                events.push(this._prompt(lines[i].slice(0, mid.index)));
                lines[i] = lines[i].slice(mid.index + mid[0].length);
                i--;
                continue;
            }
            const line = lines[i].trim();
            if (!line)
                continue;
            if (WITHDRAWN_RE.test(line))
                events.push({type: 'withdrawn', text: line});
            else if (TIMED_OUT_RE.test(line))
                events.push({type: 'timed-out', text: line});
            else if (FAILED_RE.test(line))
                events.push({type: 'failed', text: line});
            else if (RECEIVED_RE.test(line))
                events.push({type: 'received', text: line});
            else
                events.push({type: 'line', text: line});
            if (REQUEST_START_RE.test(line))
                this._recent = []; // drop the startup lines ("receiving as …", "seen by …")
            this._recent.push(line);
            // A request keeps all its lines (sender + every file); other context is capped.
            if (this._recent.length > CONTEXT_LINES && !REQUEST_START_RE.test(this._recent[0]))
                this._recent.shift();
        }

        if (PROMPT_END_RE.test(this._buf)) {
            events.push(this._prompt(this._buf.replace(PROMPT_END_RE, '')));
            this._buf = '';
        }
        return events;
    }

    _prompt(head) {
        head = head.replace(/[\s,:;-]+$/, '').trim();
        const text = head || this._recent.join('\n') || 'Someone nearby';
        this._recent = [];
        return {type: 'prompt', text};
    }
}

// GJS's TextDecoder has no {stream: true}, so hold back a UTF-8 sequence split across chunks.
export class ChunkDecoder {
    constructor() {
        this._decoder = new TextDecoder();
        this._rest = new Uint8Array(0);
    }

    decode(chunk) {
        const bytes = new Uint8Array(this._rest.length + chunk.length);
        bytes.set(this._rest);
        bytes.set(chunk, this._rest.length);
        let cut = bytes.length;
        // Walk back over continuation bytes to the lead byte of the last sequence.
        for (let i = bytes.length - 1; i >= Math.max(0, bytes.length - 4); i--) {
            if ((bytes[i] & 0xc0) === 0x80)
                continue;
            const need = bytes[i] >= 0xf0 ? 4 : bytes[i] >= 0xe0 ? 3 : bytes[i] >= 0xc0 ? 2 : 1;
            if (bytes.length - i < need)
                cut = i;
            break;
        }
        this._rest = bytes.slice(cut);
        return this._decoder.decode(bytes.subarray(0, cut));
    }
}

// Receiver names from `owly browse` stdout, one per line: <service id>   "<name>" ([<addr>]:<port>)
export function parseBrowse(stdout) {
    const names = [];
    for (const line of stdout.split('\n')) {
        const name = line.match(/^\s*\S+\s+"(.+)"/)?.[1];
        if (name && !names.includes(name))
            names.push(name);
    }
    return names;
}

// "mode      exclusive, channel 6" in `owly doctor` / Probe() output.
export function isExclusiveMode(doctorText) {
    return /^\s*mode\s+(exclusive|active monitor)/im.test(doctorText ?? '');
}
