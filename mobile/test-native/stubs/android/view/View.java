package android.view;
public class View {
  public ActionMode.Callback leiste; private final android.content.Context c = new android.content.Context();
  public android.content.Context getContext(){ return c; }
  public boolean postDelayed(Runnable r, long ms){ r.run(); return true; }
  public ActionMode startActionMode(ActionMode.Callback cb){ leiste = cb; return null; }
  public ActionMode startActionMode(ActionMode.Callback cb, int type){ leiste = cb; return null; }
}
