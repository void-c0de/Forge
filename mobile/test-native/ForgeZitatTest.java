package de.forge.remote;

import android.graphics.Rect;
import android.view.ActionMode;
import android.view.Menu;
import android.view.MenuItem;
import android.view.View;
import android.view.inputmethod.InputMethodManager;
import com.getcapacitor.PluginCall;
import java.util.ArrayList;
import java.util.List;

/** Welle 74: Auswahl-Leiste von Android mit „Zitieren“ (JVM, Attrappen). */
public class ForgeZitatTest {

    static final class Eintrag implements MenuItem {
        final int id, order;
        final String text;
        Eintrag(int id, int order, String text) { this.id = id; this.order = order; this.text = text; }
        public int getItemId() { return id; }
        public void setShowAsAction(int a) {}
    }

    /** Sortiert wie Android nach der Reihenfolge. */
    static class Liste implements Menu {
        final List<Eintrag> l = new ArrayList<>();
        public MenuItem add(int g, int id, int order, CharSequence t) {
            Eintrag e = new Eintrag(id, order, t.toString());
            int i = 0;
            while (i < l.size() && l.get(i).order <= order) i++;
            l.add(i, e);
            return e;
        }
        public MenuItem findItem(int id) { for (Eintrag e : l) if (e.id == id) return e; return null; }
        public void removeItem(int id) { l.removeIf(e -> e.id == id); }
        String text() { StringBuilder s = new StringBuilder(); for (Eintrag e : l) s.append(e.text).append('|'); return s.toString(); }
    }

    static final class Modus extends ActionMode { int zu, neu; Runnable beiNeu; public void finish() { zu++; } public void invalidate() { neu++; if (beiNeu != null) beiNeu.run(); } }

    /** Leiste des WebViews: baut die Eintraege bei jedem Vorbereiten neu auf. */
    static final class Original extends ActionMode.Callback2 {
        int geklickt, weg;
        public boolean onCreateActionMode(ActionMode m, Menu x) { x.add(0, 1, 1, "Kopieren"); x.add(0, 2, 2, "Alles auswählen"); return true; }
        public boolean onPrepareActionMode(ActionMode m, Menu x) { ((Liste) x).l.clear(); return onCreateActionMode(m, x); }
        public boolean onActionItemClicked(ActionMode m, MenuItem i) { geklickt = i.getItemId(); return true; }
        public void onDestroyActionMode(ActionMode m) { weg++; }
        public void onGetContentRect(ActionMode m, View v, Rect r) { r.links = 42; }
    }

    static void pruefe(boolean ok, String was) {
        if (!ok) { System.out.println("FEHLER: " + was); System.exit(1); }
    }
    static void setze(ForgeZitatPlugin p, boolean an) { PluginCall c = new PluginCall(); c.data.m.put("an", an); p.setze(c); }

    public static void main(String[] a) {
        ForgeWebView w = new ForgeWebView(null, null);
        ForgeZitatPlugin p = new ForgeZitatPlugin();
        p.load();
        Original o = new Original();
        w.startActionMode(o, 1);
        Modus m = new Modus();
        Liste x = new Liste();

        w.leiste.onCreateActionMode(m, x);
        pruefe(x.text().equals("Kopieren|Alles auswählen|"), "ohne Chat kein Eintrag: " + x.text());
        setze(p, true);
        w.leiste.onPrepareActionMode(m, x);
        pruefe(x.text().equals("Zitieren|Kopieren|Alles auswählen|"), "steht vorn: " + x.text());
        w.leiste.onPrepareActionMode(m, x);
        pruefe(x.text().equals("Zitieren|Kopieren|Alles auswählen|"), "bleibt nach dem Neuaufbau, nur einmal: " + x.text());
        pruefe(p.namen.contains("leiste"), "die App weiss, dass der Eintrag da ist");

        // Die Markierung liegt jetzt ausserhalb des Verlaufs: die offene Leiste verliert den Eintrag, und bekommt ihn danach wieder
        m.neu = 0;
        m.beiNeu = () -> w.leiste.onPrepareActionMode(m, x);
        setze(p, false);
        pruefe(m.neu == 1 && x.text().equals("Kopieren|Alles auswählen|"), "ausserhalb kein Eintrag: " + x.text());
        setze(p, false);
        pruefe(m.neu == 1, "gleicher Stand baut nichts neu auf");
        setze(p, true);
        pruefe(m.neu == 2 && x.text().equals("Zitieren|Kopieren|Alles auswählen|"), "im Verlauf wieder da: " + x.text());

        w.leiste.onActionItemClicked(m, x.findItem(1));
        pruefe(o.geklickt == 1 && m.zu == 0, "Kopieren geht wie bisher");
        w.leiste.onActionItemClicked(m, x.findItem(ForgeWebView.ZITIEREN));
        pruefe(o.geklickt == 1 && m.zu == 1 && p.namen.get(p.namen.size() - 1).equals("zitieren"), "Zitieren meldet sich und schließt die Leiste");
        pruefe(InputMethodManager.gezeigt == 1, "Tastatur geht auf");
        w.leiste.onDestroyActionMode(m);
        pruefe(o.weg == 1, "Aufraeumen kommt an");
        setze(p, false);
        setze(p, true);
        pruefe(m.neu == 2, "eine geschlossene Leiste wird nicht angefasst");
        Rect r = new Rect();
        ((ActionMode.Callback2) w.leiste).onGetContentRect(m, w, r);
        pruefe(r.links == 42, "Lage der Leiste bleibt die des WebViews");

        // Im Eingabefeld: Eintrag weg
        setze(p, false);
        w.leiste.onPrepareActionMode(m, x);
        pruefe(x.text().equals("Kopieren|Alles auswählen|"), "im Eingabefeld kein Eintrag");
        // Geraet, dessen Menue nicht mitspielt: gewohnte Leiste, kein Absturz
        setze(p, true);
        Liste stur = new Liste() { public MenuItem findItem(int id) { throw new IllegalStateException("stur"); } };
        pruefe(w.leiste.onCreateActionMode(m, stur), "Leiste kommt trotzdem");
        w.startActionMode(null, 1);
        pruefe(w.leiste == null, "ohne Callback nichts tun");
        System.out.println("ZITAT OK");
    }
}
