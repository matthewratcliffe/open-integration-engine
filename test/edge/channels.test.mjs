import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'edge', 'channels');
const files = readdirSync(dir).filter((f) => f.endsWith('.xml'));
const unescape = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** A small well-formedness check: balanced tags, one root. Enough for generated, comment-free XML. */
function wellFormed(xml) {
    const body = xml.replace(/^<\?xml[^>]*\?>\s*/, '');
    const stack = [];
    const tag = /<(\/?)([A-Za-z_][\w.:-]*)([^>]*?)(\/?)>/g;
    let m, last = 0, roots = 0;
    while ((m = tag.exec(body)) !== null) {
        if (m.index > last && stack.length === 0 && body.slice(last, m.index).trim() !== '') return false;
        last = tag.lastIndex;
        if (m[1] === '/') {
            if (stack.pop() !== m[2]) return false;
        } else if (m[4] !== '/') {
            if (stack.length === 0) roots++;
            stack.push(m[2]);
        }
    }
    return stack.length === 0 && roots === 1 && !/<[^>]*$/.test(body.slice(last));
}

test('there is a template for each flow', () => {
    assert.deepEqual(files.sort(), [
        'htrak-cert-expiry-check.xml', 'htrak-ftps-pull-example.xml', 'htrak-hl7-batch-file-writer.xml',
        'htrak-nhssc-upload.xml', 'htrak-pdf-render.xml', 'htrak-pdf-spool-to-smb.xml']);
});

for (const file of files) {
    const xml = readFileSync(join(dir, file), 'utf8');

    test(file + ' is well formed and labelled unvalidated', () => {
        assert.ok(wellFormed(xml), 'unbalanced XML');
        assert.match(xml, /<description>UNVALIDATED TEMPLATE/);
        assert.match(xml, /<channel version="4\.6\.0">/);
    });

    test(file + ' embeds scripts that parse', () => {
        const scripts = [...xml.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => unescape(m[1]));
        for (const script of scripts) {
            assert.doesNotThrow(() => new Function(script), 'script does not compile');
        }
    });

    test(file + ' keeps secrets out of the XML', () => {
        assert.ok(!/<(hmacSecret|password|keyStorePassword)>(?!\$\{|<)[^<]+</.test(xml), 'literal secret value');
    });
}

test('channel ids are unique', () => {
    const ids = files.map((f) => /<id>([^<]+)<\/id>/.exec(readFileSync(join(dir, f), 'utf8'))[1]);
    assert.equal(new Set(ids).size, ids.length);
});
