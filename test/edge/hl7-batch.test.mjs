import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const Hl7Batch = require('../../edge/js/hl7-batch.js');

const MSG1 = 'MSH|^~\\&|ETRAK|SITE|HNAM|HOSP|2612080930||ORU^R01|1|P|2.3\rPID|1||123^^^SITE\rOBR|1|||X';
const MSG2 = 'MSH|^~\\&|ETRAK|SITE|HNAM|HOSP|2612080930||ORU^R01|2|P|2.3\nPID|1||456^^^SITE';
const D = new Date(2026, 11, 8, 9, 30, 15);

test('timestamps in both formats', () => {
    assert.equal(Hl7Batch.timestamp(D), '20261208093015');
    assert.equal(Hl7Batch.timestamp(D, 'yyMMddHHmm'), '2612080930');
});

test('file name follows HTRAK_ORU_<timestamp>.HL7', () => {
    assert.equal(Hl7Batch.fileName('HTRAK_ORU', D, 'yyMMddHHmm'), 'HTRAK_ORU_2612080930.HL7');
    assert.equal(Hl7Batch.fileName(undefined, D), 'HTRAK_ORU_20261208093015.HL7');
});

test('wrap emits FHS, BHS, the messages, BTS and FTS with CR terminators', () => {
    const out = Hl7Batch.wrap([MSG1, MSG2], { sendingApplication: 'HRS', receivingApplication: 'HNAM', date: D });
    const segs = out.split('\r');
    assert.equal(segs[0], 'FHS|^~\\&|HRS||HNAM||20261208093015||||');
    assert.equal(segs[1], 'BHS|^~\\&|HRS||HNAM||20261208093015||||');
    assert.equal(segs[2].slice(0, 4), 'MSH|');
    assert.equal(segs[segs.length - 3], 'BTS|2');
    assert.equal(segs[segs.length - 2], 'FTS|1');
    assert.equal(segs[segs.length - 1], '');
    assert.ok(!out.includes('\n'), 'segments are CR separated, never LF');
});

test('wrap then unwrap returns the same messages and a consistent count', () => {
    const out = Hl7Batch.wrap([MSG1, MSG2], { date: D });
    const back = Hl7Batch.unwrap(out);
    assert.equal(back.messages.length, 2);
    assert.equal(back.messages[0], Hl7Batch.normaliseMessage(MSG1));
    assert.equal(back.messages[1], Hl7Batch.normaliseMessage(MSG2));
    assert.equal(back.consistent, true);
    assert.ok(Hl7Batch.isBatch(out));
});

test('an empty batch is null so no file is written', () => {
    assert.equal(Hl7Batch.wrap([], { date: D }), null);
    assert.equal(Hl7Batch.wrap(undefined, { date: D }), null);
});

test('input that is not an HL7 message is refused', () => {
    assert.throws(() => Hl7Batch.wrap(['PID|1'], { date: D }), /MSH/);
});

test('a tampered count is reported as inconsistent', () => {
    const out = Hl7Batch.wrap([MSG1, MSG2], { date: D }).replace('BTS|2', 'BTS|3');
    assert.equal(Hl7Batch.unwrap(out).consistent, false);
});

test('control ids and names are carried and stripped of line breaks', () => {
    const out = Hl7Batch.wrap([MSG1], { date: D, fileName: 'f\n1', fileControlId: 'F1', batchControlId: 'B1' });
    assert.match(out, /^FHS\|\^~\\&\|\|\|\|\|20261208093015\|\|f 1\|\|F1\r/);
    assert.match(out, /\rBHS\|[^\r]*\|B1\r/);
});
