#!/usr/bin/env bash
# Runs the scripts embedded in edge/channels under Rhino 1.7.13 (the engine's own jar), with the
# engine's Apache HttpClient on the class path, as a channel script sees it.
#   OIE_HOME=/path/to/engine ./test/edge/rhino/run.sh     (a directory holding server-lib/)
# Needs a JDK (javac, keytool). Regenerate the templates first: node edge/tools/build-channels.mjs
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "${HERE}/../../.." && pwd)"
: "${OIE_HOME:?set OIE_HOME to an engine directory containing server-lib/}"
OUT="${ROOT}/build/rhino-check"
mkdir -p "${OUT}"
SEP=":"
native() { printf '%s\n' "$1"; }
if command -v cygpath >/dev/null 2>&1; then
    SEP=";"
    native() { cygpath -m "$1"; }
fi
JARS=""
for j in "${OIE_HOME}"/server-lib/rhino-*.jar "${OIE_HOME}"/server-lib/commons/httpclient-*.jar \
         "${OIE_HOME}"/server-lib/commons/httpcore-*.jar "${OIE_HOME}"/server-lib/commons/commons-logging-*.jar; do
    JARS="${JARS:+${JARS}${SEP}}$(native "$j")"
done
RHINO_ONLY="$(native "$(ls "${OIE_HOME}"/server-lib/rhino-*.jar | head -n 1)")"
OUT_N="$(native "${OUT}")"
CHANNELS="$(native "${ROOT}/edge/channels")"
javac --release 17 -d "${OUT_N}" -cp "${RHINO_ONLY}" "${HERE}/RhinoChannelScripts.java"
java -cp "${OUT_N}${SEP}${JARS}" RhinoChannelScripts "${CHANNELS}"
