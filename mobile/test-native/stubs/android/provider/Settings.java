package android.provider;
public class Settings { public static final String ACTION_SECURITY_SETTINGS="s"; public static final String ACTION_MANAGE_UNKNOWN_APP_SOURCES="m";
 public static class SettingNotFoundException extends Exception {}
 public static class Secure { public static final String INSTALL_NON_MARKET_APPS="i"; public static int getInt(android.content.ContentResolver r, String k) throws SettingNotFoundException { return 1; } } }
