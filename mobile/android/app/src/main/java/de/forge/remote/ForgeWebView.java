package de.forge.remote;

import android.content.Context;
import android.graphics.Rect;
import android.util.AttributeSet;
import android.view.ActionMode;
import android.view.Menu;
import android.view.MenuItem;
import android.view.View;
import android.view.inputmethod.InputMethodManager;
import com.getcapacitor.CapacitorWebView;

/**
 * Welle 74, Zitieren: WebView der App mit „Zitieren“ als erstem Eintrag in der Auswahl-Leiste von Android (neben Kopieren, Alles auswählen).
 * Eingebunden ueber res/layout/capacitor_bridge_layout_main.xml. Geht dabei auf einem Geraet etwas schief, bleibt die gewohnte Leiste - und die
 * App zeigt ihren eigenen Knopf (mobile/src/components/ZitatKnopf.tsx).
 */
public class ForgeWebView extends CapacitorWebView {

    static final int ZITIEREN = 0x5A17;
    /** Leiste, die gerade offen ist. */
    private static volatile ActionMode offen = null;

    /** Der Eintrag hat jetzt (keinen) Sinn: offene Leiste neu aufbauen - ruft onPrepareActionMode. */
    static void neuAufbauen() {
        ActionMode m = offen;
        if (m == null) return;
        try {
            m.invalidate();
        } catch (RuntimeException e) {
            // Geraet mit eigener Leiste: der Eintrag bleibt, die App uebergeht das Antippen
        }
    }

    public ForgeWebView(Context context, AttributeSet attrs) {
        super(context, attrs);
    }

    @Override
    public ActionMode startActionMode(ActionMode.Callback callback) {
        return super.startActionMode(mitZitieren(callback));
    }

    @Override
    public ActionMode startActionMode(ActionMode.Callback callback, int type) {
        return super.startActionMode(mitZitieren(callback), type);
    }

    private ActionMode.Callback mitZitieren(ActionMode.Callback callback) {
        return callback == null || callback instanceof Leiste ? callback : new Leiste(callback);
    }

    /** Tastatur fuer das Eingabefeld, das die App gleich anwaehlt (ohne Tipp in die Seite oeffnet Android sie nicht von selbst). */
    private void tastatur() {
        postDelayed(() -> {
            try {
                InputMethodManager imm = (InputMethodManager) getContext().getSystemService(Context.INPUT_METHOD_SERVICE);
                if (imm != null) imm.showSoftInput(this, InputMethodManager.SHOW_IMPLICIT);
            } catch (RuntimeException e) {
                // dann oeffnet sie sich beim Antippen des Felds
            }
        }, 200);
    }

    /** Die Leiste des WebViews, ergaenzt um einen Eintrag; alles andere geht unveraendert weiter. */
    private final class Leiste extends ActionMode.Callback2 {

        private final ActionMode.Callback original;

        Leiste(ActionMode.Callback original) {
            this.original = original;
        }

        @Override
        public boolean onCreateActionMode(ActionMode mode, Menu menu) {
            boolean ok = original.onCreateActionMode(mode, menu);
            if (ok) {
                ergaenze(menu);
                offen = mode;
            }
            return ok;
        }

        @Override
        public boolean onPrepareActionMode(ActionMode mode, Menu menu) {
            boolean neu = original.onPrepareActionMode(mode, menu); // baut die Eintraege oft neu auf
            return ergaenze(menu) || neu;
        }

        @Override
        public boolean onActionItemClicked(ActionMode mode, MenuItem item) {
            if (item.getItemId() != ZITIEREN) return original.onActionItemClicked(mode, item);
            ForgeZitatPlugin.melde("zitieren"); // die App kennt die Markierung noch, auch wenn die Leiste sie gleich aufhebt
            tastatur();
            mode.finish();
            return true;
        }

        @Override
        public void onDestroyActionMode(ActionMode mode) {
            if (offen == mode) offen = null;
            original.onDestroyActionMode(mode);
        }

        @Override
        public void onGetContentRect(ActionMode mode, View view, Rect outRect) {
            if (original instanceof ActionMode.Callback2) ((ActionMode.Callback2) original).onGetContentRect(mode, view, outRect);
            else super.onGetContentRect(mode, view, outRect);
        }

        /** true = Eintrag dazu oder weg, Android zeichnet die Leiste neu. */
        private boolean ergaenze(Menu menu) {
            try {
                boolean da = menu.findItem(ZITIEREN) != null;
                if (!ForgeZitatPlugin.aktiv()) {
                    if (da) menu.removeItem(ZITIEREN);
                    return da;
                }
                if (da) return false;
                menu.add(Menu.NONE, ZITIEREN, 0, "Zitieren").setShowAsAction(MenuItem.SHOW_AS_ACTION_ALWAYS);
                ForgeZitatPlugin.melde("leiste");
                return true;
            } catch (RuntimeException e) {
                return false; // Geraet mit eigener Leiste: Knopf der App
            }
        }
    }
}
