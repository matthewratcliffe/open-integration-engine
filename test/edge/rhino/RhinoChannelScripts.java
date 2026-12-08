import org.mozilla.javascript.Context;
import org.mozilla.javascript.Scriptable;
import org.mozilla.javascript.ScriptableObject;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.Node;
import org.w3c.dom.NodeList;

import com.sun.net.httpserver.HttpServer;

import javax.xml.parsers.DocumentBuilderFactory;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Runs the scripts embedded in the generated channel templates under Rhino 1.7.13, the engine the
 * channels will run on, with stand-ins for the engine's maps. It proves the scripts execute and do
 * what the unit tests say; it does not prove the channel XML deserialises (only a live engine does).
 *
 *   java RhinoChannelScripts <edge/channels dir>
 */
public class RhinoChannelScripts {

    static int failures;

    static void check(boolean ok, String what) {
        if (!ok) {
            failures++;
            System.err.println("FAIL: " + what);
        } else {
            System.out.println("ok:   " + what);
        }
    }

    /** What the engine puts in scope for a script. */
    public static class Logger {
        public final List<String> lines = new ArrayList<String>();
        public void info(String s) { lines.add("INFO " + s); }
        public void warn(String s) { lines.add("WARN " + s); }
    }

    public static class Maps extends HashMap<String, Object> {
        public Object get(String k) { return super.get(k); }
        public Object put(String k, Object v) { return super.put(k, v); }
    }

    public static class ConnectorMessage {
        private final String raw;
        ConnectorMessage(String raw) { this.raw = raw; }
        public String getRawData() { return raw; }
    }

    static String scriptOf(File channel, String stepName) throws Exception {
        Document doc = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(channel);
        NodeList scripts = doc.getElementsByTagName("script");
        for (int i = 0; i < scripts.getLength(); i++) {
            Element script = (Element) scripts.item(i);
            Element parent = (Element) script.getParentNode();
            if (stepName == null) {
                String cls = parent.getAttribute("class");
                if (parent.getTagName().equals("properties") && cls.contains("JavaScript")) {
                    return script.getTextContent();
                }
            } else {
                for (Node n = parent.getFirstChild(); n != null; n = n.getNextSibling()) {
                    if (n instanceof Element && ((Element) n).getTagName().equals("name")
                            && n.getTextContent().equals(stepName)) {
                        return script.getTextContent();
                    }
                }
            }
        }
        throw new IllegalStateException("no script " + stepName + " in " + channel);
    }

    /** Runs the script as the body of a function; returns what it returned, with msg as an in/out variable. */
    static Object run(String script, Map<String, Object> scope, String[] msgInOut) {
        Context cx = Context.enter();
        try {
            cx.setLanguageVersion(Context.VERSION_ES6);
            Scriptable global = cx.initStandardObjects();
            for (Map.Entry<String, Object> e : scope.entrySet()) {
                ScriptableObject.putProperty(global, e.getKey(), Context.javaToJS(e.getValue(), global));
            }
            ScriptableObject.putProperty(global, "msg", msgInOut[0]);
            Object result = cx.evaluateString(global, "(function(){\n" + script + "\n})()", "channel-script", 1, null);
            msgInOut[0] = String.valueOf(ScriptableObject.getProperty(global, "msg"));
            return result instanceof org.mozilla.javascript.Undefined ? null : Context.jsToJava(result, Object.class);
        } finally {
            Context.exit();
        }
    }

    static Map<String, Object> scope(Maps config, Maps channelMap, Maps sourceMap, String raw, Logger logger) {
        Map<String, Object> s = new HashMap<String, Object>();
        s.put("configurationMap", config);
        s.put("channelMap", channelMap);
        s.put("sourceMap", sourceMap);
        s.put("connectorMessage", new ConnectorMessage(raw));
        s.put("logger", logger);
        return s;
    }

    static void keystore(Path file, String alias, String dn, String startDate) throws Exception {
        List<String> cmd = new ArrayList<String>(List.of(Path.of(System.getProperty("java.home"), "bin", "keytool").toString(),
                "-genkeypair", "-alias", alias, "-keyalg", "EC", "-groupname", "secp256r1", "-dname", dn,
                "-validity", startDate == null ? "36500" : "30", "-keystore", file.toString(),
                "-storepass", "changeit", "-storetype", "PKCS12"));
        if (startDate != null) {
            cmd.add("-startdate");
            cmd.add(startDate);
        }
        Process p = new ProcessBuilder(cmd).redirectErrorStream(true).start();
        p.getInputStream().readAllBytes();
        if (p.waitFor() != 0) {
            throw new IllegalStateException("keytool failed");
        }
    }

    public static void main(String[] args) throws Exception {
        File dir = new File(args[0]);

        // ---- certificate expiry ----
        Path tmp = Files.createTempDirectory("rhino-check");
        Path good = tmp.resolve("good.p12");
        Path old = tmp.resolve("old.p12");
        keystore(good, "sjog", "CN=SJGHC hTrak Service", null);
        keystore(old, "stale", "CN=Expired Peer", "2020/01/01 00:00:00");
        String certScript = scriptOf(new File(dir, "htrak-cert-expiry-check.xml"), null);

        Maps config = new Maps();
        config.put("CERT_EXPIRY_SOURCES", "PKCS12|" + good + "|changeit");
        Logger log = new Logger();
        run(certScript, scope(config, new Maps(), new Maps(), "", log), new String[] {""});
        check(log.lines.stream().anyMatch(l -> l.contains("sjog") && l.contains("[ok]")), "a valid certificate is logged ok and raises nothing");

        config.put("CERT_EXPIRY_SOURCES", "PKCS12|" + good + "|changeit;PKCS12|" + old + "|changeit");
        String thrown = null;
        try {
            run(certScript, scope(config, new Maps(), new Maps(), "", new Logger()), new String[] {""});
        } catch (Exception e) {
            thrown = e.getMessage();
        }
        check(thrown != null && thrown.contains("stale") && thrown.contains("[expired]") && !thrown.contains("sjog"),
                "an expired certificate raises an error naming only that certificate: " + thrown);

        // ---- HL7 batch ----
        String batchScript = scriptOf(new File(dir, "htrak-hl7-batch-file-writer.xml"), "Wrap in an HL7 batch");
        String two = "MSH|^~\\&|ETRAK|S|HNAM|H|2612080930||ORU^R01|1|P|2.3\rPID|1||1\nMSH|^~\\&|ETRAK|S|HNAM|H|2612080930||ORU^R01|2|P|2.3\rPID|1||2";
        Maps cm = new Maps();
        String[] msg = {two};
        run(batchScript, scope(new Maps(), cm, new Maps(), two, new Logger()), msg);
        check(msg[0].startsWith("FHS|^~\\&|HRS|") && msg[0].contains("\rBTS|2\rFTS|1\r"), "two messages are wrapped with BTS|2 and FTS|1");
        check(String.valueOf(cm.get("batchFileName")).matches("HTRAK_ORU_\\d{14}\\.HL7"), "file name is HTRAK_ORU_<timestamp>.HL7: " + cm.get("batchFileName"));
        Maps cm2 = new Maps();
        run(batchScript, scope(new Maps(), cm2, new Maps(), "  ", new Logger()), new String[] {"  "});
        check("true".equals(cm2.get("skip")), "an empty body writes no file");

        // ---- NHSSC upload against a local server ----
        String upload = scriptOf(new File(dir, "htrak-nhssc-upload.xml"), null);
        AtomicInteger answer = new AtomicInteger(200);
        AtomicReference<String> contentType = new AtomicReference<String>();
        AtomicReference<String> accept = new AtomicReference<String>();
        AtomicReference<byte[]> body = new AtomicReference<byte[]>();
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/up", ex -> {
            contentType.set(ex.getRequestHeaders().getFirst("Content-Type"));
            accept.set(ex.getRequestHeaders().getFirst("Accept"));
            body.set(ex.getRequestBody().readAllBytes());
            byte[] reply = "answer".getBytes(StandardCharsets.UTF_8);
            ex.sendResponseHeaders(answer.get(), reply.length);
            ex.getResponseBody().write(reply);
            ex.close();
        });
        server.start();
        String url = "http://127.0.0.1:" + server.getAddress().getPort() + "/up";
        String xml = "<SalesOrderContainer>\r\n  <a/>\n</SalesOrderContainer>";
        try {
            for (int[] c : new int[][] {{200, 0}, {412, 1}, {409, 1}, {400, 1}, {503, 2}, {401, 3}}) {
                answer.set(c[0]);
                Maps cfg = new Maps();
                cfg.put("NHSSC_TEST_URL", url);
                Maps ch = new Maps();
                Maps src = new Maps();
                src.put("linkTrakFileName", "NHSSC_T_12_20261208093000_X.xml");
                run(upload, scope(cfg, ch, src, xml, new Logger()), new String[] {xml});
                String reply = String.valueOf(ch.get("replyJson"));
                String expect = new String[] {"processed", "errored", "retry", "hold"}[c[1] == 0 ? 0 : c[1] == 1 ? 1 : c[1] == 2 ? 2 : 3];
                System.out.println("      reply=" + reply);
                check(reply.contains("\"outcome\":\"" + expect + "\"") && reply.contains("\"httpStatus\":" + c[0]), "HTTP " + c[0] + " -> " + expect);
            }
            String sent = new String(body.get(), StandardCharsets.UTF_8);
            check(contentType.get().startsWith("multipart/form-data; boundary="), "Content-Type is multipart/form-data with a boundary");
            check("application/octet-stream".equals(accept.get()), "Accept is application/octet-stream");
            check(sent.contains("Content-Disposition: form-data; name=\"file\"; filename=\"NHSSC_T_12_20261208093000_X.xml\"\r\nContent-Type: application/xml\r\n\r\n"), "file part is named file and carries the file name");
            check(sent.contains(xml), "the XML bytes arrive verbatim");
            String boundary = contentType.get().substring(contentType.get().indexOf("boundary=") + 9);
            check(sent.startsWith("--" + boundary + "\r\n") && sent.endsWith("\r\n--" + boundary + "--\r\n"), "body is framed by the boundary");

            // production prefix goes to the production url (overridden here), a bad name makes no request
            Maps cfg = new Maps();
            cfg.put("NHSSC_TEST_URL", url);
            Maps ch = new Maps();
            Maps src = new Maps();
            src.put("linkTrakFileName", "order.xml");
            body.set(null);
            run(upload, scope(cfg, ch, src, xml, new Logger()), new String[] {xml});
            check(body.get() == null && String.valueOf(ch.get("replyJson")).contains("\"outcome\":\"errored\""), "an invalid file name is errored without any request");

            server.stop(0);
            cfg.put("NHSSC_TEST_URL", url);
            Maps ch2 = new Maps();
            Maps src2 = new Maps();
            src2.put("linkTrakFileName", "NHSSC_T_1.xml");
            run(upload, scope(cfg, ch2, src2, xml, new Logger()), new String[] {xml});
            check(String.valueOf(ch2.get("replyJson")).contains("\"outcome\":\"retry\""), "no answer is reported as retry, not thrown");
        } finally {
            server.stop(0);
        }

        if (failures > 0) {
            System.err.println(failures + " failure(s)");
            System.exit(1);
        }
        System.out.println("RhinoChannelScripts: all ok");
    }
}
