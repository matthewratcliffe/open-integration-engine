/*
 * Hl7Batch
 *
 * Plain ES5 so the same file runs as an OIE code template (Rhino) and under node --test.
 * Nothing here touches Java; the channel templates in edge/channels do the I/O.
 */
var Hl7Batch = (function () {
    var CR = '\r';

    function pad(n, width) {
        var s = String(n);
        while (s.length < width) {
            s = '0' + s;
        }
        return s;
    }

    /** Local-time stamp. 'yyyyMMddHHmmss' (default) or 'yyMMddHHmm', the legacy extracts' 10-digit form. */
    function timestamp(date, format) {
        var d = date || new Date();
        var yyyy = pad(d.getFullYear(), 4);
        var rest = pad(d.getMonth() + 1, 2) + pad(d.getDate(), 2) + pad(d.getHours(), 2) + pad(d.getMinutes(), 2);
        if (format === 'yyMMddHHmm') {
            return yyyy.slice(2) + rest;
        }
        return yyyy + rest + pad(d.getSeconds(), 2);
    }

    /** One message, segments separated by CR, no trailing CR. Throws on anything that is not an HL7 message. */
    function normaliseMessage(message) {
        var text = String(message).replace(/\r\n|\n/g, CR).replace(/\r+$/, '');
        if (text.indexOf('MSH|') !== 0) {
            throw new Error('Not an HL7 message: it must start with MSH|');
        }
        return text;
    }

    function field(value) {
        return value === undefined || value === null ? '' : String(value).replace(/[\r\n]/g, ' ');
    }

    /**
     * Wraps messages in a file (FHS) and one batch (BHS) with the BTS and FTS trailers.
     * Returns null when there are no messages: the legacy extracts delete an empty file
     * rather than hand an empty batch to the receiver, and so does this.
     *
     * opts: sendingApplication, sendingFacility, receivingApplication, receivingFacility,
     *       date, timestampFormat, fileName, fileComment, batchComment,
     *       fileControlId, batchControlId.
     */
    function wrap(messages, opts) {
        var o = opts || {};
        if (!messages || messages.length === 0) {
            return null;
        }
        var ts = timestamp(o.date, o.timestampFormat);
        var head = [field(o.sendingApplication), field(o.sendingFacility),
                    field(o.receivingApplication), field(o.receivingFacility), ts];
        var fhs = ['FHS', '^~\\&'].concat(head, ['', field(o.fileName), field(o.fileComment),
                    field(o.fileControlId)]).join('|');
        var bhs = ['BHS', '^~\\&'].concat(head, ['', '', field(o.batchComment),
                    field(o.batchControlId)]).join('|');
        var lines = [fhs, bhs];
        for (var i = 0; i < messages.length; i++) {
            lines.push(normaliseMessage(messages[i]));
        }
        lines.push('BTS|' + messages.length);
        lines.push('FTS|1');
        return lines.join(CR) + CR;
    }

    /** True for text that begins with a file or batch header. */
    function isBatch(text) {
        return /^(FHS|BHS)\|/.test(String(text).replace(/^\s+/, ''));
    }

    /**
     * The inverse, used to check what is about to be written and by tests. The engine's own
     * HL7 batch handling does this for a Reader; this returns the messages and the declared counts.
     */
    function unwrap(text) {
        var segments = String(text).split(/\r\n|\r|\n/);
        var messages = [];
        var current = null;
        var declared = null;
        var files = null;
        for (var i = 0; i < segments.length; i++) {
            var seg = segments[i];
            if (seg === '') {
                continue;
            }
            var id = seg.substring(0, 3);
            if (id === 'FHS' || id === 'BHS') {
                continue;
            }
            if (id === 'BTS') {
                declared = parseInt(seg.split('|')[1], 10);
                continue;
            }
            if (id === 'FTS') {
                files = parseInt(seg.split('|')[1], 10);
                continue;
            }
            if (id === 'MSH') {
                current = [seg];
                messages.push(current);
            } else if (current) {
                current.push(seg);
            } else {
                throw new Error('Segment ' + id + ' outside any message');
            }
        }
        var out = [];
        for (var m = 0; m < messages.length; m++) {
            out.push(messages[m].join(CR));
        }
        return { messages: out, declaredMessages: declared, declaredBatches: files,
                 consistent: declared === out.length && files === 1 };
    }

    /** HTRAK_ORU_<timestamp>.HL7 by default. A run inside the same minute collides on 'yyMMddHHmm'. */
    function fileName(prefix, date, format, extension) {
        return (prefix || 'HTRAK_ORU') + '_' + timestamp(date, format) + '.' + (extension || 'HL7');
    }

    return { timestamp: timestamp, wrap: wrap, unwrap: unwrap, isBatch: isBatch,
             normaliseMessage: normaliseMessage, fileName: fileName };
})();
if (typeof module !== 'undefined' && module.exports) {
    module.exports = Hl7Batch;
}
