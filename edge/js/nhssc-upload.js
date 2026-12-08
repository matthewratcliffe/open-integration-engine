/*
 * NhsscUpload
 *
 * Plain ES5 so the same file runs as an OIE code template (Rhino) and under node --test.
 * Nothing here touches Java; the channel templates in edge/channels do the I/O.
 */
var NhsscUpload = (function () {
    var PROD_URL = 'https://peppol.supplychain.nhs.uk/edi2/inbound/uploadfile';
    var TEST_URL = 'https://testpeppol.supplychain.nhs.uk/EDI/Inbound/UploadFile';

    /** NHSSC_P_ selects production and NHSSC_T_ test; any other name is invalid. */
    function classify(fileName) {
        var name = String(fileName || '');
        if (name.indexOf('NHSSC_P_') === 0) {
            return { valid: true, environment: 'P' };
        }
        if (name.indexOf('NHSSC_T_') === 0) {
            return { valid: true, environment: 'T' };
        }
        return { valid: false, environment: null };
    }

    /** Ordinal sort: order numbers rise within an org unit, so name order is send order. */
    function sortNames(names) {
        return names.slice().sort(function (a, b) {
            return a < b ? -1 : a > b ? 1 : 0;
        });
    }

    function endpointFor(environment, overrides) {
        var o = overrides || {};
        return environment === 'P' ? (o.production || PROD_URL) : (o.test || TEST_URL);
    }

    function newBoundary() {
        var s = '';
        for (var i = 0; i < 24; i++) {
            s += Math.floor(Math.random() * 16).toString(16);
        }
        return '----HRSBoundary' + s;
    }

    /**
     * The bytes that go before and after the file in a multipart/form-data body. The file part is
     * named "file" and carries the original file name, as NHSSC_Send_XML.exe sends it, which is why
     * this is built here and the HTTP Sender's multipart mode (random part and file name) is not used.
     * The file's own bytes go between preamble and epilogue untouched.
     */
    function multipart(fileName, boundary) {
        var b = boundary || newBoundary();
        var safe = String(fileName).replace(/["\r\n]/g, '%22');
        return {
            boundary: b,
            contentType: 'multipart/form-data; boundary=' + b,
            accept: 'application/octet-stream',
            preamble: '--' + b + '\r\nContent-Disposition: form-data; name="file"; filename="' + safe
                    + '"\r\nContent-Type: application/xml\r\n\r\n',
            epilogue: '\r\n--' + b + '--\r\n'
        };
    }

    /**
     * What to do with a file given the HTTP status NHSSC answered with.
     *   processed  accepted; the file is done
     *   errored    NHSSC rejected this file (400 bad request, 409 conflict, 412 precondition failed);
     *              resending the same file cannot succeed, so it is parked and reported
     *   retry      NHSSC or the network could not take it now (408, 425, 429, 5xx, no answer); keep the file
     *   hold       anything else (401, 403, other 4xx, 3xx): keep the file and raise it, a credential or
     *              routing fault is not the file's fault
     */
    function routeStatus(status) {
        var code = status === null || status === undefined ? 0 : Number(status);
        if (code >= 200 && code < 300) {
            return { outcome: 'processed', reason: 'accepted (' + code + ')' };
        }
        if (code === 400) {
            return { outcome: 'errored', reason: 'Bad Request (400)' };
        }
        if (code === 409) {
            return { outcome: 'errored', reason: 'Conflict (409)' };
        }
        if (code === 412) {
            return { outcome: 'errored', reason: 'Precondition Failed (412)' };
        }
        if (code === 0 || code === 408 || code === 425 || code === 429 || code >= 500) {
            return { outcome: 'retry', reason: code === 0 ? 'no response' : 'transient (' + code + ')' };
        }
        return { outcome: 'hold', reason: 'unexpected status ' + code };
    }

    /** The reply posted to link-trak's OIE callback for one file. */
    function reply(fileName, environment, status, bodySnippet) {
        var route = routeStatus(status);
        return {
            fileName: fileName,
            environment: environment,
            httpStatus: status === undefined ? null : status,
            outcome: route.outcome,
            reason: route.reason,
            response: bodySnippet ? String(bodySnippet).substring(0, 500) : ''
        };
    }

    return { PROD_URL: PROD_URL, TEST_URL: TEST_URL, classify: classify, sortNames: sortNames,
             endpointFor: endpointFor, multipart: multipart, routeStatus: routeStatus, reply: reply };
})();
if (typeof module !== 'undefined' && module.exports) {
    module.exports = NhsscUpload;
}
