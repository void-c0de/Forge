package de.forge.remote;

import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Welle 15: Auto-Update der Android-App (Gegenstueck: mobile/src/lib/updater.ts, Bruecke: mobile/src/lib/update-native.ts).
 * - request: GET an die GitHub-API, ohne Token (oeffentliches Projekt) oder mit dem Lese-Token des Benutzers. Den Token bekommt
 *   nur https://api.github.com (hier erzwungen, nicht nur in JS); Weiterleitungen (signierte Download-Adresse) werden OHNE Token
 *   verfolgt. Nur https. Ueber Benutzer oder Geraet geht nichts mit: der User-Agent ist nur "Forge-Updater".
 * - download: APK in den App-Cache (cacheDir/updates) laden - erst als <name>.part, nach vollstaendigem Lesen umbenannt
 *   (eine halbe Datei traegt nie den Endnamen) -, sha256 mitrechnen, Fortschritt als Ereignis "progress", hoechstens MAX_APK_BYTES.
 * - canInstall / openInstallSettings: Erlaubnis "Unbekannte Apps installieren" (REQUEST_INSTALL_PACKAGES) pruefen bzw. die
 *   Einstellung fuer Forge oeffnen.
 * - install: sha256 erneut pruefen, dann die FileProvider-Adresse an den Android-Paketinstaller (ACTION_VIEW). Android fragt
 *   einmal "Installieren?" - still geht es unter Android nicht. Gleicher Signierschluessel = Drueberinstallieren klappt.
 * Fehler tragen einen Code (NETWORK, TIMEOUT, STALLED, CANCELLED, TOO_LARGE, NO_SPACE, INSECURE_URL, HTTP_<status> (Antwort der API),
 * DL_<status> (Antwort des Download-Servers nach der Weiterleitung), NO_PERMISSION, HASH_MISMATCH, NOT_FOUND, UNSUPPORTED, BAD_NAME, IO), die JS-Seite macht daraus deutsche Meldungen.
 */
@CapacitorPlugin(name = "ForgeUpdate")
public class ForgeUpdatePlugin extends Plugin {

    private static final String UA = "Forge-Updater";
    private static final String DIR = "updates";
    private static final int MAX_REDIRECTS = 5;
    private static final long PROGRESS_EVERY_MS = 250;
    private static final String APK_MIME = "application/vnd.android.package-archive";
    /** Einziger Server, der den Token bekommt. */
    private static final String API_HOST = "api.github.com";
    /** Groesste erlaubte APK (wie APK_MAX_BYTES in mobile/src/lib/updater.ts). */
    private static final long MAX_APK_BYTES = 200L * 1024 * 1024;
    private static final String PART = ".part";

    private final ExecutorService net = Executors.newCachedThreadPool();
    private volatile HttpURLConnection active;
    private volatile boolean cancelRequested;
    private volatile boolean downloading;

    /** Fehler mit Code fuer die JS-Seite. */
    private static final class UpdErr extends Exception {
        final String code;

        UpdErr(String code, String msg) {
            super(msg);
            this.code = code;
        }
    }

    private static final class Opened {
        final HttpURLConnection conn;
        final int status;
        final Kopf kopf;
        /** Antwort nach einer Weiterleitung (Download-Server), nicht mehr von der API selbst. */
        final boolean weiter;

        Opened(HttpURLConnection conn, int status, Kopf kopf, boolean weiter) {
            this.conn = conn;
            this.status = status;
            this.kopf = kopf;
            this.weiter = weiter;
        }
    }

    /** Kopfzeilen der API-Antwort: Ablauf des Tokens und Abfragelimit (fehlende = null). */
    private static final class Kopf {
        String expiration;
        String rateRemaining;
        String rateReset;
        String retryAfter;
        String datum;

        void lies(HttpURLConnection c) {
            expiration = c.getHeaderField("github-authentication-token-expiration");
            rateRemaining = c.getHeaderField("x-ratelimit-remaining");
            rateReset = c.getHeaderField("x-ratelimit-reset");
            retryAfter = c.getHeaderField("Retry-After");
            datum = c.getHeaderField("Date");
        }
    }

    // ------------------------------------------------------------------------------------------------
    // Hilfen
    // ------------------------------------------------------------------------------------------------

    private static int clampMs(long v, int def) {
        if (v <= 0) return def;
        return (int) Math.max(1000, Math.min(v, 300_000));
    }

    private File updateDir() {
        File d = new File(getContext().getCacheDir(), DIR);
        if (!d.isDirectory()) d.mkdirs();
        return d;
    }

    /** Nur Dateien direkt im Update-Ordner (kein Pfad aus der JS-Seite darf woanders hinzeigen). */
    private File inUpdateDir(String path) {
        if (path == null || path.isEmpty()) return null;
        try {
            File f = new File(path).getCanonicalFile();
            File dir = updateDir().getCanonicalFile();
            File parent = f.getParentFile();
            return parent != null && parent.equals(dir) ? f : null;
        } catch (IOException e) {
            return null;
        }
    }

    private static boolean sameFile(File a, File canonicalB) {
        try {
            return a.getCanonicalFile().equals(canonicalB);
        } catch (IOException e) {
            return false;
        }
    }

    private static String hex(byte[] b) {
        StringBuilder sb = new StringBuilder(b.length * 2);
        for (byte x : b) sb.append(String.format(Locale.ROOT, "%02x", x & 0xff));
        return sb.toString();
    }

    private static MessageDigest sha256() throws UpdErr {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new UpdErr("IO", "SHA-256 fehlt");
        }
    }

    private static String sha256Of(File f) throws IOException, UpdErr {
        MessageDigest md = sha256();
        try (InputStream in = new FileInputStream(f)) {
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) != -1) md.update(buf, 0, n);
        }
        return hex(md.digest());
    }

    private static boolean noSpace(IOException e) {
        String m = String.valueOf(e.getMessage());
        return m.contains("ENOSPC") || m.toLowerCase(Locale.ROOT).contains("no space");
    }

    private static String readText(InputStream in, int maxBytes) throws IOException, UpdErr {
        try (InputStream s = in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[16 * 1024];
            int n;
            while ((n = s.read(buf)) != -1) {
                if (out.size() + n > maxBytes) throw new UpdErr("TOO_LARGE", "Antwort zu gross");
                out.write(buf, 0, n);
            }
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    /**
     * Verbindung oeffnen und Weiterleitungen selbst verfolgen: der Token geht nur an die erste Adresse (api.github.com),
     * weitergeleitete Adressen (signierte Download-Adresse) bekommen ihn nie. Nur https.
     */
    private Opened open(String url, String token, String accept, int connectTimeout, int readTimeout, boolean track) throws UpdErr {
        URL u;
        try {
            u = new URL(url);
        } catch (IOException e) {
            throw new UpdErr("INSECURE_URL", "Ungueltige Adresse");
        }
        String auth = token;
        // Token nur an https://api.github.com (Standard-Port) - egal, welche Adresse die JS-Seite schickt
        if (auth != null && !auth.isEmpty()
            && (!"https".equalsIgnoreCase(u.getProtocol()) || !API_HOST.equalsIgnoreCase(u.getHost()) || (u.getPort() != -1 && u.getPort() != 443))) {
            throw new UpdErr("INSECURE_URL", "Token nur fuer api.github.com");
        }
        Kopf kopf = new Kopf();
        for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
            if (!"https".equalsIgnoreCase(u.getProtocol())) throw new UpdErr("INSECURE_URL", "Nur https erlaubt");
            HttpURLConnection c = null;
            try {
                c = (HttpURLConnection) u.openConnection();
                c.setInstanceFollowRedirects(false);
                c.setConnectTimeout(connectTimeout);
                c.setReadTimeout(readTimeout);
                c.setUseCaches(false);
                c.setRequestProperty("User-Agent", UA);
                c.setRequestProperty("Accept", accept);
                if (auth != null && !auth.isEmpty()) {
                    c.setRequestProperty("Authorization", "Bearer " + auth);
                    c.setRequestProperty("X-GitHub-Api-Version", "2022-11-28");
                }
                if (track) {
                    active = c;
                    if (cancelRequested) throw new UpdErr("CANCELLED", "Abgebrochen");
                }
                int code = c.getResponseCode();
                if (hop == 0) kopf.lies(c);
                if (code >= 300 && code < 400 && code != 304) {
                    String loc = c.getHeaderField("Location");
                    c.disconnect();
                    if (loc == null || loc.isEmpty()) throw new UpdErr("NETWORK", "Weiterleitung ohne Ziel");
                    u = new URL(u, loc);
                    auth = null; // nie an einen anderen Server
                    continue;
                }
                return new Opened(c, code, kopf, hop > 0);
            } catch (UpdErr e) {
                if (c != null) c.disconnect();
                throw e;
            } catch (SocketTimeoutException e) {
                if (c != null) c.disconnect();
                if (track && cancelRequested) throw new UpdErr("CANCELLED", "Abgebrochen");
                throw new UpdErr("TIMEOUT", "Zeitlimit");
            } catch (IOException e) {
                if (track && cancelRequested) {
                    if (c != null) c.disconnect();
                    throw new UpdErr("CANCELLED", "Abgebrochen");
                }
                // Aeltere HttpURLConnection-Versionen werfen bei 401 ohne WWW-Authenticate statt den Status zu liefern
                if (c != null && String.valueOf(e.getMessage()).toLowerCase(Locale.ROOT).contains("authentication challenge")) {
                    return new Opened(c, 401, kopf, hop > 0);
                }
                if (c != null) c.disconnect();
                throw new UpdErr("NETWORK", String.valueOf(e.getMessage()));
            }
        }
        throw new UpdErr("NETWORK", "Zu viele Weiterleitungen");
    }

    private boolean allowedToInstall() {
        Context ctx = getContext();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) return ctx.getPackageManager().canRequestPackageInstalls();
        try {
            return Settings.Secure.getInt(ctx.getContentResolver(), Settings.Secure.INSTALL_NON_MARKET_APPS) == 1;
        } catch (Settings.SettingNotFoundException e) {
            return false;
        }
    }

    private void startOnUi(final PluginCall call, final Intent primary, final Intent fallback) {
        getActivity().runOnUiThread(() -> {
            try {
                getActivity().startActivity(primary);
                call.resolve();
            } catch (ActivityNotFoundException e) {
                if (fallback != null) {
                    try {
                        getActivity().startActivity(fallback);
                        call.resolve();
                        return;
                    } catch (Exception e2) {
                        call.reject(String.valueOf(e2.getMessage()), "IO");
                        return;
                    }
                }
                call.reject("Keine passende App gefunden", "IO");
            } catch (Exception e) {
                call.reject(String.valueOf(e.getMessage()), "IO");
            }
        });
    }

    // ------------------------------------------------------------------------------------------------
    // Plugin-Methoden
    // ------------------------------------------------------------------------------------------------

    @PluginMethod
    public void request(final PluginCall call) {
        final String url = call.getString("url", "");
        final String token = call.getString("token", "");
        final String accept = call.getString("accept", "application/vnd.github+json");
        final int timeout = clampMs(call.getData().optLong("timeoutMs", 30_000), 30_000);
        final int maxBytes = (int) Math.max(1024, Math.min(call.getData().optLong("maxBytes", 1_048_576), 4L * 1_048_576));
        net.execute(() -> {
            HttpURLConnection c = null;
            try {
                Opened o = open(url, token, accept, timeout, timeout, false);
                c = o.conn;
                String body = "";
                if (o.status >= 200 && o.status < 300) body = readText(c.getInputStream(), maxBytes);
                JSObject r = new JSObject();
                r.put("status", o.status);
                r.put("body", body);
                if (o.kopf.expiration != null) r.put("expiration", o.kopf.expiration);
                if (o.kopf.rateRemaining != null) r.put("rateRemaining", o.kopf.rateRemaining);
                if (o.kopf.rateReset != null) r.put("rateReset", o.kopf.rateReset);
                if (o.kopf.retryAfter != null) r.put("retryAfter", o.kopf.retryAfter);
                if (o.kopf.datum != null) r.put("date", o.kopf.datum);
                if (o.weiter) r.put("redirected", true);
                call.resolve(r);
            } catch (UpdErr e) {
                call.reject(e.getMessage(), e.code);
            } catch (SocketTimeoutException e) {
                call.reject("Zeitlimit", "TIMEOUT");
            } catch (IOException e) {
                call.reject(String.valueOf(e.getMessage()), "NETWORK");
            } catch (Exception e) {
                call.reject(String.valueOf(e.getMessage()), "IO");
            } finally {
                if (c != null) c.disconnect();
            }
        });
    }

    @PluginMethod
    public void download(final PluginCall call) {
        final String url = call.getString("url", "");
        final String token = call.getString("token", "");
        final String name = call.getString("fileName", "");
        final long size = call.getData().optLong("size", 0);
        final int timeout = clampMs(call.getData().optLong("timeoutMs", 30_000), 30_000);
        final int idle = clampMs(call.getData().optLong("idleMs", 60_000), 60_000);
        if (name == null || !name.matches("[A-Za-z0-9._-]{1,120}\\.apk")) {
            call.reject("Ungueltiger Dateiname", "BAD_NAME");
            return;
        }
        if (size <= 0) {
            call.reject("Groesse fehlt", "IO");
            return;
        }
        if (size > MAX_APK_BYTES) {
            call.reject("Datei zu gross", "TOO_LARGE");
            return;
        }
        if (downloading) {
            call.reject("Es laeuft schon ein Download", "IO");
            return;
        }
        downloading = true;
        cancelRequested = false;
        net.execute(() -> {
            File out = new File(updateDir(), name);
            File part = new File(updateDir(), name + PART);
            HttpURLConnection c = null;
            JSObject result = null;
            String failMsg = null;
            String failCode = null;
            try {
                Opened o = open(url, token, "application/octet-stream", timeout, idle, true);
                c = o.conn;
                if (o.status < 200 || o.status >= 300) throw new UpdErr((o.weiter ? "DL_" : "HTTP_") + o.status, "HTTP " + o.status);
                MessageDigest md = sha256();
                long got = 0;
                long lastEmit = 0;
                try (InputStream in = c.getInputStream(); FileOutputStream os = new FileOutputStream(part)) {
                    byte[] buf = new byte[64 * 1024];
                    int n;
                    while (true) {
                        try {
                            n = in.read(buf);
                        } catch (SocketTimeoutException e) {
                            if (cancelRequested) throw new UpdErr("CANCELLED", "Abgebrochen");
                            throw new UpdErr("STALLED", "Keine Daten");
                        }
                        if (n == -1) break;
                        if (cancelRequested) throw new UpdErr("CANCELLED", "Abgebrochen");
                        got += n;
                        if (got > size) throw new UpdErr("TOO_LARGE", "Groesser als angekuendigt");
                        md.update(buf, 0, n);
                        os.write(buf, 0, n);
                        long now = System.currentTimeMillis();
                        if (now - lastEmit >= PROGRESS_EVERY_MS) {
                            lastEmit = now;
                            JSObject p = new JSObject();
                            p.put("received", got);
                            p.put("total", size);
                            notifyListeners("progress", p);
                        }
                    }
                    os.flush();
                    os.getFD().sync();
                }
                // Erst jetzt den Endnamen vergeben (gleiches Verzeichnis = atomar)
                if (out.exists() && !out.delete()) throw new UpdErr("IO", "Alte Datei laesst sich nicht ersetzen");
                if (!part.renameTo(out)) throw new UpdErr("IO", "Umbenennen fehlgeschlagen");
                JSObject p = new JSObject();
                p.put("received", got);
                p.put("total", size);
                notifyListeners("progress", p);
                JSObject r = new JSObject();
                r.put("path", out.getAbsolutePath());
                r.put("size", got);
                r.put("sha256", hex(md.digest()));
                result = r;
            } catch (UpdErr e) {
                failMsg = e.getMessage();
                failCode = cancelRequested ? "CANCELLED" : e.code;
            } catch (IOException e) {
                if (cancelRequested) { failMsg = "Abgebrochen"; failCode = "CANCELLED"; }
                else if (noSpace(e)) { failMsg = "Kein Speicherplatz"; failCode = "NO_SPACE"; }
                else { failMsg = String.valueOf(e.getMessage()); failCode = "NETWORK"; }
            } catch (Exception e) {
                failMsg = String.valueOf(e.getMessage());
                failCode = "IO";
            } finally {
                if (c != null) c.disconnect();
                active = null;
                part.delete(); // Abbruch/Fehler: nur die halbe .part-Datei weg, eine vorhandene fertige APK bleibt unberuehrt
                downloading = false;
            }
            // Erst nach dem Aufraeumen antworten: sonst lehnte ein sofortiger neuer Versuch mit "laeuft schon" ab
            if (result != null) call.resolve(result);
            else call.reject(failMsg, failCode);
        });
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        cancelRequested = true;
        HttpURLConnection c = active;
        if (c != null) {
            net.execute(c::disconnect);
        }
        call.resolve();
    }

    @PluginMethod
    public void discard(PluginCall call) {
        File f = inUpdateDir(call.getString("path", ""));
        if (f != null && f.exists()) f.delete();
        call.resolve();
    }

    @PluginMethod
    public void cleanup(PluginCall call) {
        // keep ist kanonisch (inUpdateDir); die Liste ebenfalls kanonisch vergleichen - getCacheDir() liefert /data/user/0/...,
        // kanonisch ist das oft /data/data/... (Symlink). Sonst loeschte der Start die geladene APK, die er behalten soll.
        File keep = inUpdateDir(call.getString("keep", ""));
        File[] files = updateDir().listFiles();
        boolean kept = false;
        if (files != null) {
            for (File f : files) {
                if (keep != null && sameFile(f, keep)) {
                    kept = f.isFile();
                    continue;
                }
                if (!downloading) f.delete();
            }
        }
        JSObject r = new JSObject();
        r.put("kept", kept);
        call.resolve(r);
    }

    @PluginMethod
    public void canInstall(PluginCall call) {
        JSObject r = new JSObject();
        r.put("allowed", allowedToInstall());
        call.resolve(r);
    }

    @PluginMethod
    public void openInstallSettings(PluginCall call) {
        Intent generic = new Intent(Settings.ACTION_SECURITY_SETTINGS);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()));
            startOnUi(call, i, new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES));
        } else {
            startOnUi(call, generic, null);
        }
    }

    @PluginMethod
    public void install(final PluginCall call) {
        final String path = call.getString("path", "");
        final String expect = String.valueOf(call.getString("sha256", "")).toLowerCase(Locale.ROOT);
        net.execute(() -> {
            try {
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) throw new UpdErr("UNSUPPORTED", "Android aelter als 7");
                File f = inUpdateDir(path);
                if (f == null || !f.isFile()) throw new UpdErr("NOT_FOUND", "Datei fehlt");
                if (!allowedToInstall()) throw new UpdErr("NO_PERMISSION", "Installieren nicht erlaubt");
                String got = sha256Of(f);
                if (!got.equals(expect)) {
                    f.delete();
                    throw new UpdErr("HASH_MISMATCH", "Pruefsumme falsch");
                }
                Context ctx = getContext();
                Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", f);
                Intent i = new Intent(Intent.ACTION_VIEW);
                i.setDataAndType(uri, APK_MIME);
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                startOnUi(call, i, null);
            } catch (UpdErr e) {
                call.reject(e.getMessage(), e.code);
            } catch (Exception e) {
                call.reject(String.valueOf(e.getMessage()), "IO");
            }
        });
    }
}
