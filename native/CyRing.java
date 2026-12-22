package com.cyphonic.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.drawable.Icon;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioTrack;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;

/**
 * The wake-up alarm while it is going off. It asks the page for the station (or opens Cyren, where Android allows that),
 * and listens for the page to say the music can really be heard. When it cannot be heard after 20 seconds - no internet,
 * Cyren closed, the media volume at zero - a soft chime made right here plays at the phone's alarm volume instead,
 * until the music starts, you press Stop or pause, or half an hour has passed.
 */
public class CyRing extends Service {

    private static final String TAG = "CyPhonic";
    private static final String CHANNEL = "cyphonic_wake";
    private static final String STOP = "com.cyphonic.app.ring.stop";
    private static final int NOTE_ID = 9;
    private static final long WAIT = 20 * 1000L, LONGEST = 30 * 60 * 1000L;

    /** True from the alarm until it is stopped or the station has taken over. */
    static volatile boolean ringing = false;

    private final Handler main = new Handler(Looper.getMainLooper());
    private PowerManager.WakeLock wake;
    private AudioTrack chime;
    private long began = 0, heard = 0, chimeAt = 0;

    static void start(Context c) {
        Intent i = new Intent(c, CyRing.class);
        if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i);
        else c.startService(i);
    }

    static void stop(Context c) {
        ringing = false;
        c.stopService(new Intent(c, CyRing.class));
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && STOP.equals(intent.getAction())) {
            // Stop on the notification: the chime and the station both
            CyPhonicPlugin.media("pause");
            stopSelf();
            return START_NOT_STICKY;
        }
        ringing = true;
        began = SystemClock.elapsedRealtime();
        heard = 0;
        try {
            Notification n = build();
            if (Build.VERSION.SDK_INT >= 29) startForeground(NOTE_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            else startForeground(NOTE_ID, n);
        } catch (Throwable t) {
            Log.w(TAG, "alarm not in the foreground: " + t);
        }
        try {
            if (wake == null) {
                wake = ((PowerManager) getSystemService(Context.POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "cyphonic:wake");
                wake.setReferenceCounted(false);
            }
            wake.acquire(LONGEST + 60 * 1000L);
        } catch (Throwable t) {
            Log.w(TAG, "no wake lock: " + t);
        }
        if (!CyPhonicPlugin.launch("wake")) {
            // Cyren is not running. Android 10 and later may refuse this; the notification and the chime are for that case
            try {
                startActivity(CyAlarm.screen(this, "wake"));
            } catch (Throwable t) {
                Log.w(TAG, "could not open Cyren: " + t);
            }
        }
        main.removeCallbacks(tick);
        main.postDelayed(tick, 1000);
        return START_NOT_STICKY;
    }

    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            long now = SystemClock.elapsedRealtime();
            boolean music = PlayService.sounding && volume() > 0;
            if (music) {
                quiet();
                if (heard == 0) heard = now;
                // the station has been playing for a minute, and its own service keeps it going: the alarm is done
                if (now - heard > 60 * 1000L && PlayService.front) {
                    stopSelf();
                    return;
                }
            } else {
                heard = 0;
                if (now - began > LONGEST) {
                    stopSelf();
                    return;
                }
                if (now - began > WAIT) ring(now);
            }
            main.postDelayed(this, 1000);
        }
    };

    private int volume() {
        try {
            return ((AudioManager) getSystemService(Context.AUDIO_SERVICE)).getStreamVolume(AudioManager.STREAM_MUSIC);
        } catch (Throwable t) {
            return 1;
        }
    }

    /** The chime: soft at first, at its full level after 40 seconds. */
    private void ring(long now) {
        try {
            if (chime == null) {
                chime = make();
                chimeAt = now;
                chime.setVolume(.08f);
                chime.play();
            }
            chime.setVolume(Math.min(1f, .08f + .92f * (now - chimeAt) / 40000f));
        } catch (Throwable t) {
            Log.w(TAG, "no chime: " + t);
        }
    }

    private void quiet() {
        try {
            if (chime != null) {
                chime.stop();
                chime.release();
            }
        } catch (Throwable t) {
            // already stopped
        }
        chime = null;
    }

    /** Four bell-like notes going up and a rest, five seconds, over and over. Worked out here, so it needs no internet and no sound file. */
    private static AudioTrack make() {
        int rate = 22050, len = rate * 5;
        double[] mix = new double[len];
        double[] notes = {523.25, 659.25, 783.99, 1046.5};
        for (int k = 0; k < notes.length; k++) {
            int from = (int) (k * .45 * rate);
            for (int i = from; i < len; i++) {
                double t = (i - from) / (double) rate, w = 2 * Math.PI * notes[k] * t;
                // a short rise and a long fall, so no note clicks; the last half second fades to nothing for a clean repeat
                double env = Math.min(1, t / .012) * Math.exp(-2.1 * t) * Math.min(1, (len - i) / (rate * .5));
                mix[i] += env * (Math.sin(w) + .35 * Math.sin(2 * w) + .12 * Math.sin(3 * w));
            }
        }
        short[] pcm = new short[len];
        for (int i = 0; i < len; i++) pcm[i] = (short) (Math.max(-1, Math.min(1, mix[i] * .42)) * 32000);
        AudioTrack t = new AudioTrack(
            new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build(),
            new AudioFormat.Builder().setSampleRate(rate).setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build(),
            len * 2, AudioTrack.MODE_STATIC, AudioManager.AUDIO_SESSION_ID_GENERATE);
        t.write(pcm, 0, len);
        t.setLoopPoints(0, len, -1);
        return t;
    }

    private Notification build() {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26 && nm != null && nm.getNotificationChannel(CHANNEL) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Wake up to a station", NotificationManager.IMPORTANCE_HIGH);
            // the station or the chime is the sound
            ch.setSound(null, null);
            ch.setShowBadge(false);
            nm.createNotificationChannel(ch);
        }
        Intent s = new Intent(this, CyRing.class).setAction(STOP);
        PendingIntent stop = PendingIntent.getService(this, 43, s, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        PendingIntent open = CyAlarm.open(this, "wake");
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this).setPriority(Notification.PRIORITY_MAX);
        b.setSmallIcon(R.drawable.ic_stat_cyphonic)
            .setContentTitle("Good morning")
            .setContentText("Tap to open Cyren and play your station.")
            .setCategory(Notification.CATEGORY_ALARM)
            .setContentIntent(open)
            .setFullScreenIntent(open, true)
            .setDeleteIntent(stop)
            .setOngoing(true)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setColor(0xFF00B86B)
            .addAction(new Notification.Action.Builder(Icon.createWithResource(this, android.R.drawable.ic_media_pause), "Stop", stop).build());
        if (Build.VERSION.SDK_INT >= 31) b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        return b.build();
    }

    @Override
    public void onDestroy() {
        ringing = false;
        main.removeCallbacks(tick);
        quiet();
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
