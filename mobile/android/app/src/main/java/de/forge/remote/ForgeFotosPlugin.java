package de.forge.remote;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Size;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Fotos fuer das Fenster unter dem Eingabefeld: seitenweise Liste (neueste zuerst), kleine Vorschaubilder, Adresse des Originals.
 * Gelesen wird nur, wenn das Fenster offen ist; gefragt wird erst beim ersten Oeffnen. Nichts wird kopiert oder verschickt - das Bild geht
 * erst beim Senden ueber den gewohnten Weg zum eigenen PC (src/lib/image-upload.ts).
 */
@CapacitorPlugin(
    name = "ForgeFotos",
    permissions = {
        @Permission(alias = "fotos34", strings = { "android.permission.READ_MEDIA_IMAGES", "android.permission.READ_MEDIA_VISUAL_USER_SELECTED" }),
        @Permission(alias = "fotos33", strings = { "android.permission.READ_MEDIA_IMAGES" }),
        @Permission(alias = "fotosAlt", strings = { Manifest.permission.READ_EXTERNAL_STORAGE })
    }
)
public class ForgeFotosPlugin extends Plugin {
    private final ExecutorService arbeit = Executors.newFixedThreadPool(3);

    private boolean hat(String recht) {
        return ContextCompat.checkSelfPermission(getContext(), recht) == PackageManager.PERMISSION_GRANTED;
    }

    /** "alle", "einzelne" (Android 14: nur ausgewaehlte Fotos) oder "nein". */
    private String stand() {
        if (Build.VERSION.SDK_INT >= 33) {
            if (hat("android.permission.READ_MEDIA_IMAGES")) return "alle";
            if (Build.VERSION.SDK_INT >= 34 && hat("android.permission.READ_MEDIA_VISUAL_USER_SELECTED")) return "einzelne";
            return "nein";
        }
        return hat(Manifest.permission.READ_EXTERNAL_STORAGE) ? "alle" : "nein";
    }

    private void antworte(PluginCall call) {
        JSObject o = new JSObject();
        o.put("recht", stand());
        call.resolve(o);
    }

    @PluginMethod
    public void recht(PluginCall call) { antworte(call); }

    @PluginMethod
    public void fragen(PluginCall call) {
        if ("alle".equals(stand())) { antworte(call); return; }
        requestPermissionForAlias(Build.VERSION.SDK_INT >= 34 ? "fotos34" : Build.VERSION.SDK_INT == 33 ? "fotos33" : "fotosAlt", call, "nachFrage");
    }

    @PermissionCallback
    private void nachFrage(PluginCall call) { antworte(call); }

    @PluginMethod
    public void liste(PluginCall call) {
        final int ab = Math.max(0, call.getInt("ab", 0));
        final int anzahl = Math.max(1, Math.min(200, call.getInt("anzahl", 60)));
        arbeit.execute(() -> {
            try {
                ContentResolver cr = getContext().getContentResolver();
                String[] felder = { MediaStore.Images.Media._ID };
                String folge = MediaStore.Images.Media.DATE_ADDED + " DESC, " + MediaStore.Images.Media._ID + " DESC";
                JSArray fotos = new JSArray();
                int n = 0;
                Cursor c;
                if (Build.VERSION.SDK_INT >= 26) {
                    Bundle b = new Bundle();
                    b.putString(ContentResolver.QUERY_ARG_SQL_SORT_ORDER, folge);
                    b.putInt(ContentResolver.QUERY_ARG_LIMIT, anzahl + 1);
                    b.putInt(ContentResolver.QUERY_ARG_OFFSET, ab);
                    c = cr.query(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, felder, b, null);
                } else {
                    c = cr.query(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, felder, null, null, folge + " LIMIT " + (anzahl + 1) + " OFFSET " + ab);
                }
                if (c != null) {
                    try {
                        while (c.moveToNext()) {
                            if (++n > anzahl) break;
                            JSObject f = new JSObject();
                            f.put("id", String.valueOf(c.getLong(0)));
                            fotos.put(f);
                        }
                    } finally {
                        c.close();
                    }
                }
                JSObject o = new JSObject();
                o.put("fotos", fotos);
                o.put("mehr", n > anzahl);
                call.resolve(o);
            } catch (Exception e) {
                call.reject("Fotos lesen ging nicht: " + e.getMessage());
            }
        });
    }

    private static Uri adresse(PluginCall call) {
        return ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, Long.parseLong(call.getString("id", "0")));
    }

    @PluginMethod
    public void vorschau(PluginCall call) {
        final int px = Math.max(96, Math.min(720, call.getInt("px", 360)));
        arbeit.execute(() -> {
            try {
                Bitmap b = klein(getContext(), adresse(call), px);
                if (b == null) { call.reject("Dieses Foto gibt es nicht mehr."); return; }
                ByteArrayOutputStream aus = new ByteArrayOutputStream();
                b.compress(Bitmap.CompressFormat.JPEG, 80, aus);
                b.recycle();
                JSObject o = new JSObject();
                o.put("daten", Base64.encodeToString(aus.toByteArray(), Base64.NO_WRAP));
                call.resolve(o);
            } catch (Exception e) {
                call.reject("Vorschau ging nicht: " + e.getMessage());
            }
        });
    }

    private static Bitmap klein(Context ctx, Uri uri, int px) throws Exception {
        if (Build.VERSION.SDK_INT >= 29) return ctx.getContentResolver().loadThumbnail(uri, new Size(px, px), null);
        BitmapFactory.Options o = new BitmapFactory.Options();
        o.inJustDecodeBounds = true;
        try (InputStream in = ctx.getContentResolver().openInputStream(uri)) { BitmapFactory.decodeStream(in, null, o); }
        int s = 1;
        while (Math.min(o.outWidth, o.outHeight) / (s * 2) >= px) s *= 2;
        o = new BitmapFactory.Options();
        o.inSampleSize = s;
        try (InputStream in = ctx.getContentResolver().openInputStream(uri)) { return BitmapFactory.decodeStream(in, null, o); }
    }

    /** Adresse, Name und Art des Originals; gelesen wird es ueber die WebView (Capacitor.convertFileSrc). */
    @PluginMethod
    public void original(PluginCall call) {
        arbeit.execute(() -> {
            try {
                Uri uri = adresse(call);
                String name = "foto.jpg";
                try (Cursor c = getContext().getContentResolver().query(uri, new String[] { MediaStore.Images.Media.DISPLAY_NAME }, null, null, null)) {
                    if (c == null || !c.moveToFirst()) { call.reject("Dieses Foto gibt es nicht mehr."); return; }
                    if (c.getString(0) != null) name = c.getString(0);
                }
                String typ = getContext().getContentResolver().getType(uri);
                JSObject o = new JSObject();
                o.put("uri", uri.toString());
                o.put("name", name);
                o.put("typ", typ == null ? "image/jpeg" : typ);
                call.resolve(o);
            } catch (Exception e) {
                call.reject("Foto lesen ging nicht: " + e.getMessage());
            }
        });
    }

    @Override
    protected void handleOnDestroy() { arbeit.shutdownNow(); }
}
