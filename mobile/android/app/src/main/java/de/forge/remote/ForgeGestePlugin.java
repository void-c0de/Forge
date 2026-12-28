package de.forge.remote;

import androidx.activity.BackEventCompat;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Zurueck-Geste von Android mit Vorschau: meldet Beginn, Fortschritt (0..1), Abbruch und Ende an die App (src/lib/geste.ts). Aeltere
 * Geraete und die Zurueck-Taste melden nur das Ende. Laeuft erst, wenn die App "an" aufruft; davor gilt der Weg von @capacitor/app.
 */
@CapacitorPlugin(name = "ForgeGeste")
public class ForgeGestePlugin extends Plugin {
    private OnBackPressedCallback ruf;

    @PluginMethod
    public void an(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (ruf == null) {
                ruf = new OnBackPressedCallback(true) {
                    @Override public void handleOnBackStarted(BackEventCompat e) { notifyListeners("start", fortschritt(e)); }
                    @Override public void handleOnBackProgressed(BackEventCompat e) { notifyListeners("weiter", fortschritt(e)); }
                    @Override public void handleOnBackCancelled() { notifyListeners("ab", new JSObject()); }
                    @Override public void handleOnBackPressed() { notifyListeners("zurueck", new JSObject()); }
                };
                getActivity().getOnBackPressedDispatcher().addCallback(getActivity(), ruf);
            }
            call.resolve();
        });
    }

    private static JSObject fortschritt(BackEventCompat e) {
        JSObject o = new JSObject();
        o.put("p", (double) e.getProgress());
        return o;
    }
}
