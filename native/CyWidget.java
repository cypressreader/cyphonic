package com.cyphonic.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Build;
import android.util.Log;
import android.widget.RemoteViews;
import java.io.File;
import java.io.FileOutputStream;

/**
 * The Home Screen widget: the album cover, the song, and Thumbs down, Play/Pause, Next and Thumbs up.
 * While a station plays, the buttons work like the ones on the notification. When Cyren is closed, a tap opens it
 * and Play starts the last station again.
 */
public class CyWidget extends AppWidgetProvider {

    private static final String TAG = "CyPhonic";
    private static final String PREFS = "cyphonic";
    private static String lastKey = "";
    private static Bitmap lastArt;

    /** Called by the play service whenever the song or its state changes. */
    static void push(Context c, String title, String artist, boolean playing, boolean liked, Bitmap art, boolean alive) {
        try {
            String key = title + "\u0001" + artist + "\u0001" + playing + liked + alive + System.identityHashCode(art);
            if (key.equals(lastKey)) return;
            lastKey = key;
            c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .putString("wTitle", title).putString("wArtist", artist).apply();
            if (art != null && art != lastArt) {
                lastArt = art;
                saveArt(c, art);
            }
            draw(c, title, artist, playing, liked, art, alive);
        } catch (Throwable t) {
            Log.w(TAG, "widget not updated: " + t);
        }
    }

    @Override
    public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
        // a widget just placed, or the phone restarted: show the last song, with buttons that open Cyren
        SharedPreferences sp = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        Bitmap art = null;
        try {
            File f = artFile(c);
            if (f.exists()) art = BitmapFactory.decodeFile(f.getPath());
        } catch (Throwable t) {
            // no cover
        }
        lastKey = "";
        draw(c, sp.getString("wTitle", ""), sp.getString("wArtist", ""), false, false, art, PlayService.alive);
    }

    private static void draw(Context c, String title, String artist, boolean playing, boolean liked, Bitmap art, boolean alive) {
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        int[] ids = m.getAppWidgetIds(new ComponentName(c, CyWidget.class));
        if (ids == null || ids.length == 0) return;
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.cy_widget);
        boolean none = title == null || title.isEmpty();
        v.setTextViewText(R.id.w_title, none ? "Cyren" : title);
        v.setTextViewText(R.id.w_artist, none ? "Tap to choose a station" : artist);
        if (art != null) v.setImageViewBitmap(R.id.w_art, art);
        else v.setImageViewResource(R.id.w_art, R.mipmap.ic_launcher);
        v.setImageViewResource(R.id.w_toggle, playing ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play);
        v.setContentDescription(R.id.w_toggle, playing ? "Pause" : "Play");
        v.setImageViewResource(R.id.w_up, liked ? R.drawable.ic_cy_thumb_up_on : R.drawable.ic_cy_thumb_up);
        v.setContentDescription(R.id.w_up, liked ? "Remove thumbs up" : "Thumbs up");
        PendingIntent open = CyAlarm.open(c, null);
        v.setOnClickPendingIntent(R.id.w_body, open);
        if (alive && !none) {
            v.setOnClickPendingIntent(R.id.w_down, PlayService.press(c, "down"));
            v.setOnClickPendingIntent(R.id.w_toggle, PlayService.press(c, "toggle"));
            v.setOnClickPendingIntent(R.id.w_next, PlayService.press(c, "next"));
            v.setOnClickPendingIntent(R.id.w_up, PlayService.press(c, "like"));
        } else {
            v.setOnClickPendingIntent(R.id.w_down, open);
            v.setOnClickPendingIntent(R.id.w_toggle, CyAlarm.open(c, "play"));
            v.setOnClickPendingIntent(R.id.w_next, open);
            v.setOnClickPendingIntent(R.id.w_up, open);
        }
        m.updateAppWidget(ids, v);
    }

    private static File artFile(Context c) {
        return new File(c.getFilesDir(), "widget-cover.png");
    }

    /** Keeps a small copy of the cover, so the widget still shows it after the phone restarts. */
    private static void saveArt(final Context c, final Bitmap art) {
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    Bitmap b = art;
                    int s = Math.max(b.getWidth(), b.getHeight());
                    if (s > 256) b = Bitmap.createScaledBitmap(b, b.getWidth() * 256 / s, b.getHeight() * 256 / s, true);
                    FileOutputStream out = new FileOutputStream(artFile(c));
                    try {
                        b.compress(Bitmap.CompressFormat.PNG, 100, out);
                    } finally {
                        out.close();
                    }
                } catch (Throwable t) {
                    // the cover comes back with the next song
                }
            }
        }, "cyphonic-widget").start();
    }
}
