package android.content;
import java.io.File;
public class Context {
  public static File cache;
  public File getCacheDir(){ return cache; }
  public android.content.pm.PackageManager getPackageManager(){ return new android.content.pm.PackageManager(); }
  public ContentResolver getContentResolver(){ return new ContentResolver(); }
  public String getPackageName(){ return "de.forge.remote"; }
  public static final String INPUT_METHOD_SERVICE = "input_method";
  public Object getSystemService(String n){ return new android.view.inputmethod.InputMethodManager(); }
}
