package android.view;
public abstract class ActionMode {
    public void invalidate() {}
  public abstract void finish();
  public interface Callback { boolean onCreateActionMode(ActionMode m, Menu x); boolean onPrepareActionMode(ActionMode m, Menu x); boolean onActionItemClicked(ActionMode m, MenuItem i); void onDestroyActionMode(ActionMode m); }
  public static abstract class Callback2 implements Callback { public void onGetContentRect(ActionMode m, View v, android.graphics.Rect r){ r.links = -1; } }
}
