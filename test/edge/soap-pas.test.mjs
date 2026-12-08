import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const S = require('../../edge/js/soap-pas.js');

test('chunking into batches of 200 keeps order and the remainder', () => {
    const items = Array.from({ length: 450 }, (_, i) => i);
    const parts = S.chunk(items);
    assert.deepEqual(parts.map(p => p.length), [200, 200, 50]);
    assert.equal(parts[1][0], 200);
});

test('a bad batch size reverts to 200 like the legacy limit parameter', () => {
    assert.equal(S.chunk(new Array(300).fill(1), 'x').length, 2);
    assert.equal(S.chunk(new Array(300).fill(1), -5).length, 2);
    assert.equal(S.chunk(new Array(300).fill(1), 100).length, 3);
    assert.deepEqual(S.chunk([], 200), []);
});

test('request body follows the PASExtract WSDL and escapes values', () => {
    const body = S.getPasDataBody([{ division: 'WA', urn: '1<2', visitNumber: 'V&1' }]);
    assert.ok(body.startsWith('<GetPasData xmlns="http://tempuri.org/"><request xmlns:d="http://schemas.datacontract.org/2004/07/HTRAKServiceFramework">'));
    assert.ok(body.includes('<d:Division>WA</d:Division><d:URN>1&lt;2</d:URN><d:VisitNumber>V&amp;1</d:VisitNumber>'));
});

test('response parsing', () => {
    const xml = '<GetPasDataResponse xmlns="http://tempuri.org/"><GetPasDataResult xmlns:a="x">'
        + '<a:HTRAKResponse><a:ClaimType>Private</a:ClaimType><a:HealthFund>BUPA &amp; Co</a:HealthFund><a:URNO>1</a:URNO><a:VisitNumber>9</a:VisitNumber></a:HTRAKResponse>'
        + '<a:HTRAKResponse><a:ClaimType>Patient Not Found</a:ClaimType><a:HealthFund/><a:URNO>2</a:URNO><a:VisitNumber>8</a:VisitNumber></a:HTRAKResponse>'
        + '</GetPasDataResult></GetPasDataResponse>';
    const out = S.parseGetPasDataResponse(xml);
    assert.equal(out.length, 2);
    assert.deepEqual(out[0], { claimType: 'Private', healthFund: 'BUPA & Co', urno: '1', visitNumber: '9' });
    assert.equal(out[1].claimType, 'Patient Not Found');
    assert.equal(out[1].healthFund, '');
});

test('the 1 MB receive cap', () => {
    assert.doesNotThrow(() => S.checkReceiveCap(1024000));
    assert.throws(() => S.checkReceiveCap(1024001), /receive cap/);
    assert.throws(() => S.checkReceiveCap(11, 10), /10 byte/);
});
