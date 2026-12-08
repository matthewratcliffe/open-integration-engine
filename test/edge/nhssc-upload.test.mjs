import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const N = require('../../edge/js/nhssc-upload.js');

test('the file prefix selects the environment and anything else is invalid', () => {
    assert.deepEqual(N.classify('NHSSC_P_1_x.xml'), { valid: true, environment: 'P' });
    assert.deepEqual(N.classify('NHSSC_T_1_x.xml'), { valid: true, environment: 'T' });
    assert.equal(N.classify('nhssc_p_1.xml').valid, false);
    assert.equal(N.classify('order.xml').valid, false);
    assert.equal(N.classify(undefined).valid, false);
});

test('endpoints, with overrides', () => {
    assert.equal(N.endpointFor('P'), 'https://peppol.supplychain.nhs.uk/edi2/inbound/uploadfile');
    assert.equal(N.endpointFor('T'), 'https://testpeppol.supplychain.nhs.uk/EDI/Inbound/UploadFile');
    assert.equal(N.endpointFor('T', { test: 'https://t.example/up' }), 'https://t.example/up');
});

test('files are sent in ordinal name order and the input is not mutated', () => {
    const names = ['NHSSC_P_10_b.xml', 'NHSSC_P_02_a.xml', 'NHSSC_P_01_c.xml'];
    assert.deepEqual(N.sortNames(names), ['NHSSC_P_01_c.xml', 'NHSSC_P_02_a.xml', 'NHSSC_P_10_b.xml']);
    assert.equal(names[0], 'NHSSC_P_10_b.xml');
});

test('multipart part is named file, carries the file name and is application/xml', () => {
    const m = N.multipart('NHSSC_P_1_x.xml', 'BOUND');
    assert.equal(m.contentType, 'multipart/form-data; boundary=BOUND');
    assert.equal(m.accept, 'application/octet-stream');
    assert.equal(m.preamble, '--BOUND\r\nContent-Disposition: form-data; name="file"; filename="NHSSC_P_1_x.xml"\r\nContent-Type: application/xml\r\n\r\n');
    assert.equal(m.epilogue, '\r\n--BOUND--\r\n');
});

test('a quote or line break in the file name cannot break out of the header', () => {
    const m = N.multipart('a"b\r\nX: y.xml', 'B');
    assert.ok(!/filename="a"b/.test(m.preamble));
    assert.equal(m.preamble.split('\r\n').length, 5);
});

test('generated boundaries are different each time', () => {
    assert.notEqual(N.multipart('a.xml').boundary, N.multipart('a.xml').boundary);
});

test('status routing', () => {
    for (const code of [200, 201, 202]) assert.equal(N.routeStatus(code).outcome, 'processed', String(code));
    for (const code of [400, 409, 412]) assert.equal(N.routeStatus(code).outcome, 'errored', String(code));
    for (const code of [0, null, 408, 425, 429, 500, 502, 503, 504]) assert.equal(N.routeStatus(code).outcome, 'retry', String(code));
    for (const code of [401, 403, 404, 302]) assert.equal(N.routeStatus(code).outcome, 'hold', String(code));
});

test('the reply for link-trak is complete and the response is truncated', () => {
    const r = N.reply('NHSSC_P_1.xml', 'P', 412, 'x'.repeat(900));
    assert.equal(r.outcome, 'errored');
    assert.equal(r.httpStatus, 412);
    assert.equal(r.environment, 'P');
    assert.equal(r.response.length, 500);
    assert.equal(N.reply('f', 'T', undefined).httpStatus, null);
});
