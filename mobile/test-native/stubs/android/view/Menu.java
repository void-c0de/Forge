package android.view;
public interface Menu { int NONE = 0; MenuItem add(int g, int id, int order, CharSequence t); MenuItem findItem(int id); void removeItem(int id); }
