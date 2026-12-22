package com.cyphonic.app;

import android.animation.ValueAnimator;
import android.content.BroadcastReceiver;
import android.content.ComponentCallbacks;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.res.ColorStateList;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Outline;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PathMeasure;
import android.graphics.PixelFormat;
import android.graphics.Point;
import android.graphics.Rect;
import android.graphics.Shader;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.hardware.display.DisplayManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.provider.Settings;
import android.text.TextUtils;
import android.util.Log;
import android.util.TypedValue;
import android.view.Display;
import android.view.Gravity;
import android.view.HapticFeedbackConstants;
import android.view.MotionEvent;
import android.view.VelocityTracker;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.ViewOutlineProvider;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.view.WindowMetrics;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.core.content.ContextCompat;
import androidx.core.view.ViewCompat;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Collections;

/**
 * The floating player: while music plays and another app is open, the cover sits over that app as a small square bubble with
 * a ring that fills as the song plays. A tap opens a small player with the big cover and the five buttons; a tap
 * outside shrinks it again. Dragging moves the bubble, the X at the bottom puts it away until Cyren is left again.
 * Off until the person turns it on in Settings, Playback, and allows it on Android's "Display over other apps" page.
 * PlayService tells it what plays, MainActivity when Cyren is in sight. Everything here runs on the main thread.
 */
final class CyFloat {

    private static final String TAG = "CyPhonic";
    private static final String PREFS = "cyphonic";
    /** After a pause the bubble stays this long, so the song can be started again from it. */
    private static final long PAUSED_FOR = 5 * 60 * 1000L;
    private static final int MINT = 0xFF4DE6A6;

    private static CyFloat self;

    private final Context app;
    private final Handler main = new Handler(Looper.getMainLooper());

    // what plays
    private String title = "", artist = "", artUrl = "";
    private boolean playing, liked, live;
    private Bitmap art, big;
    private String bigUrl = "";
    private int tint = MINT;
    private long posMs, posAt, durMs, pausedAt;

    // where the person is
    private boolean away, armed, putAway, open;

    // what is on the screen
    private Context wc;
    private WindowManager wm;
    private Bubble bubble;
    private WindowManager.LayoutParams bubbleAt;
    private View drop;
    private LinearLayout player;
    private ImageView cover;
    private TextView nameView, artistView;
    private ImageButton toggle, like;
    private Line line;
    private ValueAnimator slide;

    private CyFloat(Context c) {
        app = c.getApplicationContext();
        IntentFilter f = new IntentFilter(Intent.ACTION_SCREEN_OFF);
        f.addAction(Intent.ACTION_SCREEN_ON);
        f.addAction(Intent.ACTION_USER_PRESENT);
        f.addAction(Intent.ACTION_CLOSE_SYSTEM_DIALOGS);
        ContextCompat.registerReceiver(app, new BroadcastReceiver() {
            @Override
            public void onReceive(Context x, Intent i) {
                String a = i.getAction();
                if (Intent.ACTION_CLOSE_SYSTEM_DIALOGS.equals(a)) {
                    // Home or the recent apps list: the player shrinks back to the bubble
                    if (open) shrink();
                } else if (Intent.ACTION_SCREEN_OFF.equals(a)) hide();
                // Cyren itself may be what comes back after unlocking: give it the moment it needs to say so
                else later(700);
            }
        }, f, ContextCompat.RECEIVER_NOT_EXPORTED);
        // turned, folded or unfolded, or a new text size: everything is drawn again for the new screen
        app.registerComponentCallbacks(new ComponentCallbacks() {
            @Override
            public void onConfigurationChanged(Configuration c) {
                if (bubble == null && player == null) return;
                hide();
                later(350);
            }

            @Override
            public void onLowMemory() {
                big = null;
                bigUrl = "";
            }
        });
    }

    private static CyFloat get(Context c) {
        if (self == null) self = new CyFloat(c);
        return self;
    }

    // ---------------------------------------------------------------- what the rest of the app says

    static boolean allowed(Context c) {
        return Settings.canDrawOverlays(c);
    }

    static boolean on(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean("float", false);
    }

    static void turn(final Context c, boolean on) {
        c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean("float", on).apply();
        new Handler(Looper.getMainLooper()).post(new Runnable() {
            @Override
            public void run() {
                get(c).check();
            }
        });
    }

    /** Cyren went out of sight, or came back. */
    static void away(Context c, boolean a) {
        CyFloat f = get(c);
        f.away = a;
        f.putAway = false;
        f.armed = a && f.playing;
        if (a) f.later(250);
        else {
            f.open = false;
            f.hide();
        }
    }

    /** The song or its state changed. */
    static void state(Context c, String title, String artist, boolean playing, boolean liked, Bitmap art, String artUrl, long posMs, long posAt, long durMs) {
        CyFloat f = get(c);
        f.live = true;
        f.title = title.isEmpty() ? "Cyren" : title;
        f.artist = artist;
        f.playing = playing;
        f.liked = liked;
        f.posMs = posMs;
        f.posAt = posAt;
        f.durMs = durMs;
        if (playing) {
            f.pausedAt = 0;
            if (f.away) f.armed = true;
        } else if (f.pausedAt == 0) f.pausedAt = SystemClock.elapsedRealtime();
        f.main.removeCallbacks(f.noArt);
        f.artUrl = artUrl;
        if (art == null) f.main.postDelayed(f.noArt, 1500); // the next cover is on its way: no blink in between
        else if (art != f.art) f.setArt(art);
        f.check();
    }

    /** The play service has ended: nothing plays any more. */
    static void gone() {
        CyFloat f = self;
        if (f == null) return;
        f.live = false;
        f.playing = false;
        f.open = false;
        f.hide();
    }

    // ---------------------------------------------------------------- showing and hiding

    private final Runnable checkNow = new Runnable() {
        @Override
        public void run() {
            check();
        }
    };

    private void later(long ms) {
        main.removeCallbacks(checkNow);
        main.postDelayed(checkNow, ms);
    }

    private final Runnable noArt = new Runnable() {
        @Override
        public void run() {
            setArt(null);
            paint();
        }
    };

    private boolean wanted() {
        if (!live || !away || !armed || putAway || !on(app) || !allowed(app)) return false;
        if (!playing && SystemClock.elapsedRealtime() - pausedAt >= PAUSED_FOR) return false;
        PowerManager pm = (PowerManager) app.getSystemService(Context.POWER_SERVICE);
        if (pm != null && !pm.isInteractive()) return false;
        android.app.KeyguardManager km = (android.app.KeyguardManager) app.getSystemService(Context.KEYGUARD_SERVICE);
        return km == null || !km.isKeyguardLocked();
    }

    private void check() {
        main.removeCallbacks(checkNow);
        if (!wanted()) {
            if (!playing) open = false;
            hide();
            return;
        }
        if (!playing) later(PAUSED_FOR - (SystemClock.elapsedRealtime() - pausedAt) + 50);
        try {
            if (open) {
                if (player == null) showPlayer();
            } else if (bubble == null) showBubble();
            paint();
        } catch (Throwable t) {
            // the permission was taken back, or this phone refuses: the music and its notification carry on
            Log.w(TAG, "no floating player: " + t);
            hide();
        }
    }

    private void drop(View v) {
        if (v == null || wm == null) return;
        try {
            wm.removeViewImmediate(v);
        } catch (Throwable t) {
            // it was gone already
        }
    }

    private void hide() {
        main.removeCallbacks(tick);
        if (slide != null) slide.cancel();
        slide = null;
        drop(bubble);
        drop(player);
        drop(drop);
        bubble = null;
        player = null;
        drop = null;
        cover = null;
        wm = null;
        wc = null;
    }

    /** Once a second the ring and the line move on. Rests with the music and with the screen. */
    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            if (bubble != null) bubble.invalidate();
            if (line != null) line.invalidate();
            if (playing && durMs > 0 && (bubble != null || player != null)) main.postDelayed(this, 1000);
        }
    };

    private float part() {
        if (durMs <= 0) return 0;
        long p = posMs + (playing && posAt > 0 ? SystemClock.elapsedRealtime() - posAt : 0);
        return Math.max(0, Math.min(1, p / (float) durMs));
    }

    /** Puts the current song and state on whatever is showing. */
    private void paint() {
        if (bubble != null) {
            bubble.setContentDescription("Open the floating player. " + title);
            bubble.invalidate();
        }
        if (player != null) {
            nameView.setText(title);
            artistView.setText(artist);
            artistView.setVisibility(artist.isEmpty() ? View.GONE : View.VISIBLE);
            Bitmap b = big != null && bigUrl.equals(artUrl) ? big : art;
            if (b != null) cover.setImageBitmap(b);
            else cover.setImageResource(R.mipmap.ic_launcher);
            GradientDrawable g = new GradientDrawable();
            g.setCornerRadius(dp(24));
            g.setColor(mix(tint, 0xFF0B100D, .24f));
            g.setStroke(Math.max(1, dp(1)), mix(tint, 0xFF243029, .38f));
            player.setBackground(g);
            toggle.setImageResource(playing ? R.drawable.ic_cy_pause : R.drawable.ic_cy_play);
            toggle.setContentDescription(playing ? "Pause" : "Play");
            GradientDrawable o = new GradientDrawable();
            o.setShape(GradientDrawable.OVAL);
            o.setColor(tint);
            toggle.setBackground(new RippleDrawable(ColorStateList.valueOf(0x33000000), o, null));
            like.setImageResource(liked ? R.drawable.ic_cy_thumb_up_on : R.drawable.ic_cy_thumb_up);
            like.setColorFilter(liked ? tint : 0xFFEEF3EE);
            like.setContentDescription(liked ? "Remove like" : "Like");
            line.setVisibility(durMs > 0 ? View.VISIBLE : View.INVISIBLE);
            line.invalidate();
            loadBig();
        }
        main.removeCallbacks(tick);
        if (playing && durMs > 0) main.postDelayed(tick, 1000);
    }

    // ---------------------------------------------------------------- the screen

    /** A context that belongs to these windows, so sizes are right on the Fold's inner and outer screens. */
    private void screen() {
        if (wm != null) return;
        Context c = app;
        if (Build.VERSION.SDK_INT >= 30) {
            Display d = ((DisplayManager) app.getSystemService(Context.DISPLAY_SERVICE)).getDisplay(Display.DEFAULT_DISPLAY);
            c = app.createDisplayContext(d).createWindowContext(WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY, null);
        }
        wc = c;
        wm = (WindowManager) c.getSystemService(Context.WINDOW_SERVICE);
    }

    /** The part of the screen between the status bar and the navigation bar: positions are counted from its corner. */
    @SuppressWarnings("deprecation")
    private Point room() {
        if (Build.VERSION.SDK_INT >= 30) {
            WindowMetrics m = wm.getCurrentWindowMetrics();
            android.graphics.Insets i = m.getWindowInsets().getInsetsIgnoringVisibility(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            Rect b = m.getBounds();
            return new Point(b.width() - i.left - i.right, b.height() - i.top - i.bottom);
        }
        Point p = new Point();
        wm.getDefaultDisplay().getSize(p);
        return p;
    }

    private int dp(float v) {
        return Math.round(v * (wc == null ? app : wc).getResources().getDisplayMetrics().density);
    }

    @SuppressWarnings("deprecation")
    private WindowManager.LayoutParams params(int w, int h, int flags) {
        int type = Build.VERSION.SDK_INT >= 26 ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY : WindowManager.LayoutParams.TYPE_PHONE;
        WindowManager.LayoutParams p = new WindowManager.LayoutParams(w, h, type,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL | flags, PixelFormat.TRANSLUCENT);
        p.gravity = Gravity.TOP | Gravity.LEFT;
        // it must follow the finger, not glide after it
        if (Build.VERSION.SDK_INT >= 34) p.setCanPlayMoveAnimation(false);
        p.setTitle("Cyren floating player");
        return p;
    }

    /* one place for the closed and the open Fold (David, 22 Dec: upper left has to stay upper left): the side, and how far
       down the bubble's way from top to bottom it sits, 0 to 1 */
    private boolean right() {
        return prefs().getBoolean("floatRight", true);
    }

    private int top(Point r) {
        return Math.round(Math.max(0, Math.min(1, prefs().getFloat("floatDown", .32f))) * Math.max(0, r.y - dp(BOX)));
    }

    private SharedPreferences prefs() {
        return app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    // ---------------------------------------------------------------- the bubble

    private static final int BOX = 72;

    private void showBubble() {
        screen();
        Point r = room();
        int s = dp(BOX);
        bubble = new Bubble(wc);
        bubbleAt = params(s, s, 0);
        bubbleAt.x = right() ? r.x - s : 0;
        bubbleAt.y = top(r);
        wm.addView(bubble, bubbleAt);
        pop(bubble, .6f, s / 2f, s / 2f);
        main.removeCallbacks(seat);
        main.postDelayed(seat, 700);
        main.postDelayed(seat, 2500);
    }

    /* after a fold, Android gives the height of the new screen's bars a moment late: look again and put the bubble where it belongs */
    private final Runnable seat = new Runnable() {
        @Override
        public void run() {
            if (bubble == null || drop != null || slide != null && slide.isRunning()) return;
            Point r = room();
            int x = right() ? r.x - dp(BOX) : 0, y = top(r);
            if (x != bubbleAt.x || y != bubbleAt.y) moveTo(x, y);
        }
    };

    private void pop(View v, float from, float px, float py) {
        v.setPivotX(px);
        v.setPivotY(py);
        v.setScaleX(from);
        v.setScaleY(from);
        v.setAlpha(0);
        v.animate().scaleX(1).scaleY(1).alpha(1).setDuration(200).start();
    }

    private void putAway() {
        putAway = true;
        open = false;
        hide();
    }

    private void moveTo(int x, int y) {
        if (bubble == null) return;
        bubbleAt.x = x;
        bubbleAt.y = y;
        try {
            wm.updateViewLayout(bubble, bubbleAt);
        } catch (Throwable t) {
            // it has just gone
        }
    }

    private void showDrop() {
        if (drop != null) return;
        ImageView v = new ImageView(wc);
        v.setImageResource(R.drawable.ic_cy_x);
        v.setColorFilter(Color.WHITE);
        v.setScaleType(ImageView.ScaleType.CENTER);
        v.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        drop = v;
        hot(false);
        // the window is wider than the circle, which grows when the bubble is over it
        WindowManager.LayoutParams p = params(dp(80), dp(80), WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE);
        p.gravity = Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL;
        p.y = dp(32);
        wm.addView(v, p);
        pop(v, .6f, dp(40), dp(40));
    }

    private boolean isHot;

    private void hot(boolean h) {
        GradientDrawable g = new GradientDrawable();
        g.setShape(GradientDrawable.OVAL);
        g.setColor(h ? 0xFFD93A52 : 0xCC101411);
        g.setStroke(dp(1), 0x55FFFFFF);
        drop.setBackground(new android.graphics.drawable.InsetDrawable(g, dp(8)));
        isHot = h;
    }

    /** The bubble itself: the whole cover, and the line round its edge. */
    private final class Bubble extends View {
        private final Paint p = new Paint(Paint.ANTI_ALIAS_FLAG), pic = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
        private final int slop;
        /* the square's edge, from the middle of its top and clockwise, and the part of it the song has reached (David's pick, 22 Dec: the whole square cover) */
        private final Path edge = new Path(), played = new Path();
        private final PathMeasure around = new PathMeasure();
        private Bitmap shown;
        private float downX, downY;
        private int fromX, fromY;
        private boolean moved, down;
        private VelocityTracker speed;

        Bubble(Context c) {
            super(c);
            slop = ViewConfiguration.get(c).getScaledTouchSlop();
            setClickable(true);
            ViewCompat.addAccessibilityAction(this, "Put the bubble away", (v, a) -> {
                putAway();
                return true;
            });
            ViewCompat.addAccessibilityAction(this, "Move to the other side", (v, a) -> {
                settle(!right(), bubbleAt.y);
                return true;
            });
        }

        @Override
        protected void onSizeChanged(int w, int h, int ow, int oh) {
            float u = w / (float) BOX, a = w / 2f - 26.3f * u, z = w / 2f + 26.3f * u, q = 20 * u;
            edge.rewind();
            edge.moveTo(w / 2f, a);
            edge.arcTo(z - q, a, z, a + q, -90, 90, false);
            edge.arcTo(z - q, z - q, z, z, 0, 90, false);
            edge.arcTo(a, z - q, a + q, z, 90, 90, false);
            edge.arcTo(a, a, a + q, a + q, 180, 90, false);
            edge.close();
            around.setPath(edge, false);
            shown = null;
            // on the edge of the screen Android would take the drag for its Back gesture
            if (Build.VERSION.SDK_INT >= 29) setSystemGestureExclusionRects(Collections.singletonList(new Rect(0, 0, w, h)));
        }

        @Override
        protected void onDraw(Canvas c) {
            float m = getWidth() / 2f, u = getWidth() / (float) BOX;
            p.setStyle(Paint.Style.FILL);
            p.setColor(0xFF0B100D);
            p.setShadowLayer(4 * u, 0, 1.5f * u, 0x77000000);
            c.drawRoundRect(m - 28 * u, m - 28 * u, m + 28 * u, m + 28 * u, 11 * u, 11 * u, p);
            p.clearShadowLayer();
            if (art != null) {
                if (shown != art) {
                    shown = art;
                    BitmapShader s = new BitmapShader(art, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP);
                    float k = 48 * u / Math.min(art.getWidth(), art.getHeight());
                    Matrix x = new Matrix();
                    x.setScale(k, k);
                    x.postTranslate(m - art.getWidth() * k / 2, m - art.getHeight() * k / 2);
                    s.setLocalMatrix(x);
                    pic.setShader(s);
                }
                c.drawRoundRect(m - 24 * u, m - 24 * u, m + 24 * u, m + 24 * u, 8.6f * u, 8.6f * u, pic);
            } else {
                android.graphics.drawable.Drawable d = ContextCompat.getDrawable(getContext(), R.drawable.ic_cy_play);
                if (d != null) {
                    int h = Math.round(14 * u);
                    d.setTint(tint);
                    d.setBounds(Math.round(m) - h, Math.round(m) - h, Math.round(m) + h, Math.round(m) + h);
                    d.draw(c);
                }
            }
            p.setStyle(Paint.Style.STROKE);
            p.setStrokeWidth(2.6f * u);
            p.setStrokeCap(Paint.Cap.ROUND);
            p.setColor(0x33FFFFFF);
            c.drawPath(edge, p);
            float f = Math.min(1, part());
            if (f <= 0) return;
            p.setColor(tint);
            played.rewind();
            around.getSegment(0, around.getLength() * f, played, true);
            c.drawPath(played, p);
        }

        /* measured on the screen: the bubble's own corner moves along with the finger */
        private void track(MotionEvent e) {
            MotionEvent c = MotionEvent.obtain(e);
            c.setLocation(e.getRawX(), e.getRawY());
            speed.addMovement(c);
            c.recycle();
        }

        private void follow(MotionEvent e) {
            track(e);
            float dx = e.getRawX() - downX, dy = e.getRawY() - downY;
            if (!moved && Math.hypot(dx, dy) < slop) return;
            if (!moved) {
                moved = true;
                animate().scaleX(1).scaleY(1).setDuration(90).start();
                showDrop();
            }
            Point r = room();
            int s = getWidth(), x = Math.max(0, Math.min(r.x - s, Math.round(fromX + dx))), y = Math.max(0, Math.min(r.y - s, Math.round(fromY + dy)));
            boolean h = Math.hypot(x + s / 2f - r.x / 2f, y + s / 2f - (r.y - dp(72))) < dp(60);
            if (h != isHot) {
                hot(h);
                drop.animate().scaleX(h ? 1.2f : 1).scaleY(h ? 1.2f : 1).setDuration(120).start();
                if (h) performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP);
            }
            moveTo(x, y);
        }

        @Override
        public boolean performClick() {
            super.performClick();
            open = true;
            check();
            return true;
        }

        @Override
        public boolean onTouchEvent(MotionEvent e) {
            // taken off the screen in the middle of a drag (the phone locked)
            if (bubble != this) return true;
            switch (e.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    if (slide != null) slide.cancel();
                    down = true;
                    moved = false;
                    if (speed != null) speed.recycle();
                    speed = VelocityTracker.obtain();
                    track(e);
                    downX = e.getRawX();
                    downY = e.getRawY();
                    fromX = bubbleAt.x;
                    fromY = bubbleAt.y;
                    animate().scaleX(.94f).scaleY(.94f).setDuration(90).start();
                    return true;
                case MotionEvent.ACTION_MOVE:
                    if (down) follow(e);
                    return true;
                case MotionEvent.ACTION_UP:
                case MotionEvent.ACTION_CANCEL: {
                    if (!down) return true;
                    boolean up = e.getActionMasked() == MotionEvent.ACTION_UP;
                    // a quick drag can end far from the last point reported on the way
                    if (up) follow(e);
                    down = false;
                    animate().scaleX(1).scaleY(1).setDuration(90).start();
                    boolean x = isHot && moved && up;
                    CyFloat.this.drop(drop);
                    drop = null;
                    isHot = false;
                    speed.computeCurrentVelocity(1000);
                    // a flick carries on in its direction
                    float on = up ? speed.getXVelocity() * .15f : 0;
                    speed.recycle();
                    speed = null;
                    if (x) putAway();
                    else if (moved) settle(bubbleAt.x + getWidth() / 2f + on > room().x / 2f, bubbleAt.y);
                    else if (up) performClick();
                    return true;
                }
                default:
                    return true;
            }
        }
    }

    /** Slides to the nearest edge and remembers the place. */
    private void settle(boolean toRight, final int y) {
        Point r = room();
        prefs().edit().putBoolean("floatRight", toRight).putFloat("floatDown", y / (float) Math.max(1, r.y - dp(BOX))).apply();
        final int to = toRight ? r.x - dp(BOX) : 0;
        slide = ValueAnimator.ofInt(bubbleAt.x, to);
        slide.setDuration(220);
        slide.setInterpolator(new android.view.animation.DecelerateInterpolator());
        slide.addUpdateListener(a -> moveTo((Integer) a.getAnimatedValue(), y));
        slide.start();
    }

    // ---------------------------------------------------------------- the player

    private void shrink() {
        open = false;
        drop(player);
        player = null;
        line = null;
        cover = null;
        check();
    }

    private void showPlayer() {
        screen();
        if (slide != null) slide.end();
        Point r = room();
        int side = dp(264), pad = dp(14), in = side - 2 * pad;
        // on a short screen (a phone on its side) the cover gives way, never the buttons
        int text = Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, 44, wc.getResources().getDisplayMetrics()));
        int tall = Math.max(dp(56), Math.min(in, r.y - text - dp(150)));

        final LinearLayout box = new LinearLayout(wc) {
            @Override
            public boolean onTouchEvent(MotionEvent e) {
                if (e.getActionMasked() == MotionEvent.ACTION_OUTSIDE) {
                    shrink();
                    return true;
                }
                return super.onTouchEvent(e);
            }
        };
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(pad, pad, pad, dp(10));
        box.setClickable(true);
        box.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        ViewCompat.setAccessibilityPaneTitle(box, "Cyren floating player");

        cover = new ImageView(wc);
        cover.setScaleType(ImageView.ScaleType.CENTER_CROP);
        cover.setContentDescription("Open Cyren");
        cover.setOutlineProvider(new ViewOutlineProvider() {
            @Override
            public void getOutline(View v, Outline o) {
                o.setRoundRect(0, 0, v.getWidth(), v.getHeight(), dp(14));
            }
        });
        cover.setClipToOutline(true);
        cover.setOnClickListener(v -> openCyren());
        ViewCompat.addAccessibilityAction(cover, "Shrink to the bubble", (v, a) -> {
            shrink();
            return true;
        });
        box.addView(cover, new LinearLayout.LayoutParams(in, tall));

        nameView = text(17, 0xFFEEF3EE, true);
        LinearLayout.LayoutParams tp = new LinearLayout.LayoutParams(in, LinearLayout.LayoutParams.WRAP_CONTENT);
        tp.topMargin = dp(10);
        box.addView(nameView, tp);
        artistView = text(14, 0xFFD3DBD5, false);
        box.addView(artistView, new LinearLayout.LayoutParams(in, LinearLayout.LayoutParams.WRAP_CONTENT));

        line = new Line(wc);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(in, dp(4));
        lp.topMargin = dp(10);
        box.addView(line, lp);

        LinearLayout row = new LinearLayout(wc);
        row.setGravity(Gravity.CENTER_VERTICAL);
        // Dislike, Back, Play, Next, Like: always in this order, as on the player
        row.setLayoutDirection(View.LAYOUT_DIRECTION_LTR);
        button(row, R.drawable.ic_cy_thumb_down, "Dislike", "down");
        button(row, R.drawable.ic_cy_prev, "Back", "prev");
        toggle = button(row, R.drawable.ic_cy_pause, "Pause", "toggle");
        toggle.setLayoutParams(new LinearLayout.LayoutParams(dp(56), dp(56)));
        toggle.setColorFilter(0xFF08140D);
        button(row, R.drawable.ic_cy_next, "Next", "next");
        like = button(row, R.drawable.ic_cy_thumb_up, "Like", "like");
        LinearLayout.LayoutParams rp = new LinearLayout.LayoutParams(in, LinearLayout.LayoutParams.WRAP_CONTENT);
        rp.topMargin = dp(8);
        box.addView(row, rp);

        box.measure(View.MeasureSpec.makeMeasureSpec(side, View.MeasureSpec.EXACTLY), View.MeasureSpec.UNSPECIFIED);
        int h = box.getMeasuredHeight(), gap = dp(8), at = top(r);
        boolean right = right();
        WindowManager.LayoutParams p = params(side, WindowManager.LayoutParams.WRAP_CONTENT, WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH);
        p.x = right ? r.x - side - gap : gap;
        p.y = Math.max(0, Math.min(r.y - h - gap, at));
        drop(bubble);
        bubble = null;
        player = box;
        wm.addView(box, p);
        pop(box, .55f, right ? side - dp(30) : dp(30), Math.min(h, Math.max(0, at - p.y + dp(36))));
    }

    private TextView text(int sp, int color, boolean bold) {
        TextView t = new TextView(wc);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        t.setTextColor(color);
        t.setSingleLine(true);
        t.setEllipsize(TextUtils.TruncateAt.END);
        if (bold) t.setTypeface(Typeface.create("sans-serif", Typeface.BOLD));
        return t;
    }

    private ImageButton button(LinearLayout row, int icon, String label, final String cmd) {
        ImageButton b = new ImageButton(wc);
        b.setImageResource(icon);
        b.setColorFilter(0xFFEEF3EE);
        b.setContentDescription(label);
        b.setScaleType(ImageView.ScaleType.CENTER);
        b.setPadding(0, 0, 0, 0);
        b.setBackground(new RippleDrawable(ColorStateList.valueOf(0x44FFFFFF), null, null));
        b.setOnClickListener(v -> {
            v.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY);
            PlayService.tap(app, cmd);
        });
        row.addView(b, new LinearLayout.LayoutParams(0, dp(48), 1));
        return b;
    }

    /** The thin line under the names: how far the song is. */
    private final class Line extends View {
        private final Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);

        Line(Context c) {
            super(c);
            setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        }

        @Override
        protected void onDraw(Canvas c) {
            float h = getHeight(), w = getWidth(), f = part();
            p.setColor(0x2EFFFFFF);
            c.drawRoundRect(0, 0, w, h, h / 2, h / 2, p);
            p.setColor(tint);
            if (f > 0) c.drawRoundRect(0, 0, Math.max(h, w * f), h, h / 2, h / 2, p);
        }
    }

    private void openCyren() {
        try {
            Intent i = new Intent(app, MainActivity.class);
            i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            app.startActivity(i);
        } catch (Throwable t) {
            Log.w(TAG, "could not open Cyren: " + t);
        }
    }

    // ---------------------------------------------------------------- the cover and its color

    private void setArt(Bitmap b) {
        art = b;
        tint = b == null ? MINT : tintOf(b);
    }

    /** The bubble is happy with the small cover; the open player asks for a sharper copy of the same one. */
    private void loadBig() {
        final String url = artUrl;
        if (url.equals(bigUrl) || !url.startsWith("https://") || !url.contains("/300x300bb.")) return;
        bigUrl = url;
        big = null;
        new Thread(() -> {
            Bitmap b = null;
            HttpURLConnection c = null;
            try {
                c = (HttpURLConnection) new URL(url.replace("/300x300bb.", "/600x600bb.")).openConnection();
                c.setConnectTimeout(8000);
                c.setReadTimeout(8000);
                try (InputStream in = c.getInputStream()) {
                    b = BitmapFactory.decodeStream(in);
                }
            } catch (Throwable t) {
                // the small one stays
            } finally {
                if (c != null) c.disconnect();
            }
            final Bitmap got = b;
            main.post(() -> {
                if (got == null || !url.equals(bigUrl)) return;
                big = got;
                if (cover != null && url.equals(artUrl)) cover.setImageBitmap(got);
            });
        }, "cyphonic-float-art").start();
    }

    /** The cover's own color, softened and light enough for a dark button on it, as on the player. A gray cover gives mint. */
    private static int tintOf(Bitmap b) {
        try {
            Bitmap s = Bitmap.createScaledBitmap(b, 24, 24, true);
            float[] hsv = new float[3];
            double x = 0, y = 0, sat = 0, w = 0;
            for (int i = 0; i < 24 * 24; i++) {
                Color.colorToHSV(s.getPixel(i % 24, i / 24), hsv);
                // near-black and near-white dots have no color worth trusting
                if (hsv[2] < .2f || hsv[1] < .15f) continue;
                double k = hsv[1] * hsv[2], a = Math.toRadians(hsv[0]);
                x += Math.cos(a) * k;
                y += Math.sin(a) * k;
                sat += hsv[1] * k;
                w += k;
            }
            if (w < 6) return MINT;
            hsv[0] = (float) ((Math.toDegrees(Math.atan2(y, x)) + 360) % 360);
            hsv[1] = (float) Math.max(.3, Math.min(.5, sat / w));
            hsv[2] = .9f;
            return Color.HSVToColor(hsv);
        } catch (Throwable t) {
            return MINT;
        }
    }

    private static int mix(int a, int b, float k) {
        return Color.rgb(Math.round(Color.red(a) * k + Color.red(b) * (1 - k)), Math.round(Color.green(a) * k + Color.green(b) * (1 - k)),
            Math.round(Color.blue(a) * k + Color.blue(b) * (1 - k)));
    }
}
