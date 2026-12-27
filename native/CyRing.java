package com.cyphonic.app;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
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
 * raises the phone's music volume to the wake-up volume over a minute, and listens for the page to say the music can really be
 * heard. When it cannot be heard for 20 seconds - no internet, Cyren closed, the volume held low - a soft chime made right here
 * plays at the phone's alarm volume instead, until the music starts, you press Stop or pause, or half an hour has passed. The
 * chime also joins music that nobody has answered for three minutes: it may be playing in earbuds or in another room.
 * After a restart, before the first unlock, Cyren cannot open: then the chime rings by itself.
 */
public class CyRing extends Service {

    private static final String TAG = "CyPhonic";
    private static final String CHANNEL = "cyphonic_wake";
    private static final String STOP = "com.cyphonic.app.ring.stop", SNOOZE = "com.cyphonic.app.ring.snooze";
    private static final int NOTE_ID = 9;
    private static final long WAIT = 20 * 1000L, LONGEST = 30 * 60 * 1000L, WATCH = 10 * 60 * 1000L, NOBODY = 3 * 60 * 1000L, RISE = 60 * 1000L, HOUR = 60 * 60 * 1000L;
    /** Music counts as heard from this part of the phone's own volume. */
    private static final float HEARD = .25f;

    /** True from the alarm until it is stopped or the station has taken over. */
    static volatile boolean ringing = false;
    /** The phone's volume is on its way up, so the page only needs a short, gentle start of its own. */
    static volatile boolean rising = false;
    /** Somebody is up: the phone was unlocked, or a volume key or any Cyren button was pressed. */
    static volatile boolean touched = false;
    /** When the page took this alarm's "wake" (0: not yet). One alarm starts the music once. */
    static volatile long told = 0;

    private final Handler main = new Handler(Looper.getMainLooper());
    private PowerManager.WakeLock wake;
    private AudioTrack chime;
    private long began = 0, lost = 0, chimeAt = 0;
    private boolean asleep = false;
    private float chimeTop = 1f;
    private int volFrom = 0, volTo = 0, volNow = 0;
    /** Somebody has set the volume by hand since the alarm began: it is loud enough for them, whatever it is. */
    private boolean chosen = false;
    private String kind = CyAlarm.REAL, said = "";
    private BroadcastReceiver unlocked;

    static void start(Context c, String kind) {
        Intent i = new Intent(c, CyRing.class).putExtra("kind", kind);
        if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i);
        else c.startService(i);
    }

    static void stop(Context c) {
        ringing = false;
        MainActivity.drop("wake");
        volumeBack(c);
        c.stopService(new Intent(c, CyRing.class));
    }

    static void touch() {
        touched = true;
    }

    // ---------------------------------------------------------------- the phone's music volume

    /** What the volume was is saved, so it comes back even when Android closes Cyren in between. */
    private static AudioManager audio(Context c) {
        return (AudioManager) c.getSystemService(Context.AUDIO_SERVICE);
    }

    private static int music(Context c) {
        try {
            return audio(c).getStreamVolume(AudioManager.STREAM_MUSIC);
        } catch (Throwable t) {
            return 0;
        }
    }

    /** Puts the volume back, unless somebody has changed it since: then their choice stays. */
    static void volumeBack(Context c) {
        rising = false;
        SharedPreferences sp = CyAlarm.prefs(c);
        int was = sp.getInt("volWas", -1), set = sp.getInt("volSet", -1);
        if (was < 0) return;
        sp.edit().remove("volWas").remove("volSet").commit();
        try {
            ((AlarmManager) c.getSystemService(Context.ALARM_SERVICE)).cancel(backLater(c));
            if (music(c) == set) audio(c).setStreamVolume(AudioManager.STREAM_MUSIC, was, 0);
        } catch (Throwable t) {
            Log.w(TAG, "volume not put back: " + t);
        }
    }

    /** Cyren has just started, and no alarm is going off: a volume left up by an alarm that Android cut short goes back. */
    static void volumeCheck(Context c) {
        if (!ringing) volumeBack(c);
    }

    private static PendingIntent backLater(Context c) {
        return PendingIntent.getBroadcast(c, 57, new Intent(c, CyReceiver.class).setAction(CyReceiver.VOLUME), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** Up to the wake-up volume over a minute, never down. */
    private void volumeStart(int part) {
        int now = music(this), top;
        rising = false;
        volNow = now;
        try {
            top = audio(this).getStreamMaxVolume(AudioManager.STREAM_MUSIC);
        } catch (Throwable t) {
            return;
        }
        volFrom = now;
        volTo = Math.round(top * Math.max(10, Math.min(100, part)) / 100f);
        if (volTo <= now) return;
        SharedPreferences sp = CyAlarm.prefs(this);
        // a snooze or a trial right after an alarm: the volume from before the first one is the one to go back to
        int was = sp.getInt("volWas", -1);
        sp.edit().putInt("volWas", was >= 0 && now == sp.getInt("volSet", -1) ? was : now).putInt("volSet", now).commit();
        rising = true;
        try {
            ((AlarmManager) getSystemService(Context.ALARM_SERVICE)).setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, System.currentTimeMillis() + HOUR, backLater(this));
        } catch (Throwable t) {
            Log.w(TAG, "volume goes back at the next start instead: " + t);
        }
    }

    /** One look a second: a volume somebody chose wins and stays; otherwise the next step up. */
    private void volumeStep(long now) {
        SharedPreferences sp = CyAlarm.prefs(this);
        int is = music(this);
        if (is != volNow) {
            volNow = is;
            chosen = touched = true;
            rising = false;
            sp.edit().remove("volWas").remove("volSet").commit();
            return;
        }
        if (!rising) return;
        int want = Math.min(volTo, volFrom + Math.round((volTo - volFrom) * (now - began) / (float) RISE));
        if (want > is) {
            try {
                audio(this).setStreamVolume(AudioManager.STREAM_MUSIC, want, 0);
            } catch (Throwable t) {
                Log.w(TAG, "volume not raised: " + t);
                rising = false;
            }
            volNow = music(this);
            sp.edit().putInt("volSet", volNow).commit();
        }
        if (now - began > RISE) rising = false;
    }

    // ---------------------------------------------------------------- ringing

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && STOP.equals(intent.getAction())) {
            // Stop on the notification: the chime and the station both, also one that is still loading
            ringing = false;
            MainActivity.drop("wake");
            CyPhonicPlugin.media("pause");
            volumeBack(this);
            stopSelf();
            return START_NOT_STICKY;
        }
        if (intent != null && SNOOZE.equals(intent.getAction())) {
            CyAlarm.snooze(this);
            ringing = false;
            MainActivity.drop("wake");
            CyPhonicPlugin.media("pause");
            volumeBack(this);
            stopSelf();
            return START_NOT_STICKY;
        }
        // two alarms at the same minute ring once
        boolean again = ringing && began > 0;
        if (!again) {
            String k = intent == null ? null : intent.getStringExtra("kind");
            kind = k == null ? CyAlarm.REAL : k;
            ringing = true;
            told = 0;
            touched = chosen = false;
            began = lost = SystemClock.elapsedRealtime();
            asleep = CyAlarm.locked(this);
            SharedPreferences sp = CyAlarm.prefs(this);
            if (CyAlarm.TRY.equals(kind)) sp.edit().putString("ringName", sp.getString("tryName", "")).putInt("ringVol", sp.getInt("tryVol", 60)).commit();
            else if (!CyAlarm.SNOOZE.equals(kind)) sp.edit().putString("ringName", sp.getString("name", "")).putInt("ringVol", sp.getInt("vol", 60)).commit();
        }
        try {
            Notification n = build(false);
            if (Build.VERSION.SDK_INT >= 29) startForeground(NOTE_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            else startForeground(NOTE_ID, n);
        } catch (Throwable t) {
            Log.w(TAG, "alarm not in the foreground: " + t);
        }
        if (again) return START_NOT_STICKY;
        try {
            if (wake == null) {
                wake = ((PowerManager) getSystemService(Context.POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "cyphonic:wake");
                wake.setReferenceCounted(false);
            }
            wake.acquire(LONGEST + 60 * 1000L);
        } catch (Throwable t) {
            Log.w(TAG, "no wake lock: " + t);
        }
        if (!asleep) volumeStart(CyAlarm.prefs(this).getInt("ringVol", 60));
        listen();
        if (!asleep) openPage();
        main.removeCallbacks(tick);
        main.postDelayed(tick, 1000);
        return START_NOT_STICKY;
    }

    private void openPage() {
        if (CyPhonicPlugin.launch("wake")) return;
        // Cyren is not running. Android 10 and later may refuse this; the notification and the chime are for that case
        try {
            startActivity(CyAlarm.screen(this, "wake"));
        } catch (Throwable t) {
            Log.w(TAG, "could not open Cyren: " + t);
        }
    }

    /** Unlocking the phone says somebody is up. The first unlock after a restart also lets Cyren open. */
    private void listen() {
        if (unlocked != null) return;
        unlocked = new BroadcastReceiver() {
            @Override
            public void onReceive(Context c, Intent i) {
                touched = true;
                if (!asleep || CyAlarm.locked(c)) return;
                asleep = false;
                began = lost = SystemClock.elapsedRealtime();
                volumeStart(CyAlarm.prefs(c).getInt("ringVol", 60));
                openPage();
            }
        };
        IntentFilter f = new IntentFilter(Intent.ACTION_USER_PRESENT);
        f.addAction(Intent.ACTION_USER_UNLOCKED);
        try {
            androidx.core.content.ContextCompat.registerReceiver(this, unlocked, f, androidx.core.content.ContextCompat.RECEIVER_NOT_EXPORTED);
        } catch (Throwable t) {
            Log.w(TAG, "unlocking is not heard: " + t);
            unlocked = null;
        }
    }

    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            long now = SystemClock.elapsedRealtime();
            if (now - began > LONGEST) {
                stopSelf();
                return;
            }
            if (!asleep) volumeStep(now);
            boolean plays = PlayService.sounding, music = plays && loud();
            // the volume is still on its way up, or a phone call has the speaker: neither is a silent alarm
            if (music || (plays && rising) || calling()) lost = now;
            boolean missing = asleep || now - lost > WAIT;
            // it plays, but nobody has answered: the chime joins in, softly
            boolean nobody = music && !touched && now - began > NOBODY;
            if (missing || nobody) ring(now, missing ? 1f : .4f);
            else quiet();
            note(chime != null && missing);
            // the station has been watched for ten minutes, somebody is up, and its own service keeps it going: the alarm is done
            if (music && !nobody && now - began > WATCH && PlayService.front) {
                stopSelf();
                return;
            }
            main.postDelayed(this, 1000);
        }
    };

    private boolean loud() {
        try {
            return chosen || music(CyRing.this) >= HEARD * audio(CyRing.this).getStreamMaxVolume(AudioManager.STREAM_MUSIC);
        } catch (Throwable t) {
            return true;
        }
    }

    private boolean calling() {
        try {
            return audio(this).getMode() != AudioManager.MODE_NORMAL;
        } catch (Throwable t) {
            return false;
        }
    }

    /** The chime: soft at first, at its highest level (top, 0 to 1) after 40 seconds. */
    private void ring(long now, float top) {
        try {
            chimeTop = top;
            if (chime == null) {
                chime = make();
                chimeAt = now;
                chime.setVolume(.08f);
                chime.play();
            }
            chime.setVolume(Math.min(chimeTop, .08f + .92f * (now - chimeAt) / 40000f));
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

    /** The notification says what is happening: waking you with the station, or how to get it when only the chime plays. */
    private void note(boolean chimes) {
        String t = words(chimes);
        if (t.equals(said)) return;
        try {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.notify(NOTE_ID, build(chimes));
        } catch (Throwable x) {
            Log.w(TAG, "note not changed: " + x);
        }
    }

    private String words(boolean chimes) {
        String name = CyAlarm.prefs(this).getString("ringName", "");
        if (name.isEmpty()) name = "your station";
        return asleep ? "Unlock to hear " + name + "." : chimes ? "Tap to play " + name + "." : "Waking you with " + name;
    }

    private Notification build(boolean chimes) {
        said = words(chimes);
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
        PendingIntent nap = PendingIntent.getService(this, 46, new Intent(this, CyRing.class).setAction(SNOOZE), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this).setPriority(Notification.PRIORITY_MAX);
        b.setSmallIcon(R.drawable.ic_stat_cyphonic)
            .setContentTitle("Good morning")
            .setContentText(said)
            .setOnlyAlertOnce(true)
            .setCategory(Notification.CATEGORY_ALARM)
            .setContentIntent(open)
            .setDeleteIntent(stop)
            .setOngoing(true)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setColor(0xFF00B86B);
        // before the first unlock there is no screen of Cyren's to show
        if (!asleep) b.setFullScreenIntent(open, true);
        if (CyAlarm.snoozesLeft(this) > 0) b.addAction(new Notification.Action.Builder(Icon.createWithResource(this, R.mipmap.ic_launcher), "Snooze 10 min", nap).build());
        b.addAction(new Notification.Action.Builder(Icon.createWithResource(this, android.R.drawable.ic_media_pause), "Stop", stop).build());
        if (Build.VERSION.SDK_INT >= 31) b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        return b.build();
    }

    @Override
    public void onDestroy() {
        ringing = false;
        rising = false;
        main.removeCallbacks(tick);
        quiet();
        try {
            if (unlocked != null) unregisterReceiver(unlocked);
        } catch (Throwable t) {
            // ignore
        }
        unlocked = null;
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
