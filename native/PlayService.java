package com.cyphonic.app;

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
import android.util.Log;

/**
 * Keeps CyPhonic alive while a station is playing, so the music carries on with the screen off or another app open.
 * It shows the usual "now playing" notification; tapping it opens the app. It plays nothing itself: the page does.
 */
public class PlayService extends Service {

    private static final String TAG = "CyPhonic";
    private static final String CHANNEL = "cyphonic_playing";
    private static final int NOTE_ID = 7;
    private PowerManager.WakeLock wake;

    static void update(Context c, boolean on, String title, String artist) {
        try {
            Intent i = new Intent(c, PlayService.class);
            if (!on) {
                c.stopService(i);
                return;
            }
            i.putExtra("title", title == null ? "" : title);
            i.putExtra("artist", artist == null ? "" : artist);
            if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i);
            else c.startService(i);
        } catch (Throwable t) {
            // Android refuses to start it from the background: the music then simply follows Android's own rules
            Log.w(TAG, "play service not started: " + t);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String title = intent == null ? "" : intent.getStringExtra("title");
        String artist = intent == null ? "" : intent.getStringExtra("artist");
        try {
            Notification n = build(title, artist);
            if (Build.VERSION.SDK_INT >= 29) startForeground(NOTE_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            else startForeground(NOTE_ID, n);
        } catch (Throwable t) {
            Log.w(TAG, "could not go to the foreground: " + t);
            stopSelf();
            return START_NOT_STICKY;
        }
        try {
            if (wake == null) {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "cyphonic:playing");
                wake.setReferenceCounted(false);
            }
            // renewed with every song; lets go by itself if the page ever stops reporting
            wake.acquire(20 * 60 * 1000L);
        } catch (Throwable t) {
            Log.w(TAG, "no wake lock: " + t);
        }
        return START_NOT_STICKY;
    }

    private Notification build(String title, String artist) {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26 && nm != null && nm.getNotificationChannel(CHANNEL) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Now playing", NotificationManager.IMPORTANCE_LOW);
            ch.setShowBadge(false);
            nm.createNotificationChannel(ch);
        }
        Intent open = new Intent(this, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this);
        b.setSmallIcon(R.drawable.ic_stat_cyphonic)
            .setContentTitle(title == null || title.isEmpty() ? "CyPhonic" : title)
            .setContentText(artist == null || artist.isEmpty() ? "Playing" : artist)
            .setContentIntent(pi)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setColor(0xFF00B86B);
        return b.build();
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // swiped away from the recent apps list: stop with the app
        stopSelf();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        try {
            if (wake != null && wake.isHeld()) wake.release();
        } catch (Throwable t) {
            // ignore
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
