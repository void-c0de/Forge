package de.forge.remote;

import android.os.Handler;
import android.os.Looper;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Welle 74, Zitieren: Bruecke zwischen „Zitieren“ in der Auswahl-Leiste von Android (ForgeWebView) und der App.
 * Die App sagt mit setze(an), ob der Eintrag gerade Sinn hat (Chat offen, nicht im Eingabefeld, nichts ausserhalb des Verlaufs markiert). Ereignisse: "leiste" = der Eintrag steht in
 * der Leiste (dann zeigt die App ihren eigenen Knopf nicht), "zitieren" = angetippt.
 */
@CapacitorPlugin(name = "ForgeZitat")
public class ForgeZitatPlugin extends Plugin {

    private static volatile boolean an = false;
    private static volatile ForgeZitatPlugin hier = null;

    @Override
    public void load() {
        hier = this;
    }

    @Override
    protected void handleOnDestroy() {
        if (hier == this) {
            hier = null;
            an = false;
        }
        super.handleOnDestroy();
    }

    @PluginMethod
    public void setze(PluginCall call) {
        boolean neu = Boolean.TRUE.equals(call.getBoolean("an", false));
        if (neu != an) {
            an = neu;
            new Handler(Looper.getMainLooper()).post(ForgeWebView::neuAufbauen);
        }
        call.resolve();
    }

    static boolean aktiv() {
        return an && hier != null;
    }

    /** Ereignis an die App - nie aus dem Aufbau der Leiste heraus, sondern gleich danach. */
    static void melde(final String ereignis) {
        new Handler(Looper.getMainLooper()).post(() -> {
            ForgeZitatPlugin p = hier;
            if (p != null) p.notifyListeners(ereignis, new JSObject());
        });
    }
}
