package com.cyphonic.app;

import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.webkit.ValueCallback;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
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
        return c;
    }

    /** Text shared to Cyren from another app (a song link, or "Artist - Title"): it starts a station. */
    private static volatile String shared = null;

    static String takeShared() {
        String s = shared;
        shared = null;
        return s;
    }

    private void readShare(Intent i, boolean running) {
        if (i == null || !Intent.ACTION_SEND.equals(i.getAction())) return;
        if ((i.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
        String t = i.getStringExtra(Intent.EXTRA_TEXT), sub = i.getStringExtra(Intent.EXTRA_SUBJECT);
        String all = ((sub == null ? "" : sub + "\n") + (t == null ? "" : t)).trim();
        i.setAction(Intent.ACTION_MAIN);
        if (all.isEmpty()) return;
        if (all.length() > 600) all = all.substring(0, 600);
        shared = all;
        if (!running) return;
        try {
            WebView wv = getBridge().getWebView();
            if (wv != null) wv.evaluateJavascript("window.cyShare&&window.cyShare(" + org.json.JSONObject.quote(takeShared()) + ")", null);
        } catch (Throwable e) {
            // the page asks for it when it starts
        }
    }

    /** The alarm or the widget opened Cyren. The wake-up alarm also lights the screen and shows over the lock screen. */
    private void readCmd(Intent i, boolean running) {
        // opened again from the recent apps list: the old alarm or tap is not a new request
        if (i != null && (i.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
        String cmd = i == null ? null : i.getStringExtra("cy_cmd");
        if (cmd == null || !cmd.matches("[a-z]{2,10}")) return;
        i.removeExtra("cy_cmd");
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
        launchCmd = cmd;
        if (!running) return;
        try {
            WebView wv = getBridge().getWebView();
            if (wv != null) wv.evaluateJavascript("window.cyLaunch&&window.cyLaunch(" + quote(takeCmd()) + ")", null);
        } catch (Throwable t) {
            // the page asks for it when it starts
        }
    }

    private static String quote(String s) {
        return s == null ? "null" : "'" + s + "'";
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
        tellAway(false);
    }

    @Override
    public void onStop() {
        super.onStop();
        tellAway(true);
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
