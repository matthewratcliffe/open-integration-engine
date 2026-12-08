/*
 * CertExpiry
 *
 * Plain ES5 so the same file runs as an OIE code template (Rhino) and under node --test.
 * Nothing here touches Java; the channel templates in edge/channels do the I/O.
 */
var CertExpiry = (function () {
    var DAY = 24 * 60 * 60 * 1000;

    /** ok, warning (inside warnDays), critical (inside criticalDays) or expired. */
    function status(notAfterMillis, nowMillis, warnDays, criticalDays) {
        var days = Math.floor((notAfterMillis - nowMillis) / DAY);
        var level = 'ok';
        if (notAfterMillis <= nowMillis) {
            level = 'expired';
        } else if (days < (criticalDays === undefined ? 7 : criticalDays)) {
            level = 'critical';
        } else if (days < (warnDays === undefined ? 30 : warnDays)) {
            level = 'warning';
        }
        return { level: level, daysLeft: days };
    }

    function describe(entry) {
        var when = entry.daysLeft < 0 ? 'expired ' + (-entry.daysLeft) + ' day(s) ago'
                : 'expires in ' + entry.daysLeft + ' day(s)';
        return entry.alias + ' (' + entry.subject + ') ' + when + ' [' + entry.level + ']';
    }

    /**
     * Raises one error listing every certificate that is not ok, or returns the lines to log. Throwing
     * is the alert: the engine's default "Connector errors (all channels)" alert fires on a source
     * connector error and copies it to the Alert inbox channel, which is the alert mechanism this stack
     * already has.
     */
    function check(entries, nowMillis, warnDays, criticalDays) {
        var problems = [];
        var lines = [];
        for (var i = 0; i < entries.length; i++) {
            var e = entries[i];
            var s = status(e.notAfter, nowMillis, warnDays, criticalDays);
            var full = { alias: e.alias, subject: e.subject, level: s.level, daysLeft: s.daysLeft };
            lines.push(describe(full));
            if (s.level !== 'ok') {
                problems.push(describe(full));
            }
        }
        return { lines: lines, problems: problems,
                 message: problems.length ? 'Certificate expiry: ' + problems.join('; ') : '' };
    }

    return { status: status, check: check, describe: describe };
})();
if (typeof module !== 'undefined' && module.exports) {
    module.exports = CertExpiry;
}
