# Edge additions for link-trak

link-trak is the central integration platform; this engine is its **edge**: protocol and wire-format
delivery lives here, business logic, state and mapping stay in link-trak. These additions come from a
comparison of 175 documented HRS integrations with link-trak's spec. Each one sends or receives its
payload through the **Link-trak Listener / Sender** connectors (`line-trak/oie-plugin`), which must be
installed for the channel templates below.

| | What | Where |
| --- | --- | --- |
| A | SOAP + WS-Security X.509 (`au/sjog/pas-extract`) | decision below; `edge/js/soap-pas.js`, `htrak-cert-expiry-check` |
| B | HL7 batch wrap and PDF (`de/klinikum-traunstein`, four AU ORU batch feeds) | `edge/js/hl7-batch.js`, `htrak-hl7-batch-file-writer`, `htrak-pdf-render`, `htrak-pdf-spool-to-smb` |
| C | Multipart file POST with status routing (`uk/nhssc/send-xml`) | `edge/js/nhssc-upload.js`, `htrak-nhssc-upload` |
| D | FTPS (`nz/nz-oracle/*`, `uk/virtual-stock/virtualstock-monitor`, `de/cgm-amor/sftp-client`) | new extension, repo `oie-ftps-connector` |

## Validation status, read this first

| Piece | Verified | Not verified |
| --- | --- | --- |
| `edge/js/*.js` | unit tests (`node --test` in `test/edge`, 45 tests) | |
| Scripts inside the channel templates | executed under Rhino 1.7.13 (the engine's jar) by `test/edge/rhino/run.sh`: certificate expiry against real PKCS12 files including an expired one; HL7 batch; the NHSSC upload against a local HTTP server, checking the multipart bytes on the wire and every status route | |
| **Channel XML** (`edge/channels/*.xml`) | well formed, scripts compile, no literal secrets (`test/edge/channels.test.mjs`) | **not pushed to a running engine.** Docker was unavailable when these were written. The XML is generated (`node edge/tools/build-channels.mjs`) from this repo's exports and the 4.6.0 connector property classes, but a channel the engine cannot deserialise is stored silently as an `InvalidChannel`. They are in `edge/channels/`, **not** `config/channels/`, so `oie-config-push.sh` does not push them by accident |
| FTPS extension | compiles against the 4.6.0 jars with no warnings; 2 unit-test classes pass (`oie-ftps-connector/test/run.sh`) | never run against an FTPS server or inside an engine |

To promote a template: bring the stack up (`docker compose up -d --build`), install the Link-trak
connector (and the FTPS extension for `htrak-ftps-pull-example`), copy the file into `config/channels/`,
run `./scripts/oie-config-push.sh --dry-run` then `./scripts/oie-config-push.sh`, and let it read each channel
back; if it reports an invalid channel, open the channel in the Administrator, fix it there and use
`oie-config-pull.sh` to export the real XML over the template. All templates are `initialState STOPPED`.

Two things found while testing that apply to any channel script written here:

- Rhino cannot call methods on the JDK's implementation classes (`sun.security.x509.X509CertImpl`,
  `jdk.internal.net.http.*`): `IllegalAccessException ... does not export`. Call through the public interface
  reflectively (`htrak-cert-expiry-check`) or use a library outside the JDK modules. This is why the NHSSC upload
  uses Apache HttpClient from `server-lib/commons` and not `java.net.http`.
- Fields in channel XML are not defaulted by XStream; every property of a connector must be present.

## A. SOAP client with WS-Security and X.509 (au/sjog/pas-extract)

**Decision: neither core OIE nor a code template is sufficient; a plugin is warranted, and it is not
implemented here.** Evidence:

- The **Web Service Sender** in 4.6.0 is a JAX-WS `Dispatch` client (WSDL, SOAP action, MTOM, attachments,
  basic auth). The only handler it registers is `LoggingSOAPHandler`; there is no WS-Security, no signing, no
  handler chain, and its libraries are `wsdl4j` plus the JAX-WS runtime. It cannot sign or encrypt messages.
- The service's own policy (`SJoG-PASExtract/PASExtract1.wsdl`) is not a simple "sign the body with a certificate".
  It is a WS-SecurityPolicy **SymmetricBinding with a SecureConversationToken**, `Basic256`, `RequireDerivedKeys`,
  `EncryptSignature`, `Strict` layout, Trust10 with client and server entropy and a bootstrap policy. WCF
  `wsHttpBinding` with `<message clientCredentialType="Certificate"/>` and no other settings gives exactly that
  (`establishSecurityContext` and `negotiateServiceCredential` both default true). A conversation is a WS-Trust
  RST/RSTR exchange, a security context token, derived keys and an encrypted signature.
- A JS destination can do XML-DSig with the JDK, but that is the small part. It cannot do the secure-conversation
  handshake, key derivation or signature encryption, and none of it could be validated here without the service.
  Reimplementing it in a script would be a security protocol written untested.

What is needed is an extension built on a stack that implements WS-SecureConversation (Apache CXF with WSS4J is
the realistic one), about 15 to 25 MB of bundled jars, configured with a key store alias for the client
certificate and the service certificate (via the existing key-store/TLS tooling). Two things must be settled with
the webPAS owners before building it, and both change the size of the job:

1. Whether the service can expose a binding without secure conversation (`establishSecurityContext=false`,
   `negotiateServiceCredential=false`, i.e. a plain asymmetric binding), or transport mutual TLS. Either turns this
   into an ordinary signed SOAP call that the `soap-pas` helper and a much smaller sender can serve.
2. Whether the job should be revived at all: its scheduled task is disabled (see the page's status).

What is delivered for A, because every route needs it:

- `edge/js/soap-pas.js`: batches of 200 (a bad size reverts to 200 like the legacy `limit`), the 1 024 000 byte receive
  cap check, and the `GetPasData` request body and response parser written from the WSDL (`request` =
  `ArrayOfHTRAKRequest` of `Division`, `URN`, `VisitNumber`; response `ClaimType`, `HealthFund`, `URNO`,
  `VisitNumber`).
- **Certificate-expiry alert**, `htrak-cert-expiry-check`: a daily JavaScript Reader that reads the certificates
  listed in `CERT_EXPIRY_SOURCES` (`TYPE|path|password;...`, `PKCS12`, `JKS` or `PEM`), logs one line each, and **throws** a
  single error naming those expiring within `CERT_EXPIRY_WARN_DAYS` (default 30; critical under
  `CERT_EXPIRY_CRITICAL_DAYS`, default 7) or already expired. The throw is the alert: the default *Connector errors
  (all channels)* alert (`scripts/default-alert`) fires on source connector errors and copies the text to the Alert
  inbox channel, so no new alert mechanism is added. Certificate material is whatever `oie-tls-import.sh` /
  the key-store plugin provisions; point the sources at the PKCS12 exports or the PEMs (for example
  `config/tls/trusted/*.pem`). Revocation is not checked, as in the legacy client.

## B. HL7 batch wrapping and PDF generation

The legacy C++ extracts write `HTRAK_ORU_<timestamp>.HL7` (FHS, BHS, one message per procedure, BTS, FTS) and
Mirth strips the envelope again. With link-trak building the messages, the envelope is only needed for the file
hand-offs that still exist; where the receiver takes messages directly, send them over MLLP and do not wrap.

**htrak-hl7-batch-file-writer** (Link-trak Listener `/hl7-batch/` then File Writer, `SMB` scheme)
- Body from link-trak: the individual HL7 messages, concatenated, each starting `MSH|`. Business logic stays in link-trak.
- `Hl7Batch.wrap` writes `FHS|^~\&|app|facility|app|facility|ts||name||id`, `BHS`, the messages with CR segment terminators,
  `BTS|n`, `FTS|1`. An empty body writes **no file**, as the legacy extracts delete an empty batch.
- File name `HTRAK_ORU_<ts>.HL7` (`HL7_BATCH_PREFIX`). The legacy AU name uses minute resolution
  (`yyMMddHHmm`) and two runs in a minute overwrite; the default here is `yyyyMMddHHmmss`. Set
  `HL7_BATCH_TS_FORMAT=yyMMddHHmm` for byte-for-byte parity. The File Writer uploads under a temporary name and renames.
- The UNC share and its dedicated account come from the configuration map (`HL7_BATCH_SMB_PATH`, `..._USER`,
  `..._PASSWORD`; File Writer SMB hosts are written `server/share/dir`). The legacy Traunstein password sits in a source
  comment (the page's security finding); do not copy it, provision a new credential. Switch the scheme to `FILE` for a
  local pickup folder.
- MSH content (HL7 2.2 at Traunstein, 2.3 at the AU sites, `PROSTH^Implantat/Prothese` OBR, the MDM) is built by
  link-trak; the edge does not alter messages.

**PDF** (Traunstein MDM). The OIE **Document Writer** (`doc` extension, openhtmltopdf and PDFBox) renders HTML to PDF.
- `htrak-pdf-render`: link-trak posts HTML to `/pdf/` with `X-Filename` naming the PDF; the Document Writer writes it to
  `PDF_SPOOL_DIR` (local; the writer takes a directory, not a share).
- `htrak-pdf-spool-to-smb`: a File Reader on the spool (`*.pdf`, binary, file age 5 s) with a File Writer on the share;
  the spool copy is deleted after the write succeeds. Two small channels rather than one because the Document Writer
  cannot write to SMB and the File Writer cannot render.
- Referenced or embedded: the MDM can reference the share path (as the legacy extract does) or embed the PDF; that is
  link-trak's message content. Embedding would need a base64 step the spool channel does not do; not built.

## C. Multipart file POST with HTTP-status routing (uk/nhssc/send-xml)

**htrak-nhssc-upload**: Link-trak Listener (`/nhssc/`, `X-Filename` is the file name) then a JavaScript Writer that POSTs,
then a Link-trak Sender (`OIE_CALLBACK`) that posts the outcome JSON back.

The HTTP Sender's multipart mode was checked and **not used**: in 4.6.0 `HttpDispatcher` writes the content to a temp file
created with `File.createTempFile(..., ".tmp")` and adds it with `MultipartEntityBuilder.addPart(file.getName(), new
FileBody(file, contentType, file.getName()))`. The part name and file name are the random temp name; NHSSC needs
`name="file"; filename="<original>"`. So the upload is built exactly as `NHSSC_Send_XML.exe` does: part `file`, the
original file name, `Content-Type: application/xml`, `Accept: application/octet-stream`, with Apache HttpClient.

| Rule | Behaviour |
| --- | --- |
| Environment | `NHSSC_P_` to `https://peppol.supplychain.nhs.uk/edi2/inbound/uploadfile`, `NHSSC_T_` to `https://testpeppol.supplychain.nhs.uk/EDI/Inbound/UploadFile` (override with `NHSSC_PRODUCTION_URL` / `NHSSC_TEST_URL`); any other name is rejected without a request |
| Order | link-trak sends files in ordinal name order (`NhsscUpload.sortNames`); the legacy sorted the same way so order numbers rise per org unit. Ordering and one-at-a-time sending are link-trak's job, the channel handles one file per call |
| Status | 2xx `processed`; 400, 409, 412 `errored`; no answer, 408, 425, 429, 5xx `retry`; anything else (401, 403, other 4xx, 3xx) `hold` |
| Reply | `{"fileName","environment","httpStatus","outcome","reason","response"(500 chars)}` to the link-trak OIE callback |

Differences from the legacy tool, all deliberate or recorded: it moved a file to *processed* only on exactly 200 (2xx
here); on 400/409/412 it printed the error and stopped the whole run **leaving the file in place** (here those are
`errored`, which is the requested routing, and nothing stops the next file); it re-wrote the XML line by line with CRLF
(here the bytes are sent verbatim). The endpoint's authentication is unknown (the page records none); the channel adds none.

## D. FTPS

**Core OIE 4.6.0 has no FTPS.** The File Reader/Writer scheme list is file, ftp, sftp, smb, webdav, s3. The `ftp` scheme
(`FtpConnection`, `HaltableFTPClient`) is commons-net's plain `FTPClient` with `enterLocalPassiveMode`; neither class
references `FTPSClient`, TLS or a certificate. commons-vfs2 ships an FTPS provider in `server-lib` but the file connector
does not use it. So a new extension, **FTPS Reader / FTPS Writer**, in the new repo `D:\repos\oie-ftps-connector`: it
reuses the SFTP connector's structure (serializer registration, panels, filename matcher) but not its SSH server, so it is
a new plugin and not an extension of that one. Explicit and implicit TLS, passive, `PROT P`, SHA-256 (or legacy SHA-1)
certificate fingerprint pinning (WinSCP's `TlsHostCertificateFingerprint` equivalent, default and fail-closed), and
delete-remote-after-download that runs only once the channel accepts the file. See that repo's README for the
status and caveats (no live server test; vsftpd session reuse). `htrak-ftps-pull-example` shows the NZ Oracle /
Virtual Stock shape: pinned, passive, delete after download, handed to link-trak.

## Configuration map keys

| Key | Used by |
| --- | --- |
| `LINKTRAK_URL`, `LINKTRAK_HMAC_SECRET` | all channels using the Link-trak connectors |
| `HL7_BATCH_SENDING_APP`, `_SENDING_FACILITY`, `_RECEIVING_APP`, `_RECEIVING_FACILITY`, `_PREFIX`, `_TS_FORMAT` | batch writer |
| `HL7_BATCH_SMB_PATH`, `HL7_BATCH_SMB_USER`, `HL7_BATCH_SMB_PASSWORD` | batch writer |
| `PDF_SPOOL_DIR`, `PDF_SMB_PATH`, `PDF_SMB_USER`, `PDF_SMB_PASSWORD` | PDF channels |
| `NHSSC_PRODUCTION_URL`, `NHSSC_TEST_URL` | NHSSC upload (optional) |
| `CERT_EXPIRY_SOURCES`, `CERT_EXPIRY_WARN_DAYS`, `CERT_EXPIRY_CRITICAL_DAYS` | certificate check |
| `FTPS_HOST`, `FTPS_USER`, `FTPS_PASSWORD`, `FTPS_CERT_FINGERPRINT`, `FTPS_REMOTE_DIR` | FTPS example |

Values may reference `${ENV_VAR}` (see the README), which keeps secrets out of git.
