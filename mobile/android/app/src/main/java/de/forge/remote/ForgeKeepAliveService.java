package de.forge.remote;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import androidx.core.app.NotificationCompat;

/**
 * Welle 65: Schlanker Foreground-Service (dataSync), der NUR waehrend aktiver Auftraege laeuft.
 * Haelt die WebSocket-Verbindung zum PC im Hintergrund wach, damit Push-Benachrichtigungen
 * (Fragen, Freigaben, Antworten, Fertig) auch bei gesperrtem Bildschirm sofort ankommen.
 */
public class ForgeKeepAliveService extends Service {
    public static final String CHANNEL_ID = "forge_keepalive";
    public static final int NOTIF_ID = 4201;
    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_BODY = "body";

    private PowerManager.WakeLock wakeLock;

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String title = intent != null && intent.hasExtra(EXTRA_TITLE)
                ? intent.getStringExtra(EXTRA_TITLE)
                : "Forge arbeitet …";
        String body = intent != null && intent.hasExtra(EXTRA_BODY)
                ? intent.getStringExtra(EXTRA_BODY)
                : "Verbindung zum PC aktiv für Benachrichtigungen";

        ensureChannel();
        Notification notif = buildNotification(title, body);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            } else {
                startForeground(NOTIF_ID, notif);
            }
        } catch (Throwable ignored) {
            stopSelf();
            return START_NOT_STICKY;
        }
        acquireWakeLock();
        return START_NOT_STICKY;
    }

    /**
     * Android 15 erlaubt diese Art Dienst im Hintergrund nur 6 Stunden am Tag. Danach bleiben wenige Sekunden zum Aufhoeren -
     * sonst beendet Android die ganze App mit einem Fehler. Der Auftrag am PC laeuft weiter.
     */
    @Override
    public void onTimeout(int startId, int fgsType) {
        releaseWakeLock();
        meldeWeiter();
        stopSelf();
    }

    private void meldeWeiter() {
        try {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            nm.notify(NOTIF_ID + 1, bauen("Forge arbeitet weiter", "Zum Nachsehen antippen. Meldungen kommen erst wieder, wenn die App offen ist.")
                    .setOngoing(false)
                    .setAutoCancel(true)
                    .build());
        } catch (Throwable ignored) {
            // nur ein Hinweis
        }
    }

    @Override
    public void onDestroy() {
        releaseWakeLock();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void ensureChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null || nm.getNotificationChannel(CHANNEL_ID) != null) return;
        NotificationChannel ch = new NotificationChannel(
                CHANNEL_ID,
                "Forge Hintergrund-Verbindung",
                NotificationManager.IMPORTANCE_LOW
        );
        ch.setDescription("Leise Statuszeile, solange ein Forge-Auftrag läuft (hält Push-Benachrichtigungen wach).");
        ch.setSound(null, null);
        ch.enableVibration(false);
        ch.setShowBadge(false);
        nm.createNotificationChannel(ch);
    }

    private Notification buildNotification(String title, String body) {
        return bauen(title, body).build();
    }

    private NotificationCompat.Builder bauen(String title, String body) {
        Intent open = new Intent(this, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int piFlags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                ? PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
                : PendingIntent.FLAG_UPDATE_CURRENT;
        PendingIntent pi = PendingIntent.getActivity(this, 0, open, piFlags);

        int icon = getResources().getIdentifier("ic_stat_forge", "drawable", getPackageName());
        if (icon == 0) icon = getApplicationInfo().icon;

        return new NotificationCompat.Builder(this, CHANNEL_ID)
                .setContentTitle(title)
                .setContentText(body)
                .setSmallIcon(icon)
                .setColor(0xFF7C9CF5)
                .setOngoing(true)
                .setSilent(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setContentIntent(pi);
    }

    private void acquireWakeLock() {
        try {
            if (wakeLock == null) {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ForgeRemote::KeepAlive");
                    wakeLock.setReferenceCounted(false);
                }
            }
            // Sicherheits-Timeout 2 Stunden, damit der Akku nie versehentlich leergesaugt wird
            if (wakeLock != null && !wakeLock.isHeld()) {
                wakeLock.acquire(2L * 60L * 60L * 1000L);
            }
        } catch (Throwable ignored) {
            // WakeLock ist optional
        }
    }

    private void releaseWakeLock() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        } catch (Throwable ignored) {
            // egal
        }
    }
}
