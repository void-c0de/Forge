package de.forge.remote;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Welle 15: eigenes Plugin fuer das Auto-Update (Download, sha256, Installationsdialog)
        registerPlugin(ForgeUpdatePlugin.class);
        // Welle 65: Foreground-Service fuer zuverlaessige Push-Benachrichtigungen waehrend aktiver Auftraege
        registerPlugin(ForgeKeepAlivePlugin.class);
        // Welle 74: „Zitieren“ in der Auswahl-Leiste von Android (ForgeWebView)
        registerPlugin(ForgeZitatPlugin.class);
        // Welle 74: PC im Heimnetz finden und Netzwechsel melden
        registerPlugin(ForgeFindenPlugin.class);
        // Welle 74: Farbe der Leiste unten und Teilen, Zurueck-Geste mit Vorschau, Fotos unter dem Eingabefeld
        registerPlugin(ForgeSystemPlugin.class);
        registerPlugin(ForgeGestePlugin.class);
        registerPlugin(ForgeFotosPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
