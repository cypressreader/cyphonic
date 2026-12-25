package com.cyphonic.app;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Shader;
import android.graphics.Typeface;
import android.os.Handler;
import android.os.Looper;
import android.util.LruCache;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * The covers outside Cyren's own screen: the lock screen, the notification, the Home Screen widget and the floating player all
 * share one picture from here. It keeps the last four, fetches the next song's ahead of time, tries again when a download
 * fails, and draws the tile with letters that the player shows for a song without a cover.
 */
final class CyArt {

    interface Got {
        void got(Bitmap b);
    }

    private static final LruCache<String, Bitmap> KEPT = new LruCache<>(4);
    /** On their way, with everyone who waits for them. */
    private static final Map<String, List<Got>> BUSY = new HashMap<>();
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    /** After a failed download: once more after 3, 10 and 30 seconds. */
    private static final long[] AGAIN = {3000, 10000, 30000};

    private CyArt() {}

    /** The app's own files, for Cyren's own drawings ("covers/...") that a radio station wears. */
    static android.content.res.AssetManager own;

    static Bitmap get(String url) {
        return KEPT.get(url);
    }

    /** Fetches a cover off the main thread and hands it over on it. "then" is not called when all four tries failed. Main thread only. */
    static void load(String url, Got then) {
        if (!url.startsWith("https://") && (own == null || !url.startsWith("covers/"))) return;
        List<Got> l = BUSY.get(url);
        if (l != null) {
            l.add(then);
            return;
        }
        l = new ArrayList<>();
        l.add(then);
        BUSY.put(url, l);
        fetch(url, 0);
    }

    private static void fetch(final String url, final int n) {
        new Thread(() -> {
            final Bitmap b = read(url);
            MAIN.post(() -> {
                if (b == null && n < AGAIN.length) {
                    MAIN.postDelayed(() -> fetch(url, n + 1), AGAIN[n]);
                    return;
                }
                List<Got> l = BUSY.remove(url);
                if (b == null || l == null) return;
                KEPT.put(url, b);
                for (Got g : l) g.got(b);
            });
        }, "cyphonic-art").start();
    }

    static Bitmap read(String url) {
        HttpURLConnection c = null;
        try {
            if (url.startsWith("covers/")) {
                try (InputStream in = own.open("public/" + url)) {
                    return BitmapFactory.decodeStream(in);
                }
            }
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(8000);
            c.setReadTimeout(8000);
            try (InputStream in = c.getInputStream()) {
                return BitmapFactory.decodeStream(in);
            }
        } catch (Throwable t) {
            return null;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    /** The tile with letters: "FM|#3d7bf0|#4b2bb8" (the letters and the two colors the page picked for the name). */
    static Bitmap tile(String spec) {
        String[] p = spec.split("\\|");
        int a = 0xFF16A37A, b = 0xFF0B5A62, s = 300;
        try {
            a = Color.parseColor(p[1]);
            b = Color.parseColor(p[2]);
        } catch (Throwable t) {
            // the plain green one
        }
        Bitmap m = Bitmap.createBitmap(s, s, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(m);
        c.drawColor(a);
        Paint q = new Paint(Paint.ANTI_ALIAS_FLAG);
        q.setColor(b);
        q.setAlpha(191);
        Path t = new Path();
        t.moveTo(s, 0);
        t.lineTo(s, s);
        t.lineTo(0, s);
        t.close();
        c.drawPath(t, q);
        String w = p[0].isEmpty() ? "♪" : p[0];
        q.setColor(Color.WHITE);
        q.setTextAlign(Paint.Align.CENTER);
        q.setTypeface(Typeface.create("sans-serif", Typeface.BOLD));
        q.setTextSize(s * (w.codePointCount(0, w.length()) > 1 ? .36f : .44f));
        c.drawText(w, s / 2f, s / 2f - (q.ascent() + q.descent()) / 2, q);
        return m;
    }

    /** A square copy with round corners, px wide. ring: a line of this color around it, a little apart (0 = none, but the same room is left when pad is given). */
    static Bitmap round(Bitmap b, int px, float corner, float pad, int ring) {
        Bitmap m = Bitmap.createBitmap(px, px, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(m);
        Paint q = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
        float in = px - 2 * pad, k = in / Math.min(b.getWidth(), b.getHeight());
        // a big picture is halved first, so it does not turn grainy
        if (k < .5f) {
            b = Bitmap.createScaledBitmap(b, Math.max(1, Math.round(b.getWidth() * k * 2)), Math.max(1, Math.round(b.getHeight() * k * 2)), true);
            k = in / Math.min(b.getWidth(), b.getHeight());
        }
        BitmapShader s = new BitmapShader(b, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP);
        Matrix x = new Matrix();
        x.setScale(k, k);
        x.postTranslate(px / 2f - b.getWidth() * k / 2, px / 2f - b.getHeight() * k / 2);
        s.setLocalMatrix(x);
        q.setShader(s);
        c.drawRoundRect(pad, pad, px - pad, px - pad, corner, corner, q);
        if (ring != 0) {
            q.setShader(null);
            q.setStyle(Paint.Style.STROKE);
            q.setColor(ring);
            q.setStrokeWidth(pad * .55f);
            float e = pad * .3f;
            c.drawRoundRect(e, e, px - e, px - e, corner + pad * .7f, corner + pad * .7f, q);
        }
        return m;
    }
}
