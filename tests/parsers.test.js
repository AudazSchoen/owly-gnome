// Run: gjs -m tests/parsers.test.js
import {ReceiveParser, parseBrowse, isExclusiveMode} from '../extension/owly@fidora/parsers.js';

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
    eq(p.feed('received photo.jpg into /home/u/Downloads\n'),
        [{type: 'received', text: 'received photo.jpg into /home/u/Downloads'}], 'received line');
    eq(p.feed('the request was withdrawn\n'), [{type: 'withdrawn', text: 'the request was withdrawn'}], 'withdrawn line');
}

// Browse output.
eq(parseBrowse("Browsing for 10 s...\nJane's iPhone\t1a2b3c\nMac  aa:bb:cc\n\nJane's iPhone\n"),
    ["Jane's iPhone", 'Mac'], 'browse names, deduped, noise dropped');
eq(parseBrowse(''), [], 'browse empty');

// Doctor output from this machine.
eq(isExclusiveMode('station   wlo1 (iwlwifi)\nmode      exclusive, channel 6\n'), true, 'exclusive');
eq(isExclusiveMode('mode      shared, channel 44'), false, 'shared');

if (failed) {
    print(`${failed} failed`);
    imports.system.exit(1);
}
print('all parser tests passed');
