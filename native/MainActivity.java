package com.cyphonic.app;

import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.webkit.ValueCallback;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.core.content.ContextCompat;
import androidx.window.java.layout.WindowInfoTrackerCallbackAdapter;
import androidx.window.layout.DisplayFeature;
import androidx.window.layout.FoldingFeature;
import androidx.window.layout.WindowInfoTracker;
import androidx.window.layout.WindowLayoutInfo;
import com.getcapacitor.BridgeActivity;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * CyPhonic's only screen: the web page in www/, edge to edge.
 * It lets the page handle the Back button first (window.cyBack) and lets it start the next song by itself.
 */
public class MainActivity extends BridgeActivity {

    private static final String TAG = "CyPhonic";
    private static final int NIGHT_SLATE = 0xFF121212;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private OnBackPressedCallback backCallback;
    private volatile boolean pageOpen = true;
    /** What the alarm or the widget asked for ("wake", "play"), until the page picks it up. */
    private static volatile String launchCmd = null;

    static String takeCmd() {
        String c = launchCmd;
        launchCmd = null;
        if ("wake".equals(c)) CyRing.told = SystemClock.elapsedRealtime();
        return c;
    }

    /** The alarm was stopped or snoozed before the page was ready for it: nothing starts after that. */
    static void drop(String cmd) {
        if (cmd.equals(launchCmd)) launchCmd = null;
    }

    private static volatile long handed = 0;

    /** A command for the page. wv: the page that is running, null when it is only starting and will ask for the command itself.
        One alarm arrives here twice (from the alarm, and from the screen Android opens for it) or three times (a tap on its
        notification): only the first one starts the music, unless that one came to nothing. */
    static void ask(String cmd, String sid, WebView wv) {
        long now = SystemClock.elapsedRealtime();
        if ("wake".equals(cmd) && CyRing.ringing) {
            if (CyRing.told > 0 && (PlayService.sounding || now - CyRing.told < 15000)) return;
            if (cmd.equals(launchCmd) && now - handed < 3000) return;
        }
        launchSid = sid;
        launchCmd = cmd;
        if (wv != null) hand(wv);
    }

    /** Gives the waiting command to the page, and lets go of it only when the page has answered. A page that is not up yet is asked again. */
    private static void hand(final WebView wv) {
        final String cmd = launchCmd;
        if (cmd == null) return;
        handed = SystemClock.elapsedRealtime();
        try {
            wv.evaluateJavascript("window.cyUp?(window.cyLaunch(" + quote(cmd) + "," + CyRing.rising + "," + quote(launchSid) + "),true):false", v -> {
                if (!cmd.equals(launchCmd)) return;
                if ("true".equals(v)) {
                    takeCmd();
                    takeSid();
                } else wv.postDelayed(() -> hand(wv), 1000);
            });
        } catch (Throwable t) {
            // the page asks for it when it starts
        }
    }

    /** The station a tap on the widget asked for (the page's own id for it), until the page picks it up. */
    private static volatile String launchSid = null;

    static String takeSid() {
        String s = launchSid;
        launchSid = null;
        return s;
    }

    /** Text shared to Cyren from another app (a song link, or "Artist - Title"): it starts a station. */
    private static volatile String shared = null;

    static String takeShared() {
        String s = shared;
        shared = null;
        return s;
    }

    /** 9.0: where the Fold's hinge is while it stands half-open like a laptop ({"top":..,"bottom":..} in page pixels), else "null". */
    static volatile String fold = "null";
    private WindowInfoTrackerCallbackAdapter foldTracker;
    private final androidx.core.util.Consumer<WindowLayoutInfo> foldListener = info -> {
        String v = "null";
        try {
            float d = getResources().getDisplayMetrics().density;
            for (DisplayFeature f : info.getDisplayFeatures()) {
                if (!(f instanceof FoldingFeature)) continue;
                FoldingFeature ff = (FoldingFeature) f;
                if (ff.getState() == FoldingFeature.State.HALF_OPENED && ff.getOrientation() == FoldingFeature.Orientation.HORIZONTAL) {
                    android.graphics.Rect b = ff.getBounds();
                    v = "{\"top\":" + Math.round(b.top / d) + ",\"bottom\":" + Math.round(b.bottom / d) + "}";
                }
            }
        } catch (Throwable t) {
            Log.w(TAG, "hinge: " + t);
        }
        if (v.equals(fold)) return;
        fold = v;
        try {
            WebView wv = getBridge().getWebView();
            if (wv != null) wv.evaluateJavascript("window.cyFold&&window.cyFold(" + fold + ")", null);
        } catch (Throwable t) {
            // the page asks for it when it starts (launchCmd)
        }
    };

    private void readShare(Intent i, boolean running) {
        if (i == null) return;
        boolean link = Intent.ACTION_VIEW.equals(i.getAction());
        if (!link && !Intent.ACTION_SEND.equals(i.getAction())) return;
        if ((i.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
        String t = link ? i.getDataString() : i.getStringExtra(Intent.EXTRA_TEXT), sub = link ? null : i.getStringExtra(Intent.EXTRA_SUBJECT);
        if (link) {
            // a link a friend sent, tapped in another app: only Cyren's own page, and only with something in it to open
            i.setData(null);
            if (t == null || !t.matches("https://cypressreader\\.com/Cyren/?#(lt|bl|st|pl)=[^\\s]+")) t = null;
        }
        String all = ((sub == null ? "" : sub + "\n") + (t == null ? "" : t)).trim();
        i.setAction(Intent.ACTION_MAIN);
        if (all.isEmpty()) return;
        // a link someone sent carries a whole playlist (500 songs are about 40,000 letters); anything else is a line or two
        int most = all.contains("cypressreader.com/Cyren/#") ? 100000 : 600;
        if (all.length() > most) all = all.substring(0, most);
        shared = all;
        if (!running) return;
        try {
            handShare(getBridge().getWebView());
        } catch (Throwable e) {
            // the page asks for it when it starts
        }
    }

    /** As with a command (hand): let go of only when the page has taken it. Capacitor calls onNewIntent while the app starts too, long before there is a page. */
    private static void handShare(final WebView wv) {
        final String s = shared;
        if (s == null || wv == null) return;
        wv.evaluateJavascript("window.cyUp?(window.cyShare(" + org.json.JSONObject.quote(s) + "),true):false", v -> {
            if (!s.equals(shared)) return;
            if ("true".equals(v)) shared = null;
            else wv.postDelayed(() -> handShare(wv), 1000);
        });
    }

    /** The alarm or the widget opened Cyren. The wake-up alarm also lights the screen and shows over the lock screen. */
    private void readCmd(Intent i, boolean running) {
        // opened again from the recent apps list: the old alarm or tap is not a new request
        if (i != null && (i.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
        String cmd = i == null ? null : i.getStringExtra("cy_cmd");
        if (cmd == null || !cmd.matches("[a-z]{2,10}")) return;
        i.removeExtra("cy_cmd");
        String sid = i.getStringExtra("cy_sid");
        if ("wake".equals(cmd)) {
            try {
                if (Build.VERSION.SDK_INT >= 27) {
                    setShowWhenLocked(true);
                    setTurnScreenOn(true);
                }
                CyAlarm.arm(this);
            } catch (Throwable t) {
                Log.w(TAG, "wake: " + t);
            }
        }
        WebView wv = null;
        try {
            if (running) wv = getBridge().getWebView();
        } catch (Throwable t) {
            // the page asks for it when it starts
        }
        ask(cmd, sid != null && sid.matches(CyWidget.SID) ? sid : null, wv);
    }

    private static String quote(String s) {
        return s == null ? "null" : "'" + s + "'";
    }

    /** Any touch or key while an alarm goes off: somebody is up. */
    @Override
    public void onUserInteraction() {
        super.onUserInteraction();
        CyRing.touch();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        readCmd(intent, true);
        readShare(intent, true);
    }

    /** The page says whether it has anything open for Back to close; when it has not, Android handles Back itself. */
    public void pageBack(final boolean open) {
        pageOpen = open;
        runOnUiThread(() -> {
            if (backCallback != null) backCallback.setEnabled(pageOpen);
        });
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(CyPhonicPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        getWindow().getDecorView().setBackgroundColor(NIGHT_SLATE);
        try {
            WebView web = getBridge().getWebView();
            web.setBackgroundColor(NIGHT_SLATE);
            // A radio moves on to the next song without a tap: Android's web view must allow sound that no tap started.
            web.getSettings().setMediaPlaybackRequiresUserGesture(false);
            web.setOverScrollMode(WebView.OVER_SCROLL_NEVER);
        } catch (Throwable t) {
            Log.w(TAG, "web view not set up: " + t);
        }
        try {
            backCallback = new OnBackPressedCallback(true) {
                @Override
                public void handleOnBackPressed() {
                    askPageThenGoBack();
                }
            };
            getOnBackPressedDispatcher().addCallback(this, backCallback);
        } catch (Throwable t) {
            Log.w(TAG, "back hook failed: " + t);
        }
        readCmd(getIntent(), false);
        // opened by its icon while the alarm's chime plays: the station starts, as from the alarm itself
        if (CyRing.ringing && launchCmd == null) launchCmd = "wake";
        readShare(getIntent(), false);
    }

    /** Tells the page when it goes out of sight and comes back: the web view itself always says it is in sight (see CyWebView). */
    private void tellAway(boolean away) {
        try {
            WebView wv = getBridge().getWebView();
            if (wv != null) wv.evaluateJavascript("window.cyAway&&window.cyAway(" + away + ")", null);
        } catch (Throwable t) {
            // no bridge yet
        }
    }

    @Override
    public void onStart() {
        super.onStart();
        try {
            // set again each time Cyren comes back on screen, in case Android has forgotten it
            CyAlarm.arm(this);
        } catch (Throwable t) {
            Log.w(TAG, "alarm not set again: " + t);
        }
        CyFloat.away(this, false);
        tellAway(false);
        try {
            if (foldTracker == null) foldTracker = new WindowInfoTrackerCallbackAdapter(WindowInfoTracker.getOrCreate(this));
            foldTracker.addWindowLayoutInfoListener(this, ContextCompat.getMainExecutor(this), foldListener);
        } catch (Throwable t) {
            Log.w(TAG, "no hinge reports: " + t);
        }
    }

    @Override
    public void onStop() {
        super.onStop();
        CyFloat.away(this, true);
        tellAway(true);
        try {
            if (foldTracker != null) foldTracker.removeWindowLayoutInfoListener(foldListener);
        } catch (Throwable t) {
            // nothing to remove
        }
        // shown over the lock screen only for the alarm itself
        if (Build.VERSION.SDK_INT >= 27) setShowWhenLocked(false);
    }

    /** Asks the page "window.cyBack()". True means the page closed something; otherwise Back does what it always does. */
    private void askPageThenGoBack() {
        WebView wv = null;
        try {
            wv = getBridge().getWebView();
        } catch (Throwable t) {
            // no bridge yet
        }
        if (wv == null) {
            defaultBack();
            return;
        }
        final AtomicBoolean answered = new AtomicBoolean(false);
        final Runnable watchdog = () -> {
            if (answered.compareAndSet(false, true)) defaultBack();
        };
        handler.postDelayed(watchdog, 1500);
        try {
            wv.evaluateJavascript("window.cyBack&&window.cyBack()", new ValueCallback<String>() {
                @Override
                public void onReceiveValue(String value) {
                    handler.removeCallbacks(watchdog);
                    if (!answered.compareAndSet(false, true)) return;
                    if ("true".equals(value)) return;
                    defaultBack();
                }
            });
        } catch (Throwable t) {
            handler.removeCallbacks(watchdog);
            if (answered.compareAndSet(false, true)) defaultBack();
        }
    }

    /** Leaves the app the gentle way: it goes to the background, so music that is playing keeps playing. */
    private void defaultBack() {
        try {
            moveTaskToBack(true);
        } catch (Throwable t) {
            finish();
        }
    }
}
