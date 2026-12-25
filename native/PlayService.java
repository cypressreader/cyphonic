package com.cyphonic.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.drawable.Icon;
import android.media.AudioManager;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;

/**
 * Keeps CyPhonic alive while a station is playing, so the music carries on with the screen off or another app open,
 * and puts the song on the lock screen and in the notification with Previous, Play/Pause, Next and Thumbs up.
 * Headphone and car buttons arrive here too. It plays nothing itself: every button is passed to the page, which does the work.
 */
public class PlayService extends Service {

    private static final String TAG = "CyPhonic";
    private static final String CHANNEL = "cyphonic_playing";
    private static final int NOTE_ID = 7;
    private static final String ACT = "com.cyphonic.app.media.";
    private static final String LIKE = "com.cyphonic.app.media.like";
    private static final String DOWN = "com.cyphonic.app.media.down";

    private PowerManager.WakeLock wake;
    private MediaSession session;
    private String title = "", artist = "", album = "", artUrl = "", tile = "", station = "", why = "";
    private boolean playing = false, liked = false;
    /* the page says whether the music can really be heard; when it can not, the bar stands still and, two seconds later, the artist's line says why */
    private boolean heard = false, whyOn = false, whySoon = false;
    /* where the song is: the position (ms) when the page last said, the clock then, and the song's length (ms, 0 unknown) */
    private long posMs = 0, posAt = 0, durMs = 0;
    private Bitmap art;
    /* title, artist and album of the song that waits for its cover, and whether one waits */
    private String[] next;
    private boolean waits = false;
    private final Handler main = new Handler(Looper.getMainLooper());
    /* headphones pulled out or a Bluetooth speaker gone: the music pauses, so it never carries on out of the phone's own speaker */
    private boolean unplugOn = false;
    private final BroadcastReceiver unplug = new BroadcastReceiver() {
        @Override
        public void onReceive(Context c, Intent i) {
            // always passed on: this service can think it is paused between two songs, while the next one is about to sound
            if (!AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(i.getAction())) return;
            CyPhonicPlugin.unplugged();
        }
    };
    /** True while the service runs, so the Home Screen widget knows its buttons can reach the music. */
    static volatile boolean alive = false;
    /** True while Android protects the app because of this service ("in the foreground"). */
    static volatile boolean front = false;
    /** What the page last said: the music can really be heard. */
    static volatile boolean sounding = false;
    /** The buttons as they are now, for a widget placed while music plays. */
    static volatile boolean lastPlaying = false, lastLiked = false;
    /** The running service, and whether it is being stopped on purpose (nothing to go back to: no "Paused" notification then). */
    private static volatile PlayService self;
    private static volatile boolean ending = false;
    private static final int PAUSED_ID = 8;
    /* a pause keeps Android's protection for ten minutes; it used to end at once, and a minute later Android stopped this service, so Play on headphones did nothing */
    private static final long HOLD = 10 * 60 * 1000L;
    private long pausedAt = 0;
    private final Runnable letGo = new Runnable() {
        @Override
        public void run() {
            if (playing) return;
            stopForeground(Service.STOP_FOREGROUND_DETACH);
            front = false;
            // from here on Android may close Cyren without a word: the widget's Play opens it instead
            CyWidget.push(PlayService.this, title, artist, line(), station, false, liked, art, false);
        }
    };

    /** A button pressed while this service may be gone (headphones, the car): starts it with that button. */
    static void send(Context c, String cmd) {
        Intent i = new Intent(c, PlayService.class).setAction(ACT + cmd);
        if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i);
        else c.startService(i);
    }

    /** A button on the floating player: straight to the running service, or started with that button when it is gone. */
    static void tap(Context c, String cmd) {
        PlayService s = self;
        try {
            if (s != null) s.onStartCommand(new Intent(ACT + cmd), 0, 0);
            else send(c, cmd);
        } catch (Throwable t) {
            Log.w(TAG, "button not passed on: " + t);
        }
    }

    /** A station on the widget, while this service runs. */
    static PendingIntent pressStation(Context c, int place, String sid) {
        Intent i = new Intent(c, PlayService.class).setAction(ACT + "station").putExtra("sid", sid);
        int fl = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        return Build.VERSION.SDK_INT >= 26 ? PendingIntent.getForegroundService(c, 70 + place, i, fl) : PendingIntent.getService(c, 70 + place, i, fl);
    }

    /** A button press for the service (the notification's and the widget's buttons). */
    static PendingIntent press(Context c, String cmd) {
        Intent i = new Intent(c, PlayService.class).setAction(ACT + cmd);
        int fl = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        return Build.VERSION.SDK_INT >= 26 ? PendingIntent.getForegroundService(c, cmd.hashCode(), i, fl) : PendingIntent.getService(c, cmd.hashCode(), i, fl);
    }

    static void update(Context c, boolean on, boolean playing, String title, String artist, String album, String art, String tile, String station, String why, boolean heard, boolean liked, double pos, double dur) {
        final Intent i = new Intent(c, PlayService.class);
        try {
            if (!on) {
                ending = true;
                c.stopService(i);
                cancelPaused(c);
                return;
            }
            i.putExtra("state", true);
            i.putExtra("playing", playing);
            i.putExtra("liked", liked);
            i.putExtra("pos", pos);
            i.putExtra("dur", dur);
            i.putExtra("title", title == null ? "" : title);
            i.putExtra("artist", artist == null ? "" : artist);
            i.putExtra("album", album == null ? "" : album);
            i.putExtra("art", art == null ? "" : art);
            i.putExtra("tile", tile == null ? "" : tile);
            i.putExtra("station", station == null ? "" : station);
            i.putExtra("why", why == null ? "" : why);
            i.putExtra("snd", heard);
            if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i);
            else c.startService(i);
        } catch (Throwable t) {
            // Android refuses to start it from the background: the music then simply follows Android's own rules
            Log.w(TAG, "play service not started: " + t);
            // when it is running and protected already, it only needs to hear the news
            final PlayService s = self;
            if (s != null && front) s.main.post(new Runnable() {
                @Override
                public void run() {
                    if (self == s) s.onStartCommand(i, 0, 0);
                }
            });
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        PlayService.alive = true;
        CyArt.own = getAssets();
        self = this;
        ending = false;
        String action = intent == null ? null : intent.getAction();
        boolean alive = true;
        if (action != null && action.startsWith(ACT)) {
            // a button on the notification. The page answers with the real state a moment later; until then the service
            // takes the likely outcome, so that a song started again from the lock screen keeps the app alive from the first second.
            String cmd = action.substring(ACT.length());
            alive = "station".equals(cmd) ? CyPhonicPlugin.station(intent.getStringExtra("sid")) : CyPhonicPlugin.media(cmd);
            posMs = nowPos();
            posAt = SystemClock.elapsedRealtime();
            if ("toggle".equals(cmd)) playing = !playing;
            else if ("next".equals(cmd) || "prev".equals(cmd) || "play".equals(cmd) || "station".equals(cmd)) playing = true;
            else if ("pause".equals(cmd)) playing = false;
        } else if (intent != null && intent.getBooleanExtra("state", false)) {
            playing = intent.getBooleanExtra("playing", false);
            liked = intent.getBooleanExtra("liked", false);
            posMs = Math.max(0, Math.round(intent.getDoubleExtra("pos", 0) * 1000));
            posAt = SystemClock.elapsedRealtime();
            durMs = Math.max(0, Math.round(intent.getDoubleExtra("dur", 0) * 1000));
            String t = str(intent.getStringExtra("title")), by = str(intent.getStringExtra("artist"));
            // compared with the song that waits for its cover, if one does: hearing of it again must not start its wait anew
            boolean newSong = !t.equals(next != null ? next[0] : title) || !by.equals(next != null ? next[1] : artist);
            next = new String[] {t, by, str(intent.getStringExtra("album"))};
            station = str(intent.getStringExtra("station"));
            heard = intent.getBooleanExtra("snd", false);
            why = str(intent.getStringExtra("why"));
            if (!playing || heard || why.isEmpty()) {
                whyOn = whySoon = false;
                main.removeCallbacks(tellWhy);
            } else if (!whyOn && !whySoon) {
                whySoon = true;
                main.postDelayed(tellWhy, 2000);
            }
            cover(str(intent.getStringExtra("art")), str(intent.getStringExtra("tile")), newSong);
        }
        try {
            ensureSession();
            publish();
            Notification n = build();
            if (Build.VERSION.SDK_INT >= 29) startForeground(NOTE_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            else startForeground(NOTE_ID, n);
            front = true;
            cancelPaused(this);
            // paused: protected for ten minutes from the pause, then only the notification stays, so the song can be started again from it
            main.removeCallbacks(letGo);
            if (playing) pausedAt = 0;
            else {
                if (pausedAt == 0) pausedAt = SystemClock.elapsedRealtime();
                long left = HOLD - (SystemClock.elapsedRealtime() - pausedAt);
                if (left > 0) main.postDelayed(letGo, left);
                else letGo.run();
            }
        } catch (Throwable t) {
            Log.w(TAG, "could not go to the foreground: " + t);
            stopSelf();
            return START_NOT_STICKY;
        }
        if (!alive) {
            // the app itself is gone: nothing can play from here. onDestroy leaves the notification that opens Cyren and plays
            playing = false;
            sounding = false;
            // a tap on the widget, or Play on headphones, may open Cyren itself where Android allows that (it does with the floating player's permission)
            String cmd = action.substring(ACT.length()), sid = intent.getStringExtra("sid");
            if ("toggle".equals(cmd) || "play".equals(cmd) || "station".equals(cmd)) {
                try {
                    startActivity(CyAlarm.screen(this, "station".equals(cmd) ? cmd : "play").putExtra("cy_sid", sid));
                } catch (Throwable t) {
                    Log.w(TAG, "could not open Cyren: " + t);
                }
            }
            cancelNote();
            stopSelf();
            return START_NOT_STICKY;
        }
        try {
            if (wake == null) {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "cyphonic:playing");
                wake.setReferenceCounted(false);
            }
            // renewed with every song; lets go by itself if the page ever stops reporting. Not held while paused.
            if (playing) wake.acquire(20 * 60 * 1000L);
            else if (wake.isHeld()) wake.release();
        } catch (Throwable t) {
            Log.w(TAG, "no wake lock: " + t);
        }
        return START_NOT_STICKY;
    }

    /** Where the song is now: Android moves the bar along by itself from the last position the page gave. */
    private long nowPos() {
        long p = posMs + (playing && heard && posAt > 0 ? SystemClock.elapsedRealtime() - posAt : 0);
        return durMs > 0 ? Math.min(p, durMs) : p;
    }

    private static String str(String s) {
        return s == null ? "" : s;
    }

    private void ensureSession() {
        if (!unplugOn) {
            try {
                registerReceiver(unplug, new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY));
                unplugOn = true;
            } catch (Throwable t) {
                // ignore
            }
        }
        if (session != null) return;
        session = new MediaSession(this, "CyPhonic");
        session.setCallback(new MediaSession.Callback() {
            @Override
            public void onPlay() {
                CyPhonicPlugin.media("play");
            }

            @Override
            public void onPause() {
                CyPhonicPlugin.media("pause");
            }

            @Override
            public void onSkipToNext() {
                CyPhonicPlugin.media("next");
            }

            @Override
            public void onSkipToPrevious() {
                CyPhonicPlugin.media("prev");
            }

            @Override
            public void onSeekTo(long pos) {
                // dragging the bar on the notification or the lock screen
                CyPhonicPlugin.seek(pos / 1000.0);
                posMs = Math.max(0, pos);
                posAt = SystemClock.elapsedRealtime();
                try { publish(); } catch (Throwable t) { }
            }

            @Override
            public void onFastForward() {
                // a car or headset that can only step through a song, not drag its bar
                CyPhonicPlugin.media("ff");
            }

            @Override
            public void onRewind() {
                CyPhonicPlugin.media("rw");
            }

            @Override
            public void onCustomAction(String action, Bundle extras) {
                if (LIKE.equals(action)) CyPhonicPlugin.media("like");
                else if (DOWN.equals(action)) CyPhonicPlugin.media("down");
            }
        });
        // Play on headphones or in the car once this service is gone: Android hands the button to CyReceiver
        try {
            android.content.ComponentName r = new android.content.ComponentName(this, CyReceiver.class);
            if (Build.VERSION.SDK_INT >= 31) session.setMediaButtonBroadcastReceiver(r);
            else session.setMediaButtonReceiver(PendingIntent.getBroadcast(this, 45, new Intent(Intent.ACTION_MEDIA_BUTTON).setComponent(r), PendingIntent.FLAG_UPDATE_CURRENT));
        } catch (Throwable t) {
            Log.w(TAG, "no button receiver: " + t);
        }
        session.setActive(true);
    }

    private static void cancelPaused(Context c) {
        try {
            NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(PAUSED_ID);
        } catch (Throwable t) {
            // ignore
        }
    }

    /** Android has stopped this service (it does that to paused apps): the way back to the song stays, as a plain notification. */
    private void leavePaused() {
        try {
            android.content.SharedPreferences sp = getSharedPreferences("cyphonic", Context.MODE_PRIVATE);
            String t = title.isEmpty() ? sp.getString("wTitle", "") : title, a = title.isEmpty() ? sp.getString("wArtist", "") : artist;
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null || t.isEmpty()) return;
            Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this);
            b.setSmallIcon(R.drawable.ic_stat_cyphonic)
                .setContentTitle("Paused: " + t)
                .setContentText((a.isEmpty() ? "" : a + ". ") + "Tap to play")
                .setContentIntent(CyAlarm.open(this, "play"))
                .setAutoCancel(true)
                .setShowWhen(false)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setColor(0xFF00B86B);
            if (art != null) b.setLargeIcon(art);
            nm.notify(PAUSED_ID, b.build());
        } catch (Throwable x) {
            Log.w(TAG, "no paused notification: " + x);
        }
    }

    /** Tells Android what is playing: this is what the lock screen, the cover screen and car displays show. With the
        position, the speed and the song's length, Android draws the moving bar and the time left, and lets you drag it.
        Thumbs down and thumbs up sit in the two spare button spaces. */
    private void publish() {
        long acts = PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_PLAY_PAUSE
            | PlaybackState.ACTION_SKIP_TO_NEXT | PlaybackState.ACTION_SKIP_TO_PREVIOUS;
        if (durMs > 0) acts |= PlaybackState.ACTION_SEEK_TO | PlaybackState.ACTION_FAST_FORWARD | PlaybackState.ACTION_REWIND;
        PlaybackState.Builder sb = new PlaybackState.Builder()
            .setActions(acts)
            .setState(playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED, posMs, playing && heard ? 1f : 0f, posAt > 0 ? posAt : SystemClock.elapsedRealtime())
            .addCustomAction(new PlaybackState.CustomAction.Builder(DOWN, "Dislike", R.drawable.ic_cy_thumb_down).build())
            .addCustomAction(new PlaybackState.CustomAction.Builder(LIKE, liked ? "Remove like" : "Like",
                liked ? R.drawable.ic_cy_thumb_up_on : R.drawable.ic_cy_thumb_up).build());
        session.setPlaybackState(sb.build());
        MediaMetadata.Builder mb = new MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, title.isEmpty() ? "Cyren" : title)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, line());
        if (durMs > 0) mb.putLong(MediaMetadata.METADATA_KEY_DURATION, durMs);
        // the album too: a car that looks covers up by itself (and a phone that sends them over Bluetooth) goes by it
        if (!album.isEmpty()) mb.putString(MediaMetadata.METADATA_KEY_ALBUM, album).putString(MediaMetadata.METADATA_KEY_ALBUM_ARTIST, artist);
        if (art != null) mb.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, art).putBitmap(MediaMetadata.METADATA_KEY_ART, art);
        session.setMetadata(mb.build());
        lastPlaying = playing;
        lastLiked = liked;
        CyWidget.push(this, title, artist, line(), station, playing, liked, art, true);
        CyFloat.state(this, title, line(), playing, heard, whyOn, liked, art, posMs, posAt, durMs);
    }

    private Notification.Action button(int icon, String label, String cmd) {
        PendingIntent pi = press(this, cmd);
        return new Notification.Action.Builder(Icon.createWithResource(this, icon), label, pi).build();
    }

    private Notification build() {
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
            .setContentTitle(title.isEmpty() ? "Cyren" : title)
            .setContentText(line().isEmpty() ? (playing ? "Playing" : "Paused") : line())
            .setContentIntent(pi)
            .setOngoing(playing)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setColor(0xFF00B86B)
            .addAction(button(R.drawable.ic_cy_thumb_down, "Dislike", "down"))
            .addAction(button(android.R.drawable.ic_media_previous, "Previous", "prev"))
            .addAction(button(playing ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play, playing ? "Pause" : "Play", "toggle"))
            .addAction(button(android.R.drawable.ic_media_next, "Next", "next"))
            .addAction(button(liked ? R.drawable.ic_cy_thumb_up_on : R.drawable.ic_cy_thumb_up, liked ? "Remove like" : "Like", "like"))
            .setStyle(new Notification.MediaStyle().setMediaSession(session.getSessionToken()).setShowActionsInCompactView(1, 2, 3));
        if (art != null) b.setLargeIcon(art);
        return b.build();
    }

    /** The cover for the song now playing. Until it is here the old one stays, for 0.9 seconds at most; then the tile with letters
        stands in, never an empty space. "" means the page does not know the cover yet. */
    private void cover(String url, String letters, boolean newSong) {
        if (!newSong && url.equals(artUrl) && letters.equals(tile)) {
            if (!waits) songNow();
            return;
        }
        artUrl = url;
        tile = letters;
        Bitmap b = url.isEmpty() ? null : CyArt.get(url);
        if (b != null) {
            main.removeCallbacks(standIn);
            art = b;
            songNow();
            return;
        }
        if (newSong && !title.isEmpty()) waits = true;
        else if (!waits) songNow();
        if (newSong || art == null) {
            main.removeCallbacks(standIn);
            main.postDelayed(standIn, 900);
        }
        CyArt.load(url, got -> {
            PlayService s = self;
            if (s == null || !url.equals(s.artUrl)) return;
            s.main.removeCallbacks(s.standIn);
            s.art = got;
            s.songNow();
            s.show();
        });
    }

    /** The name of the new song changes together with its cover (or the tile that stands in), never before it. */
    private void songNow() {
        waits = false;
        if (next == null) return;
        title = next[0];
        artist = next[1];
        album = next[2];
        next = null;
    }

    private final Runnable standIn = new Runnable() {
        @Override
        public void run() {
            art = CyArt.tile(tile);
            songNow();
            show();
        }
    };

    /** Something changed by itself (a cover came, the signal went): every place that shows the song hears of it. */
    private void show() {
        if (session == null) return;
        try {
            publish();
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.notify(NOTE_ID, build());
        } catch (Throwable t) {
            // the next change brings it
        }
    }

    /** No sound for two seconds while it should play: the artist's line says why. Two seconds, so it does not flicker between songs. */
    private final Runnable tellWhy = new Runnable() {
        @Override
        public void run() {
            whySoon = false;
            if (!playing || heard || why.isEmpty()) return;
            whyOn = true;
            show();
        }
    };

    private String line() {
        return whyOn ? why : artist;
    }

    private void cancelNote() {
        try {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(NOTE_ID);
        } catch (Throwable t) {
            // ignore
        }
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // swiped away from the recent apps list: stop with the app
        ending = true;
        cancelNote();
        stopSelf();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        try {
            if (unplugOn) unregisterReceiver(unplug);
        } catch (Throwable t) {
            // ignore
        }
        unplugOn = false;
        try {
            if (wake != null && wake.isHeld()) wake.release();
        } catch (Throwable t) {
            // ignore
        }
        try {
            if (session != null) {
                session.setActive(false);
                session.release();
                session = null;
            }
        } catch (Throwable t) {
            // ignore
        }
        cancelNote();
        main.removeCallbacks(letGo);
        main.removeCallbacks(standIn);
        main.removeCallbacks(tellWhy);
        if (!ending) leavePaused();
        front = false;
        self = null;
        PlayService.alive = false;
        lastPlaying = false;
        CyWidget.push(this, title, artist, artist, station, false, liked, art, false);
        CyFloat.gone();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
