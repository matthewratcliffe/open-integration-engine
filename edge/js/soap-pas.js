/*
 * SoapPas
 *
 * Plain ES5 so the same file runs as an OIE code template (Rhino) and under node --test.
 * Nothing here touches Java; the channel templates in edge/channels do the I/O.
 */
var SoapPas = (function () {
    var DEFAULT_BATCH = 200;
    var MAX_RECEIVED_BYTES = 1024000;
    var TEMPURI = 'http://tempuri.org/';
    var DATA = 'http://schemas.datacontract.org/2004/07/HTRAKServiceFramework';

    /** Slices of at most size items, in order. A non-positive or non-numeric size reverts to 200. */
    function chunk(items, size) {
        var n = Number(size);
        if (!(n > 0)) {
            n = DEFAULT_BATCH;
        }
        var out = [];
        for (var i = 0; i < items.length; i += n) {
            out.push(items.slice(i, i + n));
        }
        return out;
    }

    function xml(s) {
        return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    /**
     * The GetPasData body from the PASExtract WSDL: request = ArrayOfHTRAKRequest, each with Division,
     * URN and VisitNumber in the data contract's (alphabetical) order.
     */
    function getPasDataBody(requests) {
        var items = '';
        for (var i = 0; i < requests.length; i++) {
            items += '<d:HTRAKRequest><d:Division>' + xml(requests[i].division || '') + '</d:Division><d:URN>'
                   + xml(requests[i].urn) + '</d:URN><d:VisitNumber>' + xml(requests[i].visitNumber)
                   + '</d:VisitNumber></d:HTRAKRequest>';
        }
        return '<GetPasData xmlns="' + TEMPURI + '"><request xmlns:d="' + DATA + '">' + items + '</request></GetPasData>';
    }

    function unxml(s) {
        return String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
    }

    function element(block, name) {
        var m = new RegExp('<(?:[A-Za-z0-9]+:)?' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[A-Za-z0-9]+:)?' + name + '>').exec(block);
        return m ? unxml(m[1]) : '';
    }

    /** HTRAKResponse entries from a GetPasDataResponse: ClaimType, HealthFund, URNO, VisitNumber. */
    function parseGetPasDataResponse(text) {
        var out = [];
        var re = /<(?:[A-Za-z0-9]+:)?HTRAKResponse(?:\s[^>]*)?>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?HTRAKResponse>/g;
        var m;
        while ((m = re.exec(text)) !== null) {
            out.push({ claimType: element(m[1], 'ClaimType'), healthFund: element(m[1], 'HealthFund'),
                       urno: element(m[1], 'URNO'), visitNumber: element(m[1], 'VisitNumber') });
        }
        return out;
    }

    /** Throws when a response is larger than the service binding's maxReceivedMessageSize (1 024 000 bytes). */
    function checkReceiveCap(byteLength, cap) {
        var limit = cap || MAX_RECEIVED_BYTES;
        if (byteLength > limit) {
            throw new Error('Response of ' + byteLength + ' bytes exceeds the ' + limit
                    + ' byte receive cap; use a smaller batch');
        }
    }

    return { DEFAULT_BATCH: DEFAULT_BATCH, MAX_RECEIVED_BYTES: MAX_RECEIVED_BYTES, chunk: chunk,
             getPasDataBody: getPasDataBody, parseGetPasDataResponse: parseGetPasDataResponse, checkReceiveCap: checkReceiveCap };
})();
if (typeof module !== 'undefined' && module.exports) {
    module.exports = SoapPas;
}
