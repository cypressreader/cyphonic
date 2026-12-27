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
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.drawable.Drawable;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.util.SizeF;
import android.view.View;
import android.widget.RemoteViews;
import androidx.core.content.ContextCompat;
import androidx.core.content.pm.ShortcutInfoCompat;
import androidx.core.content.pm.ShortcutManagerCompat;
import androidx.core.graphics.drawable.IconCompat;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * The Home Screen widget, in the floating player's looks: the cover and its color, the station, the song, and Dislike, Back, Play,
 * Next and Like. Stretched to three rows it adds four of your stations. While a station plays, the buttons work like the ones on
 * the notification. When Cyren is closed, a tap opens it, and Play or a station starts the music.
 */
public class CyWidget extends AppWidgetProvider {

    private static final String TAG = "CyPhonic";
    private static final String PREFS = "cyphonic";
    /** What a station's id in the page looks like. Nothing else is ever passed on. */
    static final String SID = "[A-Za-z0-9_:-]{1,40}";
    private static final int[] PLACE = {R.id.w_s1, R.id.w_s2, R.id.w_s3, R.id.w_s4}, PIC = {R.id.w_c1, R.id.w_c2, R.id.w_c3, R.id.w_c4}, NAME = {R.id.w_n1, R.id.w_n2, R.id.w_n3, R.id.w_n4};
    private static final ExecutorService WORK = Executors.newSingleThreadExecutor();
    private static String lastKey = "";
    private static Bitmap lastArt;

    /** Called by the play service whenever the song or its state changes. line: the artist, or why there is no sound just now. */
    static void push(Context c, String title, String artist, String line, String station, boolean playing, boolean liked, Bitmap art, boolean alive) {
        try {
            String key = title + "\u0001" + line + "\u0001" + station + "\u0001" + playing + liked + alive + System.identityHashCode(art);
            if (key.equals(lastKey)) return;
            lastKey = key;
            // no song here means this service has only just started: the last song's name stays
            if (!title.isEmpty()) prefs(c).edit().putString("wTitle", title).putString("wArtist", artist).putString("wStation", station).apply();
            if (art != null && art != lastArt) {
                lastArt = art;
                saveArt(c, art);
            }
            draw(c, title.isEmpty() ? null : line, playing, liked, title.isEmpty() ? savedArt(c) : art, alive);
        } catch (Throwable t) {
            Log.w(TAG, "widget not updated: " + t);
        }
    }

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static Bitmap savedArt(Context c) {
        try {
            File f = artFile(c);
            return f.exists() ? BitmapFactory.decodeFile(f.getPath()) : null;
        } catch (Throwable t) {
            return null;
        }
    }

    /** The page's list for the row of stations: [{id, name, art, tile}]. Their covers are kept small, so the row is there after a restart.
        quick: the same kind of list for holding Cyren's icon. */
    static void stations(Context c, String list, String quick, String cur) {
        final Context app = c.getApplicationContext();
        prefs(app).edit().putString("wList", list).putString("wCur", cur == null ? "" : cur).apply();
        WORK.execute(() -> {
            try {
                JSONArray q = new JSONArray(quick);
                Set<String> keep = new HashSet<>();
                for (JSONArray l : new JSONArray[]{new JSONArray(list), q}) for (int i = 0; i < Math.min(4, l.length()); i++) {
                    JSONObject s = l.getJSONObject(i);
                    File f = pic(app, s);
                    keep.add(f.getName());
                    if (f.exists()) continue;
                    String art = s.optString("art");
                    Bitmap b = null;
                    if (art.matches("covers/[a-z0-9-]{1,40}\\.webp")) {
                        try (InputStream in = app.getAssets().open("public/" + art)) {
                            b = BitmapFactory.decodeStream(in);
                        }
                    } else if (art.startsWith("https://")) b = CyArt.read(art);
                    if (b != null) save(CyArt.round(b, 160, 0, 0, 0), f);
                }
                File[] old = dir(app).listFiles();
                if (old != null) for (File f : old) if (!keep.contains(f.getName())) f.delete();
                quick(app, q);
            } catch (Throwable t) {
                Log.w(TAG, "no stations on the widget: " + t);
            }
            new Handler(Looper.getMainLooper()).post(() -> again(app));
        });
    }

    /** Holding Cyren's icon: My Cyren, the first pinned stations and Car mode. Each opens Cyren with a command, as the widget does.
        An icon somebody dragged to the Home Screen follows the station's name and cover. */
    private static void quick(Context c, JSONArray q) throws org.json.JSONException {
        List<ShortcutInfoCompat> all = new ArrayList<>();
        StringBuilder key = new StringBuilder(q.toString());
        for (int i = 0; i < Math.min(4, q.length()); i++) {
            JSONObject s = q.getJSONObject(i);
            String id = s.optString("id"), name = s.optString("name");
            if (!id.matches(SID) || name.isEmpty()) continue;
            boolean car = "car".equals(id);
            Bitmap b = car ? null : BitmapFactory.decodeFile(pic(c, s).getPath());
            key.append(b == null ? '-' : '+');
            Intent go = CyAlarm.screen(c, car ? "car" : "station").setAction(Intent.ACTION_MAIN);
            if (!car) go.putExtra("cy_sid", id);
            all.add(new ShortcutInfoCompat.Builder(c, id).setShortLabel(name).setLongLabel(name).setRank(i).setIntent(go)
                .setIcon(IconCompat.createWithAdaptiveBitmap(icon(c, car ? null : b == null ? CyArt.tile(s.optString("tile")) : b))).build());
        }
        // Android counts how often this is asked: only when something is different, or when Android has lost them
        if (key.toString().equals(prefs(c).getString("wQuick", "")) && ShortcutManagerCompat.getDynamicShortcuts(c).size() == all.size()) return;
        if (ShortcutManagerCompat.setDynamicShortcuts(c, all)) prefs(c).edit().putString("wQuick", key.toString()).apply();
    }

    /** A cover as a launcher icon: Android cuts its own shape out of the middle two thirds. No cover: the car. */
    private static Bitmap icon(Context c, Bitmap b) {
        int px = 288, in = px / 6;
        Bitmap o = Bitmap.createBitmap(px, px, Bitmap.Config.ARGB_8888);
        Canvas g = new Canvas(o);
        g.drawColor(0xFF10231A);
        if (b != null) {
            Paint p = new Paint(Paint.FILTER_BITMAP_FLAG);
            g.drawBitmap(b, null, new Rect(0, 0, px, px), p);
            g.drawBitmap(b, null, new Rect(in, in, px - in, px - in), p);
            return o;
        }
        Drawable d = ContextCompat.getDrawable(c, R.drawable.ic_cy_car);
        if (d != null) {
            d.setBounds(px / 3, px / 3, px * 2 / 3, px * 2 / 3);
            d.draw(g);
        }
        return o;
    }

    private static File dir(Context c) {
        File d = new File(c.getFilesDir(), "widget");
        d.mkdirs();
        return d;
    }

    private static File pic(Context c, JSONObject s) {
        return new File(dir(c), Integer.toHexString((s.optString("id") + s.optString("art")).hashCode()) + ".png");
    }

    /** Drawn again as things are now: just placed, the phone restarted, or the stations changed. */
    private static void again(Context c) {
        lastKey = "";
        try {
            draw(c, null, PlayService.alive && PlayService.lastPlaying, PlayService.lastLiked, savedArt(c), PlayService.alive && PlayService.front);
        } catch (Throwable t) {
            Log.w(TAG, "widget not updated: " + t);
        }
    }

    @Override
    public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
        again(c);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context c, AppWidgetManager m, int id, Bundle o) {
        // Android 12 and later pick from the sizes themselves
        if (Build.VERSION.SDK_INT < 31) again(c);
    }

    private static void draw(Context c, String line, boolean playing, boolean liked, Bitmap art, boolean alive) {
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        int[] ids = m.getAppWidgetIds(new ComponentName(c, CyWidget.class));
        if (ids == null || ids.length == 0) return;
        float d = c.getResources().getDisplayMetrics().density;
        int tint = art == null ? CyFloat.MINT : CyFloat.tintOf(art);
        Bitmap cover = art == null ? null : CyArt.round(art, Math.min(256, Math.round(84 * d)), 14 / 84f * Math.min(256, Math.round(84 * d)), 0, 0);
        JSONArray list = new JSONArray();
        Bitmap[] pics = new Bitmap[4];
        try {
            list = new JSONArray(prefs(c).getString("wList", "[]"));
            String cur = prefs(c).getString("wCur", "");
            int px = Math.min(190, Math.round(70 * d));
            for (int i = 0; i < Math.min(4, list.length()); i++) {
                JSONObject s = list.getJSONObject(i);
                Bitmap b = BitmapFactory.decodeFile(pic(c, s).getPath());
                pics[i] = CyArt.round(b == null ? CyArt.tile(s.optString("tile")) : b, px, px * 12 / 70f, px * 4 / 70f, s.optString("id").equals(cur) ? tint : 0);
            }
        } catch (Throwable t) {
            // no row
        }
        if (Build.VERSION.SDK_INT >= 31) {
            Map<SizeF, RemoteViews> all = new HashMap<>();
            for (float w : new float[]{180, 300})
                for (float h : new float[]{90, 122, 212}) all.put(new SizeF(w, h), one(c, w, h, line, playing, liked, cover, tint, alive, list, pics));
            m.updateAppWidget(ids, new RemoteViews(all));
            return;
        }
        for (int id : ids) {
            Bundle o = m.getAppWidgetOptions(id);
            // upright, a widget is as wide as its smallest width and as tall as its largest height
            m.updateAppWidget(id, one(c, o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 300), o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 122), line, playing, liked, cover, tint, alive, list, pics));
        }
    }

    /** The widget for one size (dp): Back needs some width, the station's name some height, and the row of stations three rows. */
    private static RemoteViews one(Context c, float w, float h, String line, boolean playing, boolean liked, Bitmap cover, int tint, boolean alive, JSONArray list, Bitmap[] pics) {
        SharedPreferences sp = prefs(c);
        String title = sp.getString("wTitle", ""), station = sp.getString("wStation", "");
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.cy_widget);
        boolean none = title.isEmpty();
        v.setTextViewText(R.id.w_title, none ? "Cyren" : title);
        v.setTextViewText(R.id.w_artist, none ? "Tap to choose a station" : line == null ? sp.getString("wArtist", "") : line);
        v.setTextViewText(R.id.w_station, station);
        v.setViewVisibility(R.id.w_station, none || station.isEmpty() || h < 122 ? View.GONE : View.VISIBLE);
        if (cover != null) v.setImageViewBitmap(R.id.w_art, cover);
        else v.setImageViewResource(R.id.w_art, R.mipmap.ic_launcher);
        // the cover's own color, as on the floating player
        v.setInt(R.id.w_bg, "setColorFilter", CyFloat.mix(tint, 0xFF0B100D, .24f));
        v.setInt(R.id.w_edge, "setColorFilter", CyFloat.mix(tint, 0xFF243029, .38f));
        v.setInt(R.id.w_disc, "setColorFilter", tint);
        v.setImageViewResource(R.id.w_toggle, playing ? R.drawable.ic_cy_pause : R.drawable.ic_cy_play);
        v.setInt(R.id.w_toggle, "setColorFilter", 0xFF08140D);
        v.setContentDescription(R.id.w_toggle, playing ? "Pause" : "Play");
        v.setImageViewResource(R.id.w_up, liked ? R.drawable.ic_cy_thumb_up_on : R.drawable.ic_cy_thumb_up);
        v.setInt(R.id.w_up, "setColorFilter", liked ? tint : 0xFFEEF3EE);
        v.setContentDescription(R.id.w_up, liked ? "Remove like" : "Like");
        for (int i : new int[]{R.id.w_down, R.id.w_prev, R.id.w_next}) v.setInt(i, "setColorFilter", 0xFFEEF3EE);
        v.setViewVisibility(R.id.w_prev, w < 300 ? View.GONE : View.VISIBLE);
        PendingIntent open = CyAlarm.open(c, null);
        v.setOnClickPendingIntent(R.id.w_body, open);
        boolean on = alive && !none;
        v.setOnClickPendingIntent(R.id.w_down, on ? PlayService.press(c, "down") : open);
        v.setOnClickPendingIntent(R.id.w_prev, on ? PlayService.press(c, "prev") : open);
        v.setOnClickPendingIntent(R.id.w_toggle, on ? PlayService.press(c, "toggle") : CyAlarm.open(c, "play"));
        v.setOnClickPendingIntent(R.id.w_next, on ? PlayService.press(c, "next") : open);
        v.setOnClickPendingIntent(R.id.w_up, on ? PlayService.press(c, "like") : open);
        boolean row = h >= 212 && pics[0] != null;
        v.setViewVisibility(R.id.w_row, row ? View.VISIBLE : View.GONE);
        v.setViewVisibility(R.id.w_line, row ? View.VISIBLE : View.GONE);
        for (int i = 0; row && i < 4; i++) {
            JSONObject s = list.optJSONObject(i);
            String sid = s == null ? "" : s.optString("id");
            boolean there = pics[i] != null && sid.matches(SID);
            v.setViewVisibility(PLACE[i], there ? View.VISIBLE : View.INVISIBLE);
            if (!there) continue;
            v.setImageViewBitmap(PIC[i], pics[i]);
            v.setTextViewText(NAME[i], s.optString("name"));
            v.setContentDescription(PLACE[i], "Play " + s.optString("name"));
            v.setOnClickPendingIntent(PLACE[i], on ? PlayService.pressStation(c, i, sid)
                : PendingIntent.getActivity(c, 60 + i, CyAlarm.screen(c, "station").putExtra("cy_sid", sid), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        }
        return v;
    }

    private static File artFile(Context c) {
        return new File(c.getFilesDir(), "widget-cover.png");
    }

    private static void save(Bitmap b, File f) throws java.io.IOException {
        try (FileOutputStream out = new FileOutputStream(f)) {
            b.compress(Bitmap.CompressFormat.PNG, 100, out);
        }
    }

    /** Keeps a small copy of the cover, so the widget still shows it after the phone restarts. */
    private static void saveArt(final Context c, final Bitmap art) {
        WORK.execute(() -> {
            try {
                int s = Math.max(art.getWidth(), art.getHeight());
                save(s > 256 ? Bitmap.createScaledBitmap(art, Math.max(1, art.getWidth() * 256 / s), Math.max(1, art.getHeight() * 256 / s), true) : art, artFile(c));
            } catch (Throwable t) {
                // the cover comes back with the next song
            }
        });
    }
}
