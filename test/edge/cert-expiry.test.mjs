import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const C = require('../../edge/js/cert-expiry.js');

const DAY = 86400000;
const NOW = Date.UTC(2026, 11, 8);

test('levels by days remaining', () => {
    assert.deepEqual(C.status(NOW + 90 * DAY, NOW), { level: 'ok', daysLeft: 90 });
    assert.equal(C.status(NOW + 29 * DAY, NOW).level, 'warning');
    assert.equal(C.status(NOW + 30 * DAY, NOW).level, 'ok');
    assert.equal(C.status(NOW + 6 * DAY, NOW).level, 'critical');
    assert.equal(C.status(NOW - 1, NOW).level, 'expired');
    assert.equal(C.status(NOW, NOW).level, 'expired');
});

test('thresholds are configurable', () => {
    assert.equal(C.status(NOW + 40 * DAY, NOW, 60, 14).level, 'warning');
    assert.equal(C.status(NOW + 10 * DAY, NOW, 60, 14).level, 'critical');
});

test('check lists every certificate but only the failing ones are problems', () => {
    const r = C.check([
        { alias: 'sjog', subject: 'CN=SJGHC hTrak Service', notAfter: NOW + 5 * DAY },
        { alias: 'peer', subject: 'CN=Peer', notAfter: NOW + 400 * DAY },
        { alias: 'old', subject: 'CN=Old', notAfter: NOW - 3 * DAY }
    ], NOW);
    assert.equal(r.lines.length, 3);
    assert.equal(r.problems.length, 2);
    assert.match(r.message, /sjog \(CN=SJGHC hTrak Service\) expires in 5 day\(s\) \[critical\]/);
    assert.match(r.message, /old \(CN=Old\) expired 3 day\(s\) ago \[expired\]/);
    assert.ok(!r.message.includes('peer'));
});

test('no problems gives an empty message so the channel does not raise', () => {
    assert.equal(C.check([{ alias: 'a', subject: 's', notAfter: NOW + 365 * DAY }], NOW).message, '');
});
