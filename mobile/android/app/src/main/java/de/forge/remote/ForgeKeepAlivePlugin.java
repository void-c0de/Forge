package de.forge.remote;

import android.content.Context;
import android.content.Intent;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Welle 65: Capacitor-Bruecke fuer ForgeKeepAliveService (start/stop waehrend aktiver Auftraege). */
@CapacitorPlugin(name = "ForgeKeepAlive")
public class ForgeKeepAlivePlugin extends Plugin {

    @PluginMethod
    public void start(PluginCall call) {
        Context ctx = getContext();
        Intent intent = new Intent(ctx, ForgeKeepAliveService.class);
        String title = call.getString("title", "Forge arbeitet …");
        String body = call.getString("body", "Verbindung zum PC aktiv für Benachrichtigungen");
        intent.putExtra(ForgeKeepAliveService.EXTRA_TITLE, title);
        intent.putExtra(ForgeKeepAliveService.EXTRA_BODY, body);
        JSObject ret = new JSObject();
        try {
            ContextCompat.startForegroundService(ctx, intent);
            ret.put("ok", true);
        } catch (Throwable e) {
            // Android 12+ kann Start aus dem Hintergrund blockieren -> still abfangen, App laeuft weiter
            ret.put("ok", false);
            ret.put("error", e.getMessage());
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        Context ctx = getContext();
        try {
            ctx.stopService(new Intent(ctx, ForgeKeepAliveService.class));
        } catch (Throwable ignored) {
            // egal
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }
}
