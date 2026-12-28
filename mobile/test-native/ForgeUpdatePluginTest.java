// Welle 15 (Pruefung): echter JVM-Test des nativen Plugins mobile/android/.../ForgeUpdatePlugin.java - ohne Android-Geraet.
// Die Android-/Capacitor-Klassen sind kleine Attrappen (test-native/stubs, nur was das Plugin benutzt), das Plugin selbst ist
// der unveraenderte Quelltext. Ein HTTPS-Testserver auf 127.0.0.1 (selbstsigniertes Zertifikat, nur hier vertraut) spielt den
// signierten Download-Server. Geprueft: Token nur an https://api.github.com, Weiterleitung, sha256, .part-Datei mit Endnamen
// erst nach vollstaendigem Download, fertige APK bleibt bei Fehlern unberuehrt, Groessengrenze, Pfad-Injection, cleanup mit
// Symlink-Cache (/data/user/0 -> /data/data), Installation nur mit richtiger Pruefsumme. Kein Internet, kein echter Token.
// Start: bash mobile/test-native/run.sh (laeuft auch in der Action Android-APK).
import com.getcapacitor.PluginCall;
import com.sun.net.httpserver.HttpsConfigurator;
import com.sun.net.httpserver.HttpsServer;
import de.forge.remote.ForgeUpdatePlugin;
import java.io.File;
import java.io.FileInputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.List;
import java.util.Random;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.KeyManagerFactory;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManagerFactory;

public class ForgeUpdatePluginTest {
    static int fails = 0;
    static final String TOKEN = "github_pat_ERFUNDEN_jvm_test_1";

    static void check(boolean ok, String what) {
        System.out.println((ok ? "OK     " : "FEHLER ") + what);
        if (!ok) fails++;
    }

    static String hex(byte[] b) {
        StringBuilder s = new StringBuilder();
        for (byte x : b) s.append(String.format("%02x", x & 0xff));
        return s.toString();
    }

    /** Plugin-Methode aufrufen und auf resolve/reject warten (Ergebnis als Text, "REJECT:<code>:<text>" bei Fehlern). */
    static String run(Consumer<PluginCall> m, PluginCall c) {
        try {
            m.accept(c);
            return String.valueOf(c.done.get(20, TimeUnit.SECONDS));
        } catch (Exception e) {
            return "AUSNAHME:" + e;
        }
    }

    static PluginCall call(Object... kv) {
        PluginCall c = new PluginCall();
        for (int i = 0; i < kv.length; i += 2) c.data.put((String) kv[i], kv[i + 1]);
        return c;
    }

    public static void main(String[] a) {
        try {
            test(a[0]);
        } catch (Throwable t) {
            t.printStackTrace();
            fails++;
        }
        System.out.println(fails == 0 ? "ALLE OK" : fails + " FEHLER");
        System.exit(fails == 0 ? 0 : 1); // Thread-Pool des Plugins und Testserver sind keine Daemon-Threads
    }

    static void test(String dir) throws Exception {
        // HTTPS-Testserver (Zertifikat aus run.sh, nur fuer 127.0.0.1)
        KeyStore ks = KeyStore.getInstance("PKCS12");
        try (FileInputStream in = new FileInputStream(dir + "/ks.p12")) { ks.load(in, "erfunden".toCharArray()); }
        KeyManagerFactory kmf = KeyManagerFactory.getInstance("SunX509");
        kmf.init(ks, "erfunden".toCharArray());
        SSLContext serverCtx = SSLContext.getInstance("TLS");
        serverCtx.init(kmf.getKeyManagers(), null, null);
        TrustManagerFactory tmf = TrustManagerFactory.getInstance("PKIX");
        tmf.init(ks);
        SSLContext clientCtx = SSLContext.getInstance("TLS");
        clientCtx.init(null, tmf.getTrustManagers(), null);
        HttpsURLConnection.setDefaultSSLSocketFactory(clientCtx.getSocketFactory());

        byte[] apk = new byte[300_000];
        new Random(7).nextBytes(apk);
        String apkSha = hex(MessageDigest.getInstance("SHA-256").digest(apk));
        List<String> seen = new CopyOnWriteArrayList<>();
        List<String> agenten = new CopyOnWriteArrayList<>();
        HttpsServer srv = HttpsServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        srv.setHttpsConfigurator(new HttpsConfigurator(serverCtx));
        srv.createContext("/", ex -> {
            String p = ex.getRequestURI().getPath();
            agenten.add(ex.getRequestHeaders().getFirst("User-Agent"));
            seen.add(p + " auth=" + ex.getRequestHeaders().getFirst("Authorization"));
            if (p.equals("/json")) {
                byte[] b = "{\"ok\":1}".getBytes(StandardCharsets.UTF_8);
                ex.sendResponseHeaders(200, b.length);
                ex.getResponseBody().write(b);
            } else if (p.equals("/weiter")) {
                ex.getResponseHeaders().add("Location", "/apk");
                ex.sendResponseHeaders(302, -1);
            } else if (p.equals("/limit")) {
                ex.getResponseHeaders().add("x-ratelimit-remaining", "0");
                ex.getResponseHeaders().add("x-ratelimit-reset", "1766229600");
                ex.getResponseHeaders().add("Retry-After", "90");
                ex.sendResponseHeaders(403, -1);
            } else if (p.equals("/weiter-weg")) {
                ex.getResponseHeaders().add("Location", "/weg");
                ex.sendResponseHeaders(302, -1);
            } else if (p.equals("/apk")) {
                ex.sendResponseHeaders(200, apk.length);
                ex.getResponseBody().write(apk);
            } else {
                ex.sendResponseHeaders(404, -1);
            }
            ex.close();
        });
        srv.start();
        String base = "https://127.0.0.1:" + srv.getAddress().getPort();

        // App-Cache ueber einen Symlink wie auf dem Handy (getCacheDir() = /data/user/0/<paket>/cache, kanonisch /data/data/...)
        Files.createDirectories(Paths.get(dir, "data", "paket", "cache"));
        Path user0 = Files.createDirectories(Paths.get(dir, "user")).resolve("0");
        Files.createSymbolicLink(user0, Paths.get(dir, "data"));
        android.content.Context.cache = user0.resolve("paket").resolve("cache").toFile();
        File upd = new File(android.content.Context.cache, "updates");

        ForgeUpdatePlugin p = new ForgeUpdatePlugin();

        // ---- Token nur an https://api.github.com ----
        String r = run(p::request, call("url", base + "/json", "token", TOKEN));
        check(r.startsWith("REJECT:INSECURE_URL"), "Token an einen anderen Server abgelehnt (" + r + ")");
        check(seen.isEmpty(), "dabei keine Anfrage gesendet");
        check(run(p::request, call("url", "https://api.github.com.boese.example/x", "token", TOKEN)).startsWith("REJECT:INSECURE_URL"), "api.github.com.boese.example abgelehnt");
        check(run(p::request, call("url", "https://api.github.com:8443/x", "token", TOKEN)).startsWith("REJECT:INSECURE_URL"), "api.github.com mit anderem Port abgelehnt");
        check(run(p::request, call("url", "http://api.github.com/x", "token", TOKEN)).startsWith("REJECT:INSECURE_URL"), "http abgelehnt");
        check(run(p::download, call("url", base + "/apk", "token", TOKEN, "fileName", "Forge-Remote.apk", "size", (long) apk.length)).startsWith("REJECT:INSECURE_URL"), "Download mit Token an anderen Server abgelehnt");
        r = run(p::request, call("url", base + "/json"));
        check(r.contains("status=200") && r.contains("{\"ok\":1}"), "ohne Token: GET klappt (" + r + ")");

        // ---- Ohne Token: Abfragelimit und Fehler der API von denen des Download-Servers unterscheiden ----
        r = run(p::request, call("url", base + "/limit"));
        check(r.contains("status=403") && r.contains("rateReset=1766229600") && r.contains("retryAfter=90") && r.contains("date=") && !r.contains("redirected"), "Limit: Status und Zeiten kommen an (" + r + ")");
        r = run(p::request, call("url", base + "/weiter-weg"));
        check(r.contains("status=404") && r.contains("redirected=true"), "Antwort nach der Weiterleitung ist gekennzeichnet (" + r + ")");
        check(run(p::download, call("url", base + "/limit", "fileName", "x.apk", "size", 10L)).startsWith("REJECT:HTTP_403"), "Download: Fehler der API = HTTP_<status>");
        check(run(p::download, call("url", base + "/weiter-weg", "fileName", "x.apk", "size", 10L)).startsWith("REJECT:DL_404"), "Download: Fehler des Download-Servers = DL_<status>");

        // ---- Download ----
        Files.createDirectories(upd.toPath());
        File apkFile = new File(upd, "Forge-Remote.apk");
        Files.write(apkFile.toPath(), "FERTIG-GEPRUEFT".getBytes(StandardCharsets.UTF_8));
        r = run(p::download, call("url", base + "/apk", "fileName", "Forge-Remote.apk", "size", 1000L));
        check(r.startsWith("REJECT:TOO_LARGE"), "mehr Bytes als angekuendigt -> TOO_LARGE");
        check(apkFile.isFile() && new String(Files.readAllBytes(apkFile.toPath()), StandardCharsets.UTF_8).equals("FERTIG-GEPRUEFT"), "vorhandene fertige APK bleibt bei einem gescheiterten Download unberuehrt");
        check(!new File(upd, "Forge-Remote.apk.part").exists(), "halbe .part-Datei geloescht");

        r = run(p::download, call("url", base + "/weiter", "fileName", "Forge-Remote.apk", "size", (long) apk.length));
        check(r.contains("sha256=" + apkSha) && r.contains("size=" + apk.length), "Download ueber Weiterleitung mit sha256 und Groesse");
        check(Arrays.equals(Files.readAllBytes(apkFile.toPath()), apk), "Endname traegt erst jetzt die neue Datei");
        check(!new File(upd, "Forge-Remote.apk.part").exists(), "keine .part-Reste");
        check(!p.events.isEmpty(), "Fortschritt gemeldet");
        check(run(p::download, call("url", base + "/apk", "fileName", "../boese.apk", "size", 10L)).startsWith("REJECT:BAD_NAME"), "Pfad im Dateinamen abgelehnt");
        check(run(p::download, call("url", base + "/apk", "fileName", "x.apk", "size", 300L * 1024 * 1024)).startsWith("REJECT:TOO_LARGE"), "mehr als 200 MB abgelehnt");

        // ---- Neustart: JS hat getAbsolutePath() gespeichert (nicht kanonisch) -> cleanup(keep) behaelt die APK ----
        String stored = apkFile.getAbsolutePath();
        Files.write(new File(upd, "rest.apk.part").toPath(), "Rest".getBytes(StandardCharsets.UTF_8));
        r = run(p::cleanup, call("keep", stored));
        check(r.contains("kept=true") && apkFile.isFile(), "cleanup behaelt die geladene APK trotz Symlink-Cache (" + r + ")");
        check(!new File(upd, "rest.apk.part").exists(), "cleanup loescht Reste");

        // ---- Installieren ----
        File outside = new File(dir, "aussen.apk");
        Files.write(outside.toPath(), apk);
        check(run(p::install, call("path", upd.getAbsolutePath() + "/../../../../aussen.apk", "sha256", apkSha)).startsWith("REJECT:NOT_FOUND"), "Pfad ausserhalb des Update-Ordners (..) abgelehnt");
        check(run(p::discard, call("path", outside.getAbsolutePath())).equals("ok") && outside.isFile(), "discard loescht nichts ausserhalb des Update-Ordners");
        check(run(p::install, call("path", stored, "sha256", apkSha.toUpperCase())).equals("ok"), "Installationsdialog mit richtiger Pruefsumme");
        check(run(p::install, call("path", stored, "sha256", "0".repeat(64))).startsWith("REJECT:HASH_MISMATCH") && !apkFile.exists(), "falsche Pruefsumme -> Datei verworfen, nichts installiert");

        check(seen.stream().allMatch(s -> s.endsWith("auth=null")), "Testserver hat nie einen Token gesehen: " + seen);
        check(!agenten.isEmpty() && agenten.stream().allMatch("Forge-Updater"::equals), "nennt sich nur Forge-Updater: " + agenten);
        srv.stop(0);
    }
}
