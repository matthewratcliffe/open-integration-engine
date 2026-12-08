#!/usr/bin/env node
// Generates the channel templates in edge/channels from the libraries in edge/js, so each channel
// carries exactly the code the unit tests cover. Run: node edge/tools/build-channels.mjs
//
// THE OUTPUT IS UNVALIDATED. It is modelled on exports in this repo (scripts/default-alert,
// test/fixtures/channels) and on the connectors' property classes in the 4.6.0 jars, but it has not
// been pushed to a running engine. A channel the engine cannot read is stored silently as an
// InvalidChannel, so run scripts/oie-config-push.sh against a real engine before moving any of these
// into config/channels. See docs/edge-additions.md.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const lib = (name) => readFileSync(join(root, 'edge', 'js', name + '.js'), 'utf8')
    .replace(/\r\n/g, '\n').replace(/\nif \(typeof module[\s\S]*$/, '\n');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const V = '4.6.0';
const RES = '<resourceIds class="linked-hash-map"><entry><string>Default Resource</string><string>[Default Resource]</string></entry></resourceIds>';

const RAW = (tag) => '<' + tag + ' class="com.mirth.connect.plugins.datatypes.raw.RawDataTypeProperties" version="' + V + '">'
    + '<batchProperties class="com.mirth.connect.plugins.datatypes.raw.RawBatchProperties" version="' + V + '">'
    + '<splitType>JavaScript</splitType><batchScript></batchScript></batchProperties></' + tag + '>';
const transformerBody = (tag, steps) => '<' + tag + ' version="' + V + '"><elements>' + steps + '</elements>'
    + '<inboundDataType>RAW</inboundDataType><outboundDataType>RAW</outboundDataType>' + RAW('inboundProperties') + RAW('outboundProperties') + '</' + tag + '>';
const jsStep = (name, script) => '<com.mirth.connect.plugins.javascriptstep.JavaScriptStep version="' + V + '"><name>' + esc(name)
    + '</name><sequenceNumber>0</sequenceNumber><enabled>true</enabled><script>' + esc(script) + '</script></com.mirth.connect.plugins.javascriptstep.JavaScriptStep>';
const jsRule = (name, script) => '<com.mirth.connect.plugins.javascriptrule.JavaScriptRule version="' + V + '"><name>' + esc(name)
    + '</name><sequenceNumber>0</sequenceNumber><enabled>true</enabled><operator>NONE</operator><script>' + esc(script) + '</script></com.mirth.connect.plugins.javascriptrule.JavaScriptRule>';
const filter = (rules) => '<filter version="' + V + '"><elements>' + (rules || '') + '</elements></filter>';

const sourceProps = (response) => '<sourceConnectorProperties version="' + V + '"><responseVariable>' + response + '</responseVariable>'
    + '<respondAfterProcessing>true</respondAfterProcessing><processBatch>false</processBatch><firstResponse>false</firstResponse>'
    + '<processingThreads>1</processingThreads>' + RES + '<queueBufferSize>1000</queueBufferSize></sourceConnectorProperties>';
const destProps = (queue) => '<destinationConnectorProperties version="' + V + '"><queueEnabled>' + queue + '</queueEnabled><sendFirst>false</sendFirst>'
    + '<retryIntervalMillis>10000</retryIntervalMillis><regenerateTemplate>false</regenerateTemplate><retryCount>0</retryCount><rotate>false</rotate>'
    + '<includeFilterTransformer>' + (queue ? 'false' : 'true') + '</includeFilterTransformer><threadCount>1</threadCount><threadAssignmentVariable></threadAssignmentVariable>'
    + '<validateResponse>false</validateResponse>' + RES + '<queueBufferSize>1000</queueBufferSize><reattachAttachments>true</reattachAttachments></destinationConnectorProperties>';
const poll = (ms) => '<pollConnectorProperties version="' + V + '"><pollingType>INTERVAL</pollingType><pollOnStart>true</pollOnStart><pollingFrequency>' + ms
    + '</pollingFrequency><pollingHour>0</pollingHour><pollingMinute>0</pollingMinute><cronJobs/><pollConnectorPropertiesAdvanced><weekly>true</weekly>'
    + '<inactiveDays><boolean>false</boolean><boolean>false</boolean><boolean>false</boolean><boolean>false</boolean><boolean>false</boolean><boolean>false</boolean><boolean>false</boolean><boolean>false</boolean></inactiveDays>'
    + '<dayOfMonth>1</dayOfMonth><allDay>true</allDay><startingHour>8</startingHour><startingMinute>0</startingMinute><endingHour>17</endingHour><endingMinute>0</endingMinute></pollConnectorPropertiesAdvanced></pollConnectorProperties>';

const linkTrakListener = (basePath, id, response) => ({
    transport: 'Link-trak Listener',
    xml: '<properties class="org.openintegrationengine.connectors.linktrak.LinkTrakReceiverProperties" version="' + V + '"><pluginProperties/>'
        + '<listenerConnectorProperties version="' + V + '"><host>0.0.0.0</host><port>8085</port></listenerConnectorProperties>'
        + sourceProps('Auto-generate (Destinations completed)')
        + '<basePath>' + basePath + '</basePath><integrationIdentifier>' + id + '</integrationIdentifier><authType>HMAC</authType><apiKey></apiKey>'
        + '<hmacSecret>\${LINKTRAK_HMAC_SECRET}</hmacSecret><basicUsername></basicUsername><basicPassword></basicPassword>'
        + '<responseMode>' + response + '</responseMode><charset>UTF-8</charset><timeout>30000</timeout><maxRequestSize>31457280</maxRequestSize></properties>'
});

const linkTrakSender = (target, id, contentType) => ({
    transport: 'Link-trak Sender',
    xml: '<properties class="org.openintegrationengine.connectors.linktrak.LinkTrakDispatcherProperties" version="' + V + '"><pluginProperties/>'
        + destProps(false)
        + '<serverUrl>\${LINKTRAK_URL}</serverUrl><target>' + target + '</target><integrationIdentifier>' + id + '</integrationIdentifier><integrationId></integrationId><integrationLabel></integrationLabel>'
        + '<apiToken></apiToken><authType>HMAC</authType><apiKey></apiKey><hmacSecret>\${LINKTRAK_HMAC_SECRET}</hmacSecret><bearerToken></bearerToken>'
        + '<keyStorePath></keyStorePath><keyStorePassword></keyStorePassword><keyStoreType>PKCS12</keyStoreType><contentType>' + contentType
        + '</contentType><charset>UTF-8</charset><timeout>30000</timeout></properties>'
});

const fileWriter = (o) => ({
    transport: 'File Writer',
    xml: '<properties class="com.mirth.connect.connectors.file.FileDispatcherProperties" version="' + V + '"><pluginProperties/>' + destProps(true)
        + '<scheme>' + o.scheme + '</scheme>'
        + (o.scheme === 'SMB' ? '<schemeProperties class="com.mirth.connect.connectors.file.SmbSchemeProperties" version="' + V + '"><smbMinVersion>SMB v2.0.2</smbMinVersion><smbMaxVersion>SMB v3.1.1</smbMaxVersion></schemeProperties>'
            : '<schemeProperties class="com.mirth.connect.connectors.file.FileSchemeProperties" version="' + V + '"/>')
        + '<host>' + o.host + '</host><outputPattern>' + o.pattern + '</outputPattern><anonymous>false</anonymous><username>' + (o.user || '') + '</username><password>' + (o.password || '') + '</password>'
        + '<timeout>10000</timeout><keepConnectionOpen>true</keepConnectionOpen><maxIdleTime>0</maxIdleTime><secure>true</secure><passive>true</passive><validateConnection>true</validateConnection>'
        + '<outputAppend>false</outputAppend><errorOnExists>false</errorOnExists><temporary>' + (o.temporary ? 'true' : 'false') + '</temporary><binary>' + (o.binary ? 'true' : 'false') + '</binary>'
        + '<charsetEncoding>DEFAULT_ENCODING</charsetEncoding><template>' + o.template + '</template></properties>'
});

const fileReader = (o) => ({
    transport: 'File Reader',
    xml: '<properties class="com.mirth.connect.connectors.file.FileReceiverProperties" version="' + V + '"><pluginProperties/>' + poll(o.pollMs) + sourceProps('None')
        + '<scheme>FILE</scheme><schemeProperties class="com.mirth.connect.connectors.file.FileSchemeProperties" version="' + V + '"/>'
        + '<host>' + o.host + '</host><fileFilter>' + o.filter + '</fileFilter><regex>false</regex><directoryRecursion>false</directoryRecursion><ignoreDot>true</ignoreDot>'
        + '<anonymous>true</anonymous><username></username><password></password><timeout>10000</timeout><secure>true</secure><passive>true</passive><validateConnection>true</validateConnection>'
        + '<afterProcessingAction>DELETE</afterProcessingAction><moveToDirectory></moveToDirectory><moveToFileName></moveToFileName>'
        + '<errorReadingAction>NONE</errorReadingAction><errorResponseAction>NONE</errorResponseAction><errorMoveToDirectory></errorMoveToDirectory><errorMoveToFileName></errorMoveToFileName>'
        + '<checkFileAge>true</checkFileAge><fileAge>5000</fileAge><fileSizeMinimum>0</fileSizeMinimum><fileSizeMaximum></fileSizeMaximum><ignoreFileSizeMaximum>true</ignoreFileSizeMaximum>'
        + '<sortBy>name</sortBy><binary>true</binary><charsetEncoding>DEFAULT_ENCODING</charsetEncoding></properties>'
});

const docWriter = (o) => ({
    transport: 'Document Writer',
    xml: '<properties class="com.mirth.connect.connectors.doc.DocumentDispatcherProperties" version="' + V + '"><pluginProperties/>' + destProps(true)
        + '<host>' + o.host + '</host><outputPattern>' + o.pattern + '</outputPattern><documentType>pdf</documentType><encrypt>false</encrypt><output>file</output><password></password>'
        + '<pageWidth>8.27</pageWidth><pageHeight>11.69</pageHeight><pageUnit>INCHES</pageUnit><template>' + o.template + '</template></properties>'
});

const jsReader = (script, ms) => ({
    transport: 'JavaScript Reader',
    xml: '<properties class="com.mirth.connect.connectors.js.JavaScriptReceiverProperties" version="' + V + '"><pluginProperties/>' + poll(ms) + sourceProps('None')
        + '<script>' + esc(script) + '</script></properties>'
});

const jsWriter = (script) => ({
    transport: 'JavaScript Writer',
    xml: '<properties class="com.mirth.connect.connectors.js.JavaScriptDispatcherProperties" version="' + V + '"><pluginProperties/>' + destProps(false)
        + '<script>' + esc(script) + '</script></properties>'
});

const ftpsReader = () => ({
    transport: 'FTPS Reader',
    xml: '<properties class="org.openintegrationengine.connectors.ftps.FtpsReceiverProperties" version="' + V + '"><pluginProperties/>' + sourceProps('None') + poll(600000)
        + '<connectionProperties><host>\${FTPS_HOST}</host><port></port><username>\${FTPS_USER}</username><password>\${FTPS_PASSWORD}</password><tlsMode>EXPLICIT</tlsMode><passive>true</passive>'
        + '<trustPolicy>PINNED</trustPolicy><certificateFingerprint>\${FTPS_CERT_FINGERPRINT}</certificateFingerprint><connectTimeout>10000</connectTimeout><timeout>60000</timeout></connectionProperties>'
        + '<remoteDirectory>\${FTPS_REMOTE_DIR}</remoteDirectory><directoryRecursion>false</directoryRecursion><sortBy>name</sortBy><fileFilter>*.csv</fileFilter><regex>false</regex><ignoreDot>true</ignoreDot>'
        + '<binary>true</binary><charsetEncoding>DEFAULT_ENCODING</charsetEncoding><afterProcessingAction>DELETE</afterProcessingAction><moveToDirectory></moveToDirectory><moveToFileName></moveToFileName>'
        + '<errorReadingAction>NONE</errorReadingAction><errorResponseAction>NONE</errorResponseAction><errorMoveToDirectory></errorMoveToDirectory><errorMoveToFileName></errorMoveToFileName></properties>'
});

function channel(c) {
    const src = c.source;
    let xml = '<channel version="' + V + '"><id>' + c.id + '</id><nextMetaDataId>' + (c.destinations.length + 1) + '</nextMetaDataId><name>' + c.name
        + '</name><description>' + esc('UNVALIDATED TEMPLATE (not pushed to a live engine; see docs/edge-additions.md). ' + c.description) + '</description><revision>1</revision>'
        + '<sourceConnector version="' + V + '"><metaDataId>0</metaDataId><name>sourceConnector</name>' + src.xml
        + transformerBody('transformer', c.sourceStep ? jsStep(c.sourceStep.name, c.sourceStep.script) : '') + filter('')
        + '<transportName>' + src.transport + '</transportName><mode>SOURCE</mode><enabled>true</enabled><waitForPrevious>true</waitForPrevious></sourceConnector><destinationConnectors>';
    c.destinations.forEach((d, i) => {
        xml += '<connector version="' + V + '"><metaDataId>' + (i + 1) + '</metaDataId><name>' + d.name + '</name>' + d.conn.xml
            + transformerBody('transformer', d.step ? jsStep(d.step.name, d.step.script) : '') + transformerBody('responseTransformer', '')
            + filter(d.filter ? jsRule(d.filter.name, d.filter.script) : '')
            + '<transportName>' + d.conn.transport + '</transportName><mode>DESTINATION</mode><enabled>true</enabled><waitForPrevious>true</waitForPrevious></connector>';
    });
    xml += '</destinationConnectors><preprocessingScript>return message;</preprocessingScript><postprocessingScript>return;</postprocessingScript><deployScript>return;</deployScript><undeployScript>return;</undeployScript>'
        + '<properties version="' + V + '"><clearGlobalChannelMap>true</clearGlobalChannelMap><messageStorageMode>DEVELOPMENT</messageStorageMode><encryptData>false</encryptData><encryptAttachments>false</encryptAttachments>'
        + '<encryptCustomMetaData>false</encryptCustomMetaData><removeContentOnCompletion>false</removeContentOnCompletion><removeOnlyFilteredOnCompletion>false</removeOnlyFilteredOnCompletion>'
        + '<removeAttachmentsOnCompletion>false</removeAttachmentsOnCompletion><initialState>STOPPED</initialState><storeAttachments>true</storeAttachments><metaDataColumns/>'
        + '<attachmentProperties version="' + V + '"><type>None</type><properties/></attachmentProperties>' + RES + '</properties></channel>';
    return xml;
}

const batchScript = lib('hl7-batch') + String.raw`
// Body: the individual HL7 messages link-trak built, concatenated, each starting MSH|.
var text = String(connectorMessage.getRawData());
var parts = text.split(/(?=^MSH\|)/m).filter(function (p) { return p.replace(/\s+/g, '') !== ''; });
var now = new Date();
var cfg = function (k, d) { var v = configurationMap.get(k); return v === null || v === undefined || v === '' ? d : String(v); };
var batch = Hl7Batch.wrap(parts, {
    sendingApplication: cfg('HL7_BATCH_SENDING_APP', 'HRS'), sendingFacility: cfg('HL7_BATCH_SENDING_FACILITY', ''),
    receivingApplication: cfg('HL7_BATCH_RECEIVING_APP', ''), receivingFacility: cfg('HL7_BATCH_RECEIVING_FACILITY', ''),
    date: now, timestampFormat: cfg('HL7_BATCH_TS_FORMAT', 'yyyyMMddHHmmss')
});
if (batch === null) {
    // Nothing to send: write no file, as the legacy extracts do.
    channelMap.put('skip', 'true');
    return;
}
channelMap.put('batchFileName', Hl7Batch.fileName(cfg('HL7_BATCH_PREFIX', 'HTRAK_ORU'), now, cfg('HL7_BATCH_TS_FORMAT', 'yyyyMMddHHmmss'), 'HL7'));
msg = batch;
`;

const nhsscUpload = lib('nhssc-upload') + String.raw`
var name = String(sourceMap.get('linkTrakFileName') || '');
var cls = NhsscUpload.classify(name);
var status = 0, snippet = '', env = cls.environment;
if (!cls.valid) {
    status = 400;
    snippet = 'File name does not start NHSSC_P_ or NHSSC_T_; not sent';
} else {
    var cfgv = function (k) { var v = configurationMap.get(k); return v ? String(v) : undefined; };
    var url = NhsscUpload.endpointFor(env, { production: cfgv('NHSSC_PRODUCTION_URL'), test: cfgv('NHSSC_TEST_URL') });
    var mp = NhsscUpload.multipart(name);
    var out = new java.io.ByteArrayOutputStream();
    out.write(new java.lang.String(mp.preamble).getBytes('UTF-8'));
    out.write(new java.lang.String(String(connectorMessage.getRawData())).getBytes('UTF-8'));
    out.write(new java.lang.String(mp.epilogue).getBytes('UTF-8'));
    // Apache HttpClient (server-lib/commons) rather than java.net.http: Rhino cannot call the JDK client's
    // builder classes (they sit in a package java.net.http does not export).
    var HttpClients = org.apache.http.impl.client.HttpClients;
    var config = org.apache.http.client.config.RequestConfig.custom().setConnectTimeout(30000).setSocketTimeout(60000).build();
    var client = HttpClients.custom().setDefaultRequestConfig(config).build();
    try {
        var post = new org.apache.http.client.methods.HttpPost(url);
        post.setHeader('Content-Type', mp.contentType);
        post.setHeader('Accept', mp.accept);
        post.setEntity(new org.apache.http.entity.ByteArrayEntity(out.toByteArray()));
        var response = client.execute(post);
        try {
            status = Number(response.getStatusLine().getStatusCode());
            var entity = response.getEntity();
            snippet = entity === null ? '' : String(org.apache.http.util.EntityUtils.toString(entity, 'UTF-8'));
        } finally {
            response.close();
        }
    } catch (e) {
        // No answer is a retryable outcome, reported to link-trak rather than thrown.
        status = 0;
        snippet = String(e);
    } finally {
        client.close();
    }
}
channelMap.put('replyJson', JSON.stringify(NhsscUpload.reply(name, env, status, snippet)));
return 'NHSSC ' + status;
`;

const certExpiry = lib('cert-expiry') + String.raw`
// CERT_EXPIRY_SOURCES: semicolon separated  TYPE|path|password  where TYPE is PKCS12, JKS or PEM.
var raw = configurationMap.get('CERT_EXPIRY_SOURCES');
if (raw === null || raw === undefined || String(raw) === '') {
    logger.warn('CERT_EXPIRY_SOURCES is not set; nothing to check');
    return;
}
var entries = [];
String(raw).split(';').forEach(function (spec) {
    if (spec.trim() === '') { return; }
    var p = spec.split('|');
    var type = p[0].trim().toUpperCase(), path = p[1].trim(), password = (p[2] || '');
    // The JDK's certificate classes are implementation classes in packages java.base does not export, so Rhino
    // cannot call their methods directly (IllegalAccessException); go through the public interface reflectively.
    var X509 = java.lang.Class.forName('java.security.cert.X509Certificate');
    var mSubject = X509.getMethod('getSubjectX500Principal'), mNotAfter = X509.getMethod('getNotAfter');
    var add = function (alias, cert) {
        entries.push({ alias: alias, subject: String(mSubject.invoke(cert).getName()), notAfter: Number(mNotAfter.invoke(cert).getTime()) });
    };
    var stream = new java.io.FileInputStream(path);
    try {
        if (type === 'PEM') {
            var certs = java.security.cert.CertificateFactory.getInstance('X.509').generateCertificates(stream).toArray();
            for (var i = 0; i < certs.length; i++) { add(path + '#' + i, certs[i]); }
        } else {
            var ks = java.security.KeyStore.getInstance(type);
            ks.load(stream, new java.lang.String(password).toCharArray());
            var aliases = ks.aliases();
            while (aliases.hasMoreElements()) {
                var a = String(aliases.nextElement());
                var c = ks.getCertificate(a);
                if (c !== null) { add(a, c); }
            }
        }
    } finally { stream.close(); }
});
var warn = Number(configurationMap.get('CERT_EXPIRY_WARN_DAYS') || 30), crit = Number(configurationMap.get('CERT_EXPIRY_CRITICAL_DAYS') || 7);
var result = CertExpiry.check(entries, new Date().getTime(), warn, crit);
result.lines.forEach(function (l) { logger.info(l); });
if (result.message !== '') {
    // The error is the alert: the default "Connector errors (all channels)" alert fires on it.
    throw new Error(result.message);
}
`;

const channels = {
    'htrak-hl7-batch-file-writer': channel({
        id: '6b1f6c0e-2f43-4a6c-9d57-1a9a2c3e4b01', name: 'htrak-hl7-batch-file-writer',
        description: 'Receives the HL7 messages link-trak built, wraps them in FHS/BHS/BTS/FTS, and writes HTRAK_ORU_<timestamp>.HL7 to an SMB share (UNC) with a dedicated account. Replaces the legacy C++ extracts for the ORU batch feeds. Set HL7_BATCH_* and HL7_BATCH_SMB_* in the configuration map.',
        source: linkTrakListener('/hl7-batch/', 'hl7-oru-batch', 'CHANNEL_RESPONSE'),
        sourceStep: { name: 'Wrap in an HL7 batch', script: batchScript },
        destinations: [{ name: 'Write batch file', filter: { name: 'Skip when empty', script: "return channelMap.get('skip') !== 'true';" },
            conn: fileWriter({ scheme: 'SMB', host: '\${HL7_BATCH_SMB_PATH}', pattern: '\${batchFileName}', user: '\${HL7_BATCH_SMB_USER}', password: '\${HL7_BATCH_SMB_PASSWORD}', temporary: true, binary: false, template: '\${message.encodedData}' }) }]
    }),
    'htrak-pdf-render': channel({
        id: '6b1f6c0e-2f43-4a6c-9d57-1a9a2c3e4b02', name: 'htrak-pdf-render',
        description: 'Receives an HTML document from link-trak (X-Filename names the PDF) and renders it to PDF with the Document Writer into a local spool directory; htrak-pdf-spool-to-smb moves it to the share.',
        source: linkTrakListener('/pdf/', 'procedure-pdf', 'CHANNEL_RESPONSE'),
        destinations: [{ name: 'Render PDF', conn: docWriter({ host: '\${PDF_SPOOL_DIR}', pattern: '\${linkTrakFileName}', template: '\${message.encodedData}' }) }]
    }),
    'htrak-pdf-spool-to-smb': channel({
        id: '6b1f6c0e-2f43-4a6c-9d57-1a9a2c3e4b03', name: 'htrak-pdf-spool-to-smb',
        description: 'Moves rendered PDFs from the local spool to an SMB share with a dedicated account, deleting each from the spool once written.',
        source: fileReader({ host: '\${PDF_SPOOL_DIR}', filter: '*.pdf', pollMs: 10000 }),
        destinations: [{ name: 'Write PDF to share', conn: fileWriter({ scheme: 'SMB', host: '\${PDF_SMB_PATH}', pattern: '\${originalFilename}', user: '\${PDF_SMB_USER}', password: '\${PDF_SMB_PASSWORD}', temporary: true, binary: true, template: '\${message.rawData}' }) }]
    }),
    'htrak-nhssc-upload': channel({
        id: '6b1f6c0e-2f43-4a6c-9d57-1a9a2c3e4b04', name: 'htrak-nhssc-upload',
        description: 'Receives a purchase-order XML file from link-trak, POSTs it to the NHS Supply Chain PEPPOL uploadfile endpoint as multipart/form-data (environment from the NHSSC_P_/NHSSC_T_ prefix) and reports the outcome back to link-trak through its OIE callback.',
        source: linkTrakListener('/nhssc/', 'nhssc-send-xml', 'CHANNEL_RESPONSE'),
        destinations: [
            { name: 'Upload to NHSSC', conn: jsWriter(nhsscUpload) },
            { name: 'Reply to link-trak', filter: { name: 'Only when a reply exists', script: "return channelMap.get('replyJson') != null;" },
              conn: linkTrakSender('OIE_CALLBACK', 'nhssc-send-xml', 'application/json'), step: { name: 'Body is the reply', script: "msg = channelMap.get('replyJson');" } }
        ]
    }),
    'htrak-cert-expiry-check': channel({
        id: '6b1f6c0e-2f43-4a6c-9d57-1a9a2c3e4b05', name: 'htrak-cert-expiry-check',
        description: 'Daily check of the certificates named in CERT_EXPIRY_SOURCES. Raises an error listing any that expire within CERT_EXPIRY_WARN_DAYS (default 30), which the default Connector errors alert copies to the Alert inbox channel.',
        source: jsReader(certExpiry, 86400000),
        destinations: [{ name: 'Discard', conn: jsWriter('return;') }]
    }),
    'htrak-ftps-pull-example': channel({
        id: '6b1f6c0e-2f43-4a6c-9d57-1a9a2c3e4b06', name: 'htrak-ftps-pull-example',
        description: 'Example: pull files from an FTPS server (explicit TLS, passive, certificate pinned, delete after download) and hand each to link-trak. Needs the FTPS Reader extension (oie-ftps-connector).',
        source: ftpsReader(),
        destinations: [{ name: 'To link-trak', conn: linkTrakSender('LISTENER', 'ftps-feed', 'text/csv') }]
    })
};

const outDir = join(root, 'edge', 'channels');
mkdirSync(outDir, { recursive: true });
for (const [name, xml] of Object.entries(channels)) {
    writeFileSync(join(outDir, name + '.xml'), '<?xml version="1.0" encoding="UTF-8"?>\n' + xml + '\n');
}
console.log('wrote ' + Object.keys(channels).length + ' templates to ' + outDir);
