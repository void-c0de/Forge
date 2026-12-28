package de.forge.remote;

import android.content.Intent;
import android.graphics.Color;
import android.os.Build;
import android.view.View;
import android.view.Window;
import androidx.core.view.WindowCompat;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Kleine Dinge des Systems: Farbe der Navigationsleiste unten (folgt Hell/Dunkel der App) und das Teilen-Fenster von Android. */
@CapacitorPlugin(name = "ForgeSystem")
public class ForgeSystemPlugin extends Plugin {

    @PluginMethod
    public void unten(PluginCall call) {
        final String farbe = call.getString("farbe", "#171716");
        final boolean hell = Boolean.TRUE.equals(call.getBoolean("hell", false));
        getActivity().runOnUiThread(() -> {
            try {
                Window w = getActivity().getWindow();
                int f = Color.parseColor(farbe);
                w.setNavigationBarColor(f);
                w.getDecorView().setBackgroundColor(f); // beim Oeffnen der Tastatur blitzt sonst eine fremde Farbe auf
                View v = w.getDecorView();
                WindowCompat.getInsetsController(w, v).setAppearanceLightNavigationBars(hell);
                if (Build.VERSION.SDK_INT >= 29) w.setNavigationBarContrastEnforced(false);
                call.resolve();
            } catch (Exception e) {
                call.reject("Farbe ging nicht: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void teilen(PluginCall call) {
        try {
            Intent i = new Intent(Intent.ACTION_SEND);
            i.setType("text/plain");
            i.putExtra(Intent.EXTRA_SUBJECT, call.getString("titel", "Forge"));
            i.putExtra(Intent.EXTRA_TEXT, call.getString("text", ""));
            getActivity().startActivity(Intent.createChooser(i, null));
            call.resolve();
        } catch (Exception e) {
            call.reject("Teilen ging nicht: " + e.getMessage());
        }
    }
}
