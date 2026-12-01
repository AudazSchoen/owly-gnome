// Run: gjs -m tests/parsers.test.js
import GLib from 'gi://GLib';
import {ReceiveParser, ChunkDecoder, parseBrowse, isExclusiveMode} from '../extension/owly-gnome@audazschoen.github.io/parsers.js';

let failed = 0;
function eq(actual, expected, what) {
    const a = JSON.stringify(actual), e = JSON.stringify(expected);
    if (a !== e) {
        failed++;
        print(`FAIL ${what}\n  got:      ${a}\n  expected: ${e}`);
    }
}

// Prompt on one line, delivered in two chunks without a trailing newline.
{
    const p = new ReceiveParser();
    eq(p.feed("Jane's iPhone wants to send photo.jpg (2.4 MB), acc"), [], 'partial prompt waits');
    eq(p.feed('ept? [y/N] '), [{type: 'prompt', text: "Jane's iPhone wants to send photo.jpg (2.4 MB)"}], 'prompt split across chunks');
}

// Prompt with the details on earlier lines.
{
    const p = new ReceiveParser();
    const ev = p.feed('listening on awdl0\nFrom: Jane\nFiles: a.jpg\naccept? [y/N] ');
    eq(ev.at(-1), {type: 'prompt', text: 'listening on awdl0\nFrom: Jane\nFiles: a.jpg'}, 'prompt uses context lines');
}

// Withdrawn and received lines.
{
    const p = new ReceiveParser();
    eq(p.feed('x accept? [y/N] the request was withdrawn\n'),
        [{type: 'prompt', text: 'x'}, {type: 'withdrawn', text: 'the request was withdrawn'}],
        'prompt then withdrawn on the same line');
    eq(p.feed('the request was withdrawn\n'), [{type: 'withdrawn', text: 'the request was withdrawn'}], 'withdrawn line');
    // owly 0.4.3 on no answer: eprintln!("\ntimed out") after the prompt, then usually withdrawn.
    eq(p.feed('x accept? [y/N] \ntimed out\nthe request was withdrawn\n').map(e => e.type),
        ['prompt', 'timed-out', 'withdrawn'], 'prompt timed out');
    // Cancelled mid-transfer, after Accept: eprintln!("transfer failed: {reason}").
    eq(p.feed('transfer failed: truncated body\n'), [{type: 'failed', text: 'transfer failed: truncated body'}],
        'transfer failed');
}

// Five files, as owly's source prints them: the sender line survives the context cap.
{
    const files = [1, 2, 3, 4, 5].map(n => `  "IMG_${n}.HEIC" public.heic ${n}00 bytes`);
    const ev = new ReceiveParser().feed(`seen by [fe80::1%23]:5\n"Jane’s iPhone" ("iPhone") wants to send:\n${files.join('\n')}\naccept? [y/N] `);
    eq(ev.at(-1), {type: 'prompt', text: ['"Jane’s iPhone" ("iPhone") wants to send:', ...files.map(f => f.trim())].join('\n')},
        'many files keep the sender');
}

// Real receive capture (one accepted, one declined), fed in 7-byte chunks like a pipe.
{
    const log = GLib.file_get_contents('tests/fixtures/receive.log')[1];
    const p = new ReceiveParser(), d = new ChunkDecoder(), ev = [];
    for (let i = 0; i < log.length; i += 7)
        ev.push(...p.feed(d.decode(log.subarray(i, i + 7))));
    const request = '"Jane’s iPhone" ("iPhone") wants to send:\n"IMG_1472.jpg" public.jpeg 4206572 bytes';
    eq(ev.filter(e => e.type !== 'line'), [
        {type: 'prompt', text: request},
        {type: 'received', text: '/tmp/IMG_1472.jpg'},
        {type: 'prompt', text: request},
    ], 'receive fixture');
}

// Browse output: real capture from owly 0.4.3 (run from the repo root), plus a duplicate.
{
    const real = new TextDecoder().decode(GLib.file_get_contents('tests/fixtures/browse.stdout')[1]);
    eq(parseBrowse(real), ['Jane’s iPhone'], 'browse fixture');
    eq(parseBrowse(`${real}${real}trying AWDL peer 02:00:00:00:00:01\n`), ['Jane’s iPhone'], 'browse deduped, noise dropped');
}
eq(parseBrowse('02:00:00:00:00:01 "Jane’s iPhone" ([fe80::1%20]:8770)\n'),
    ['Jane’s iPhone'], 'browse line keyed by AWDL address');
eq(parseBrowse(''), [], 'browse empty');

// A 3-byte ’ split across chunks decodes once, intact.
{
    const bytes = new TextEncoder().encode('Jane’s accept? [y/N] ');
    const d = new ChunkDecoder();
    eq(d.decode(bytes.subarray(0, 6)) + d.decode(bytes.subarray(6, 7)) + d.decode(bytes.subarray(7)),
        'Jane’s accept? [y/N] ', 'utf-8 split across chunks');
    eq(new ChunkDecoder().decode(new TextEncoder().encode('a😀')), 'a😀', 'complete 4-byte char not held back');
}

// Doctor output from this machine.
eq(isExclusiveMode('station   wlo1 (iwlwifi)\nmode      exclusive, channel 6\n'), true, 'exclusive');
eq(isExclusiveMode('mode      shared, channel 44'), false, 'shared');

if (failed) {
    print(`${failed} failed`);
    imports.system.exit(1);
}
print('all parser tests passed');
