package de.forge.remote;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.HashMap;
import java.util.Map;

/**
 * Welle 74: PCs mit Forge im Heimnetz finden (mDNS, _forge._tcp) und Netzwechsel melden. Gegenstueck: mobile/src/lib/finden.ts.
 * - start / stop: Suche an/aus. Nur dann ist der MulticastLock gehalten; verlaesst der Benutzer die App, haelt die Suche von selbst an.
 * - Ereignisse: "gefunden" {dienst, host, port, txt}, "weg" {dienst}, "netz" {art} (WLAN/VPN/Mobilfunk gewechselt, neue Adresse).
 * - netz: aktuelle Art der Verbindung (wlan, vpn, mobil, keins) - damit die App sagen kann, ob unterwegs das VPN fehlt.
 * Der NsdManager hat bekannte Schwaechen (nur eine Aufloesung gleichzeitig, "already active", antwortet manchmal nie): alles laeuft
 * auf einem Thread, jede Aufloesung einzeln und mit Frist, die Suche beginnt regelmaessig neu, und kein Fehler beendet die App.
 */
@CapacitorPlugin(name = "ForgeFinden")
public class ForgeFindenPlugin extends Plugin {

    private static final String TYP = "_forge._tcp.";
    private static final long AUFLOESEN_MS = 5_000;
    private static final long STARTEN_MS = 5_000;
    private static final long NEU_MS = 45_000;
    private static final long PAUSE_MS = 2_000;
    private static final int VERSUCHE = 4;

    private final Handler h = new Handler(Looper.getMainLooper());
    private final ArrayDeque<NsdServiceInfo> schlange = new ArrayDeque<>();
    private final Map<String, Integer> versuche = new HashMap<>();
    private boolean gewollt;
    private boolean sichtbar = true;
    private NsdManager.DiscoveryListener sucher;
    /** Zaehlt Suchlaeufe bzw. Aufloesungen: Antworten auf fruehere zaehlen nicht mehr. */
    private int lauf;
    private int aufloesung;
    private boolean loestAuf;
    private WifiManager.MulticastLock sperre;
    private ConnectivityManager.NetworkCallback netz;
    private String netzStand;

    @Override
    public void load() {
        try {
            ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            ConnectivityManager.NetworkCallback cb = new ConnectivityManager.NetworkCallback() {
                @Override
                public void onLinkPropertiesChanged(Network n, LinkProperties lp) {
                    netzNeu(n + " " + lp.getLinkAddresses());
                }

                @Override
                public void onLost(Network n) {
                    netzNeu("");
                }
            };
            if (Build.VERSION.SDK_INT >= 24) cm.registerDefaultNetworkCallback(cb);
            else cm.registerNetworkCallback(new NetworkRequest.Builder().addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET).build(), cb);
            netz = cb;
            // Ohne Netz gestartet: dann ist das erste Netz ein Wechsel (sonst suchte die App erst nach ihrer naechsten Pause)
            if (cm.getActiveNetwork() == null) netzNeu("");
        } catch (Throwable e) {
            netz = null; // ohne Meldung sucht die App in ihren Abstaenden weiter
        }
    }

    private void netzNeu(final String stand) {
        h.post(() -> {
            String alt = netzStand;
            netzStand = stand;
            if (alt == null || alt.equals(stand)) return; // erste Meldung beim Anmelden ist kein Wechsel
            notifyListeners("netz", netzArt());
            if (sucher != null) neuBeginnen(0);
        });
    }

    private JSObject netzArt() {
        String art = "keins";
        try {
            ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            NetworkCapabilities c = cm.getNetworkCapabilities(cm.getActiveNetwork());
            if (c != null) {
                if (c.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) art = "vpn";
                else if (c.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || c.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) art = "wlan";
                else if (c.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) art = "mobil";
            }
        } catch (Throwable ignored) {
            // unbekannt
        }
        JSObject o = new JSObject();
        o.put("art", art);
        return o;
    }

    @PluginMethod
    public void netz(PluginCall call) {
        call.resolve(netzArt());
    }

    @PluginMethod
    public void start(PluginCall call) {
        h.post(() -> {
            gewollt = true;
            beginne();
        });
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        h.post(() -> {
            gewollt = false;
            beende();
        });
        call.resolve();
    }

    private NsdManager nsd() {
        return (NsdManager) getContext().getSystemService(Context.NSD_SERVICE);
    }

    private void beginne() {
        if (!gewollt || !sichtbar || sucher != null) return;
        final int nr = ++lauf;
        halteSperre();
        final boolean[] laeuft = { false };
        NsdManager.DiscoveryListener l = new NsdManager.DiscoveryListener() {
            @Override
            public void onDiscoveryStarted(String typ) {
                h.post(() -> laeuft[0] = true);
            }

            @Override
            public void onStartDiscoveryFailed(String typ, int fehler) {
                h.post(() -> {
                    if (nr != lauf) return;
                    sucher = null; // laeuft nicht: nicht stoppen
                    neuBeginnen(PAUSE_MS);
                });
            }

            @Override
            public void onDiscoveryStopped(String typ) {}

            @Override
            public void onStopDiscoveryFailed(String typ, int fehler) {}

            @Override
            public void onServiceFound(NsdServiceInfo s) {
                h.post(() -> {
                    if (nr != lauf) return;
                    versuche.remove(s.getServiceName());
                    schlange.add(s);
                    loeseAuf();
                });
            }

            @Override
            public void onServiceLost(NsdServiceInfo s) {
                h.post(() -> {
                    if (nr != lauf) return;
                    JSObject o = new JSObject();
                    o.put("dienst", s.getServiceName());
                    notifyListeners("weg", o);
                });
            }
        };
        sucher = l;
        try {
            nsd().discoverServices(TYP, NsdManager.PROTOCOL_DNS_SD, l);
        } catch (Throwable e) {
            sucher = null;
            neuBeginnen(PAUSE_MS);
            return;
        }
        h.postDelayed(() -> { if (nr == lauf && !laeuft[0]) neuBeginnen(0); }, STARTEN_MS);
        h.postDelayed(() -> { if (nr == lauf) neuBeginnen(0); }, NEU_MS);
    }

    private void neuBeginnen(long nach) {
        beende();
        final int nr = lauf;
        h.postDelayed(() -> { if (nr == lauf) beginne(); }, nach);
    }

    /** Suche anhalten; gewollt bleibt, wie es ist. Danach zaehlt keine Antwort dieser Suche mehr. */
    private void beende() {
        lauf++;
        aufloesung++;
        loestAuf = false;
        schlange.clear();
        versuche.clear();
        NsdManager.DiscoveryListener l = sucher;
        sucher = null;
        if (l != null) {
            try {
                nsd().stopServiceDiscovery(l);
            } catch (Throwable ignored) {
                // war schon beendet
            }
        }
        loeseSperre();
    }

    private void loeseAuf() {
        if (loestAuf || sucher == null) return;
        final NsdServiceInfo s = schlange.poll();
        if (s == null) return;
        loestAuf = true;
        final int nr = ++aufloesung;
        final Runnable nochmal = () -> {
            if (nr != aufloesung) return;
            aufloesung++;
            loestAuf = false;
            Integer n = versuche.get(s.getServiceName());
            int bisher = n == null ? 1 : n + 1;
            versuche.put(s.getServiceName(), bisher);
            if (bisher < VERSUCHE) schlange.add(s);
            final int suche = lauf;
            h.postDelayed(() -> { if (suche == lauf) loeseAuf(); }, 400);
        };
        h.postDelayed(nochmal, AUFLOESEN_MS);
        try {
            nsd().resolveService(s, new NsdManager.ResolveListener() {
                @Override
                public void onResolveFailed(NsdServiceInfo x, int fehler) {
                    h.post(nochmal);
                }

                @Override
                public void onServiceResolved(NsdServiceInfo x) {
                    h.post(() -> {
                        if (nr != aufloesung) return;
                        aufloesung++;
                        h.removeCallbacks(nochmal);
                        loestAuf = false;
                        melde(s.getServiceName(), x);
                        loeseAuf();
                    });
                }
            });
        } catch (Throwable e) {
            h.post(nochmal);
        }
    }

    private void melde(String dienst, NsdServiceInfo x) {
        try {
            String host = ipv4(x);
            if (host == null) return;
            JSObject txt = new JSObject();
            for (Map.Entry<String, byte[]> e : x.getAttributes().entrySet()) {
                if (e.getValue() != null) txt.put(e.getKey(), new String(e.getValue(), StandardCharsets.UTF_8));
            }
            JSObject o = new JSObject();
            o.put("dienst", dienst);
            o.put("host", host);
            o.put("port", x.getPort());
            o.put("txt", txt);
            notifyListeners("gefunden", o);
        } catch (Throwable ignored) {
            // ein kaputter Eintrag im Netz ist kein Grund zum Absturz
        }
    }

    private static String ipv4(NsdServiceInfo x) {
        if (Build.VERSION.SDK_INT >= 34) {
            for (InetAddress a : x.getHostAddresses()) if (a instanceof Inet4Address) return a.getHostAddress();
        }
        InetAddress a = x.getHost();
        return a instanceof Inet4Address ? a.getHostAddress() : null;
    }

    private void halteSperre() {
        try {
            if (sperre == null) {
                WifiManager w = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                sperre = w.createMulticastLock("forge-finden");
                sperre.setReferenceCounted(false);
            }
            sperre.acquire();
        } catch (Throwable e) {
            sperre = null; // viele Geraete finden auch ohne
        }
    }

    private void loeseSperre() {
        try {
            if (sperre != null && sperre.isHeld()) sperre.release();
        } catch (Throwable ignored) {
            // schon frei
        }
    }

    @Override
    protected void handleOnStop() {
        h.post(() -> {
            sichtbar = false;
            beende();
        });
    }

    @Override
    protected void handleOnStart() {
        h.post(() -> {
            sichtbar = true;
            beginne();
        });
    }

    @Override
    protected void handleOnDestroy() {
        gewollt = false;
        beende();
        h.removeCallbacksAndMessages(null);
        try {
            if (netz != null) ((ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE)).unregisterNetworkCallback(netz);
        } catch (Throwable ignored) {
            // war nicht angemeldet
        }
        netz = null;
    }
}
