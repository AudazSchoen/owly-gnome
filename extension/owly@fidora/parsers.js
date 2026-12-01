// Pure parsers for owly's CLI output. No Shell imports, so tests run under plain `gjs -m`.
//
// shortcut: these are written against strings found in owly 0.4.3's binary, not captured
// sessions; replace the heuristics once tests/fixtures/ holds real output (tools/capture.sh).

const PROMPT_END_RE = /accept\?\s*\[y\/N\]\s*$/i;
const PROMPT_MID_RE = /accept\?\s*\[y\/N\]\s*/i;
const WITHDRAWN_RE = /request was withdrawn/i;
const RECEIVED_RE = /\b(received|saved)\b/i;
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
            else if (RECEIVED_RE.test(line))
                events.push({type: 'received', text: line});
            else
                events.push({type: 'line', text: line});
            this._recent.push(line);
            if (this._recent.length > CONTEXT_LINES)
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

const BROWSE_NOISE_RE = /^(browsing|looking|searching|scanning|sending|no receivers?|found \d+|waiting)\b|(\.\.\.|…)$/i;

// Receiver names from `owly browse` stdout: the first column of each non-status line.
export function parseBrowse(stdout) {
    const names = [];
    for (const raw of stdout.split('\n')) {
        const line = raw.trim();
        if (!line || BROWSE_NOISE_RE.test(line))
            continue;
        const name = line.split(/\t| {2,}/)[0].trim();
        if (name && !names.includes(name))
            names.push(name);
    }
    return names;
}

// "mode      exclusive, channel 6" in `owly doctor` / Probe() output.
export function isExclusiveMode(doctorText) {
    return /^\s*mode\s+(exclusive|active monitor)/im.test(doctorText ?? '');
}
