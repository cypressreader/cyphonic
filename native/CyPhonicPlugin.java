package com.cyphonic.app;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.util.Locale;

/**
 * The few things the page cannot do by itself: update the app from its GitHub release (the same way CyPress does),
 * hand a song to Apple Music, share a playlist, and keep playing with the screen off.
 */
@CapacitorPlugin(name = "CyPhonic", permissions = @Permission(alias = "notify", strings = { "android.permission.POST_NOTIFICATIONS" }))
public class CyPhonicPlugin extends Plugin {

    private volatile long received = 0;
    private volatile long total = 0;
    private volatile boolean busy = false;

    private String authority() {
        return getContext().getPackageName() + ".fileprovider";
    }

    private File apkFile() {
        File dir = new File(getContext().getCacheDir(), "apk");
        if (!dir.exists()) dir.mkdirs();
        return new File(dir, "cyphonic-update.apk");
    }

    /** The running page, so the lock-screen and notification buttons can reach it. */
    private static volatile CyPhonicPlugin self;

    /** Dragging the bar on the notification or the lock screen: the page jumps to that many seconds into the song. */
    static void seek(final double secs) {
        final CyPhonicPlugin p = self;
        if (p == null || Double.isNaN(secs) || secs < 0) return;
        try {
            final android.webkit.WebView wv = p.getBridge().getWebView();
            wv.post(new Runnable() {
                @Override
                public void run() {
                    try {
                        wv.evaluateJavascript("window.cyMedia&&window.cyMedia('seek'," + String.format(Locale.US, "%.2f", secs) + ")", null);
                    } catch (Throwable t) {
                        // the page has gone
                    }
                }
            });
        } catch (Throwable t) {
            // nothing to move
        }
    }

    /** Passes a lock-screen or notification button press (play, pause, toggle, next, prev, like, down) to the page. False when no page is running. */
    static boolean media(final String cmd) {
        CyRing.touch();
        return tell("cyMedia", cmd, "");
    }

    /** The alarm: tells a running page to start the station ("wake"). False when no page is running. */
    static boolean launch(final String cmd) {
        final CyPhonicPlugin p = self;
        if (p == null) return false;
        try {
            final android.webkit.WebView wv = p.getBridge().getWebView();
            wv.post(() -> MainActivity.ask(cmd, null, wv));
            return true;
        } catch (Throwable t) {
            return false;
        }
    }

    /** The headphones came out or the speaker went away: the music pauses, but nobody has said the alarm may stop. */
    static void unplugged() {
        tell("cyMedia", CyRing.ringing ? "unplug" : "pause", "");
    }

    /** A station tapped on the widget. */
    static boolean station(final String sid) {
        return sid != null && sid.matches(CyWidget.SID) && tell("cyLaunch", "station", ",false,'" + sid + "'");
    }

    private static boolean tell(final String fn, final String cmd, final String more) {
        final CyPhonicPlugin p = self;
        if (p == null || cmd == null || !cmd.matches("[a-z]{2,10}")) return false;
        try {
            final android.webkit.WebView wv = p.getBridge().getWebView();
            wv.post(new Runnable() {
                @Override
                public void run() {
                    try {
                        wv.evaluateJavascript("window." + fn + "&&window." + fn + "('" + cmd + "'" + more + ")", null);
                    } catch (Throwable t) {
                        // the page has gone
                    }
                }
            });
            return true;
        } catch (Throwable t) {
            return false;
        }
    }

    @Override
    protected void handleOnDestroy() {
        if (self == this) {
            self = null;
            PlayService.sounding = false;
        }
        super.handleOnDestroy();
    }

    @Override
    public void load() {
        self = this;
        try {
            CyRing.volumeCheck(getContext());
        } catch (Throwable t) {
            // the volume stays as it is
        }
        // tidy up old downloads and shared files
        try {
            for (String sub : new String[]{"apk", "share"}) {
                File[] fs = new File(getContext().getCacheDir(), sub).listFiles();
                if (fs == null) continue;
                for (File f : fs) {
                    if (System.currentTimeMillis() - f.lastModified() > 2L * 24 * 3600 * 1000) f.delete();
                }
            }
        } catch (Exception e) {
            // ignore
        }
    }

    @PluginMethod
    public void backState(PluginCall call) {
        try {
            android.app.Activity a = getActivity();
            if (a instanceof MainActivity) ((MainActivity) a).pageBack(Boolean.TRUE.equals(call.getBoolean("open", true)));
        } catch (Exception e) {
            // the hook stays on
        }
        call.resolve();
    }

    /** A short buzz the hand can feel (a thumbs up). Uses the phone's own haptic setting; no permission needed. */
    @PluginMethod
    public void tick(PluginCall call) {
        try {
            getActivity().runOnUiThread(() -> {
                try {
                    getBridge().getWebView().performHapticFeedback(Build.VERSION.SDK_INT >= 30 ? android.view.HapticFeedbackConstants.CONFIRM : android.view.HapticFeedbackConstants.KEYBOARD_TAP);
                } catch (Exception e) {
                    // no buzz, no harm
                }
            });
        } catch (Exception e) {
            // no buzz, no harm
        }
        call.resolve();
    }

    /** The song a live radio station is playing now. Icecast and Shoutcast streams, when asked with "Icy-MetaData: 1",
        put a short note ("StreamTitle='Artist - Title';") into the sound every icy-metaint bytes. This reads up to the
        first note and hangs up (about 16 KB). A web page cannot ask for it, so the app does it here. https only. */
    @PluginMethod
    public void icy(final PluginCall call) {
        final String url = call.getString("url", "");
        new Thread(() -> {
            JSObject r = new JSObject();
            HttpURLConnection c = null;
            try {
                URI u = URI.create(url);
                if (!"https".equalsIgnoreCase(u.getScheme())) throw new Exception("https only");
                c = (HttpURLConnection) u.toURL().openConnection();
                c.setRequestProperty("Icy-MetaData", "1");
                c.setRequestProperty("User-Agent", "Cyren");
                c.setConnectTimeout(8000);
                c.setReadTimeout(8000);
                int every = c.getHeaderFieldInt("icy-metaint", 0);
                if (every > 0 && every <= 262144) {
                    InputStream in = c.getInputStream();
                    byte[] buf = new byte[8192];
                    // a note can be empty (the station has not said yet): up to three are read
                    for (int k = 0; k < 3 && !r.has("title"); k++) {
                    long left = every;
                    while (left > 0) {
                        int n = in.read(buf, 0, (int) Math.min(buf.length, left));
                        if (n < 0) break;
                        left -= n;
                    }
                    if (left > 0) break;
                    int len = in.read() * 16;
                    if (len > 0) {
                        byte[] m = new byte[len];
                        int got = 0;
                        while (got < len) {
                            int n = in.read(m, got, len - got);
                            if (n < 0) break;
                            got += n;
                        }
                        String note = new String(m, 0, got, java.nio.charset.StandardCharsets.UTF_8);
                        java.util.regex.Matcher x = java.util.regex.Pattern.compile("StreamTitle='(.*?)';").matcher(note);
                        if (x.find() && !x.group(1).trim().isEmpty()) r.put("title", x.group(1).trim());
                    } else if (len < 0) break;
                    }
                }
            } catch (Exception e) {
                // no note: the station shows its own name
            } finally {
                if (c != null) c.disconnect();
            }
            call.resolve(r);
        }).start();
    }

    /** Whether the phone is in power saving mode, so background work can wait. */
    @PluginMethod
    public void power(PluginCall call) {
        JSObject r = new JSObject();
        boolean saver = false;
        try {
            android.os.PowerManager pm = (android.os.PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
            saver = pm != null && pm.isPowerSaveMode();
        } catch (Exception e) {
            // unknown counts as not saving
        }
        r.put("saver", saver);
        // Android's Data Saver, and whether this connection is one that counts data
        boolean metered = false, data = false;
        try {
            android.net.ConnectivityManager cm = (android.net.ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            metered = cm != null && cm.isActiveNetworkMetered();
            data = metered && cm.getRestrictBackgroundStatus() == android.net.ConnectivityManager.RESTRICT_BACKGROUND_STATUS_ENABLED;
        } catch (Exception e) {
            // unknown counts as not saving
        }
        r.put("metered", metered);
        r.put("data", data);
        call.resolve(r);
    }

    /** The page reports play and pause, with the song, so the "now playing" notification can keep the app alive. */
    /** The look: dark or light. Sets the colors behind the page and the status bar icons, and says whether the phone is in dark mode. */
    @PluginMethod
    public void look(final PluginCall call) {
        final boolean light = Boolean.TRUE.equals(call.getBoolean("light", false));
        final android.app.Activity a = getActivity();
        JSObject r = new JSObject();
        try {
            int ui = getContext().getApplicationContext().getResources().getConfiguration().uiMode
                    & android.content.res.Configuration.UI_MODE_NIGHT_MASK;
            r.put("night", ui == android.content.res.Configuration.UI_MODE_NIGHT_YES);
        } catch (Throwable t) { }
        if (a != null) a.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try {
                    android.view.Window w = a.getWindow();
                    int c = light ? 0xFFFFFFFF : 0xFF121212;
                    // the page's own color, so nothing shows where the page ends and Android's bars begin
                    try {
                        c = android.graphics.Color.parseColor(call.getString("bg", "")) | 0xFF000000;
                    } catch (Throwable t) { }
                    w.getDecorView().setBackgroundColor(c);
                    getBridge().getWebView().setBackgroundColor(c);
                    androidx.core.view.WindowInsetsControllerCompat ic =
                            androidx.core.view.WindowCompat.getInsetsController(w, w.getDecorView());
                    ic.setAppearanceLightStatusBars(light);
                    ic.setAppearanceLightNavigationBars(light);
                } catch (Throwable t) { }
            }
        });
        call.resolve(r);
    }

    /** Car mode: the screen stays on while it is open. */
    @PluginMethod
    public void awake(final PluginCall call) {
        final boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        final android.app.Activity a = getActivity();
        if (a != null) a.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try {
                    if (on) a.getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    else a.getWindow().clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                } catch (Throwable t) { }
            }
        });
        call.resolve();
    }

    @PluginMethod
    public void playing(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        // "playing" tells a paused song from no song at all; older pages only sent "on", meaning the music is sounding
        boolean playing = Boolean.TRUE.equals(call.getBoolean("playing", on));
        // the music can really be heard (the wake-up alarm waits for this before it stays silent)
        PlayService.sounding = Boolean.TRUE.equals(call.getBoolean("snd", false));
        Double pos = call.getDouble("pos"), dur = call.getDouble("dur");
        PlayService.update(getContext(), on, playing, call.getString("title", ""), call.getString("artist", ""), call.getString("album", ""), call.getString("art", ""), call.getString("tile", ""), call.getString("station", ""), call.getString("why", ""), PlayService.sounding, Boolean.TRUE.equals(call.getBoolean("liked", false)),
            pos == null ? 0 : pos, dur == null ? 0 : dur);
        call.resolve();
    }

    /** The next song's cover, fetched while this one plays, so the change is instant on the lock screen and the widget too. */
    @PluginMethod
    public void nextArt(PluginCall call) {
        final String url = call.getString("art", "");
        getBridge().executeOnMainThread(() -> {
            if (url != null && CyArt.get(url) == null) CyArt.load(url, b -> {});
        });
        call.resolve();
    }

    /** The widget's row of stations: up to four of {id, name, art, tile}, and which one plays. quick: what holding Cyren's icon offers. */
    @PluginMethod
    public void widget(PluginCall call) {
        com.getcapacitor.JSArray l = call.getArray("list");
        com.getcapacitor.JSArray q = call.getArray("quick");
        CyWidget.stations(getContext(), l == null ? "[]" : l.toString(), q == null ? "[]" : q.toString(), call.getString("cur", ""));
        call.resolve();
    }

    /** Wake up to a station: sets (or clears) the daily alarm. Answers with when it rings next (ms, 0 when off). */
    @PluginMethod
    public void alarm(PluginCall call) {
        try {
            boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
            int h = call.getInt("h", 7), m = call.getInt("m", 0);
            JSObject r = new JSObject();
            r.put("at", CyAlarm.save(getContext(), on, h, m, call.getInt("days", 127), call.getInt("skip", 0), call.getInt("vol", 60), call.getString("name", "")));
            call.resolve(r);
        } catch (Throwable t) {
            call.reject("The alarm could not be set: " + t.getMessage());
        }
    }

    /** "Try it now": the alarm rings once in ten seconds. The alarm that was set stays as it is. */
    @PluginMethod
    public void alarmTry(PluginCall call) {
        try {
            JSObject r = new JSObject();
            r.put("at", CyAlarm.tryIt(getContext(), call.getString("name", ""), call.getInt("vol", 60)));
            call.resolve(r);
        } catch (Throwable t) {
            call.reject("The alarm could not be set: " + t.getMessage());
        }
    }

    /** Whether Cyren may show notifications ("ok") and whether Android has been asked before ("asked"). The alarm's Snooze and Stop
        buttons live on one; the music and its controls on the lock screen do not need it. "ask": Android asks, the first time.
        "on": Android asks again if it still will, otherwise its own page for Cyren's notifications opens. */
    @PluginMethod
    public void alerts(PluginCall call) {
        Context c = getContext();
        android.content.SharedPreferences sp = c.getSharedPreferences("cyphonic", Context.MODE_PRIVATE);
        boolean ok = notesOk(), can = Build.VERSION.SDK_INT >= 33 && getPermissionState("notify") != com.getcapacitor.PermissionState.GRANTED;
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false)), again = can && getPermissionState("notify") == com.getcapacitor.PermissionState.PROMPT_WITH_RATIONALE;
        if (!ok && can && ((Boolean.TRUE.equals(call.getBoolean("ask", false)) && !sp.getBoolean("askedNotify", false)) || (on && again))) {
            sp.edit().putBoolean("askedNotify", true).apply();
            requestPermissionForAlias("notify", call, "notifyDone");
            return;
        }
        if (!ok && on) {
            try {
                Intent i = Build.VERSION.SDK_INT >= 26 ? new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, c.getPackageName())
                    : new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + c.getPackageName()));
                c.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            } catch (Throwable t) {
                call.reject("Could not open the settings: " + t.getMessage());
                return;
            }
        }
        call.resolve(notes(sp));
    }

    @PermissionCallback
    private void notifyDone(PluginCall call) {
        call.resolve(notes(getContext().getSharedPreferences("cyphonic", Context.MODE_PRIVATE)));
    }

    private boolean notesOk() {
        return androidx.core.app.NotificationManagerCompat.from(getContext()).areNotificationsEnabled();
    }

    private JSObject notes(android.content.SharedPreferences sp) {
        JSObject r = new JSObject();
        r.put("ok", notesOk());
        r.put("asked", Build.VERSION.SDK_INT < 33 || sp.getBoolean("askedNotify", false));
        return r;
    }

    /** The alarm as Android has it: on or off, and when. */
    @PluginMethod
    public void alarmIs(PluginCall call) {
        android.content.SharedPreferences sp = CyAlarm.prefs(getContext());
        JSObject r = new JSObject();
        r.put("on", sp.getBoolean("wakeOn", false));
        r.put("h", sp.getInt("wakeH", 7));
        r.put("m", sp.getInt("wakeM", 0));
        r.put("days", sp.getInt("days", 127));
        r.put("vol", sp.getInt("vol", 60));
        call.resolve(r);
    }

    /** The person paused or stopped the station the alarm started: its chime must not come in for it. */
    @PluginMethod
    public void wakeOff(PluginCall call) {
        try {
            CyRing.stop(getContext());
        } catch (Throwable t) {
            // it was not ringing
        }
        call.resolve();
    }

    /** The alarm's buttons in the player. "left": how many snoozes there still are. With do "snooze": ten more minutes, the same as
        Snooze on the notification; "at" is when it rings again (0: no snooze left). The page pauses its own music. */
    @PluginMethod
    public void alarmAct(PluginCall call) {
        Context c = getContext();
        JSObject r = new JSObject();
        if ("snooze".equals(call.getString("do", ""))) {
            boolean ok = CyAlarm.snooze(c);
            if (ok) CyRing.stop(c);
            r.put("at", ok ? CyAlarm.prefs(c).getLong("snoozeAt", 0) : 0);
        }
        r.put("left", CyAlarm.snoozesLeft(c));
        call.resolve(r);
    }

    /** The floating player: whether it is turned on, and whether Android allows it. With "on" given, turns it on or off;
        with "ask", opens Android's "Display over other apps" page for Cyren ("info": Cyren's App info page). */
    @PluginMethod
    public void floating(PluginCall call) {
        Context c = getContext();
        Boolean on = call.getBoolean("on");
        if (on != null) CyFloat.turn(c, on);
        String ask = call.getString("ask", "");
        if (!"".equals(ask)) {
            Uri u = Uri.parse("package:" + c.getPackageName());
            String[] ways = "info".equals(ask) ? new String[]{Settings.ACTION_APPLICATION_DETAILS_SETTINGS}
                : new String[]{Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Settings.ACTION_APPLICATION_DETAILS_SETTINGS};
            for (String w : ways) {
                try {
                    c.startActivity(new Intent(w, u).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                    break;
                } catch (Throwable t) {
                    // this phone has no such page: the next one
                }
            }
        }
        JSObject r = new JSObject();
        r.put("on", CyFloat.on(c));
        r.put("ok", CyFloat.allowed(c));
        call.resolve(r);
    }

    /** What opened the app, once: "wake" (the alarm), "play" (the widget's Play button), or nothing. */
    @PluginMethod
    public void launchCmd(PluginCall call) {
        JSObject r = new JSObject();
        String c = MainActivity.takeCmd();
        r.put("cmd", c == null ? "" : c);
        String sh = MainActivity.takeShared();
        r.put("share", sh == null ? "" : sh);
        r.put("fold", MainActivity.fold);
        r.put("rise", CyRing.rising);
        String sid = MainActivity.takeSid();
        r.put("sid", sid == null ? "" : sid);
        call.resolve(r);
    }

    /** Opens a link outside the app: an Apple Music link opens the Apple Music app when it is installed, otherwise the browser. */
    @PluginMethod
    public void openUrl(PluginCall call) {
        String url = call.getString("url", "");
        if (url == null || !url.startsWith("https://")) {
            call.reject("bad address");
            return;
        }
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not open the link: " + e.getMessage());
        }
    }

    /**
     * Opens Android's own "Play on" list, where you choose a Bluetooth speaker, earbuds or the car.
     * Android 14 and later have one built in; Android 11 to 13 open it from the system; older phones get Bluetooth settings.
     * Answers how it opened: "switcher", "dialog" or "bluetooth".
     */
    @PluginMethod
    public void outputs(final PluginCall call) {
        final Context c = getContext();
        if (Build.VERSION.SDK_INT >= 34) {
            try {
                if (android.media.MediaRouter2.getInstance(c).showSystemOutputSwitcher()) {
                    call.resolve(how("switcher"));
                    return;
                }
            } catch (Throwable t) {
                // fall through to the older way
            }
        }
        if (Build.VERSION.SDK_INT >= 30) {
            try {
                Intent i = new Intent("com.android.systemui.action.LAUNCH_MEDIA_OUTPUT_DIALOG");
                i.setPackage("com.android.systemui");
                i.putExtra("package_name", c.getPackageName());
                c.sendBroadcast(i);
                call.resolve(how("dialog"));
                return;
            } catch (Throwable t) {
                // fall through to Bluetooth settings
            }
        }
        try {
            Intent i = new Intent(Settings.ACTION_BLUETOOTH_SETTINGS);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            c.startActivity(i);
            call.resolve(how("bluetooth"));
        } catch (Exception e) {
            call.reject("Could not open the speaker list: " + e.getMessage());
        }
    }

    private static JSObject how(String h) {
        JSObject o = new JSObject();
        o.put("how", h);
        return o;
    }

    // ---------------------------------------------------------------- updates

    @SuppressWarnings("deprecation")
    private static long codeOf(PackageInfo pi) {
        return Build.VERSION.SDK_INT >= 28 ? pi.getLongVersionCode() : (long) pi.versionCode;
    }

    @PluginMethod
    public void info(PluginCall call) {
        try {
            Context c = getContext();
            PackageInfo pi = c.getPackageManager().getPackageInfo(c.getPackageName(), 0);
            boolean can = Build.VERSION.SDK_INT < 26;
            if (!can) {
                try {
                    can = c.getPackageManager().canRequestPackageInstalls();
                } catch (SecurityException e) {
                    // no install permission in this build
                }
            }
            JSObject r = new JSObject();
            r.put("versionCode", codeOf(pi));
            r.put("versionName", pi.versionName);
            r.put("appId", c.getPackageName());
            r.put("canInstall", can);
            call.resolve(r);
        } catch (Exception e) {
            call.reject("info failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void progress(PluginCall call) {
        JSObject r = new JSObject();
        r.put("received", received);
        r.put("total", total);
        r.put("busy", busy);
        // the version on its way, and the version of a file that has already arrived whole (0: none, or not one that can be installed)
        r.put("code", getting);
        File f = apkFile();
        r.put("have", !busy && f.exists() && problemWithApk(getContext(), f) == null ? archiveCode(f) : 0);
        call.resolve(r);
    }

    private volatile int getting = 0;

    private long archiveCode(File f) {
        PackageInfo p = getContext().getPackageManager().getPackageArchiveInfo(f.getAbsolutePath(), 0);
        return p == null ? 0 : codeOf(p);
    }

    /** Hosts an update may be fetched from: GitHub itself and the two hosts it redirects release files to. */
    private static boolean allowedHost(String h) {
        if (h == null) return false;
        h = h.toLowerCase(Locale.ROOT);
        return h.equals("github.com") || h.equals("objects.githubusercontent.com") || h.equals("release-assets.githubusercontent.com");
    }

    /** https, no credentials, default port, one of the GitHub hosts. */
    private static boolean allowedUrl(String url) {
        try {
            URI u = URI.create(url);
            if (!"https".equalsIgnoreCase(u.getScheme())) return false;
            if (u.getUserInfo() != null) return false;
            if (u.getPort() != -1 && u.getPort() != 443) return false;
            return allowedHost(u.getHost());
        } catch (Throwable t) {
            return false;
        }
    }

    /** The address the page asks for must be a GitHub release file: https://github.com/OWNER/REPO/releases/download/TAG/FILE. */
    private static boolean allowedStart(String url) {
        try {
            if (!allowedUrl(url)) return false;
            URI u = URI.create(url);
            if (!"github.com".equalsIgnoreCase(u.getHost())) return false;
            String path = u.getPath();
            return path != null && path.contains("/releases/download/") && !path.contains("..");
        } catch (Throwable t) {
            return false;
        }
    }

    @PluginMethod
    public void download(final PluginCall call) {
        final String url = call.getString("url");
        if (url == null || !allowedStart(url)) {
            call.reject("Update address not allowed (only GitHub release files can be installed)");
            return;
        }
        if (busy) {
            call.reject("already downloading");
            return;
        }
        busy = true;
        getting = call.getInt("code", 0);
        received = 0;
        total = 0;
        new Thread(() -> {
            HttpURLConnection con = null;
            File out = apkFile();
            File part = new File(out.getPath() + ".part");
            boolean done = false;
            try {
                // Redirects are followed by hand so that every address on the way is checked, not just the first.
                String cur = url;
                int hops = 0;
                while (true) {
                    if (!allowedUrl(cur)) throw new Exception("address not allowed");
                    con = (HttpURLConnection) URI.create(cur).toURL().openConnection();
                    con.setConnectTimeout(15000);
                    con.setReadTimeout(30000);
                    con.setInstanceFollowRedirects(false);
                    con.setRequestProperty("User-Agent", "CyPhonic");
                    int code = con.getResponseCode();
                    if (code >= 300 && code < 400) {
                        if (++hops > 5) throw new Exception("too many redirects");
                        String loc = con.getHeaderField("Location");
                        con.disconnect();
                        con = null;
                        if (loc == null) throw new Exception("bad redirect");
                        cur = URI.create(cur).resolve(loc).toString();
                        continue;
                    }
                    if (code != 200) throw new Exception("HTTP " + code);
                    break;
                }
                total = con.getContentLength();
                try (InputStream in = con.getInputStream(); OutputStream os = new FileOutputStream(part)) {
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        os.write(buf, 0, n);
                        received += n;
                    }
                }
                if (total > 0 && received != total) throw new Exception("incomplete download");
                if (received < 100000) throw new Exception("file too small");
                if (out.exists()) out.delete();
                if (!part.renameTo(out)) throw new Exception("could not save the file");
                done = true;
                JSObject r = new JSObject();
                r.put("size", received);
                call.resolve(r);
            } catch (Exception e) {
                call.reject("Download failed: " + e.getMessage());
            } finally {
                busy = false;
                if (con != null) con.disconnect();
                if (!done) part.delete();
            }
        }).start();
    }

    @androidx.annotation.RequiresApi(28)
    private static Signature[] signersApi28(PackageInfo pi) {
        SigningInfo si = pi.signingInfo;
        if (si == null) return null;
        Signature[] s = si.hasMultipleSigners() ? si.getApkContentsSigners() : si.getSigningCertificateHistory();
        if (s == null || s.length == 0) s = si.getApkContentsSigners();
        return s;
    }

    @SuppressWarnings("deprecation")
    private static Signature[] signersOf(PackageInfo pi) {
        if (Build.VERSION.SDK_INT >= 28) return signersApi28(pi);
        return pi.signatures;
    }

    private static boolean overlap(Signature[] a, Signature[] b) {
        if (a == null || b == null) return false;
        for (Signature x : a) {
            for (Signature y : b) {
                if (x.equals(y)) return true;
            }
        }
        return false;
    }

    /** Returns null when the file is a newer build of this same app signed with the same key, otherwise a reason. */
    @SuppressWarnings("deprecation")
    private String problemWithApk(Context c, File f) {
        try {
            PackageManager pm = c.getPackageManager();
            int flags = Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
            PackageInfo theirs = pm.getPackageArchiveInfo(f.getAbsolutePath(), flags);
            if (theirs == null) return "UNREADABLE|The downloaded file could not be read as an app";
            if (!c.getPackageName().equals(theirs.packageName)) return "WRONG_APP|The downloaded file is not Cyren";
            PackageInfo mine = pm.getPackageInfo(c.getPackageName(), flags);
            if (codeOf(theirs) <= codeOf(mine)) return "NOT_NEWER|The downloaded file is not a newer version";
            Signature[] a = signersOf(mine);
            Signature[] b = signersOf(theirs);
            boolean have = a != null && a.length > 0 && b != null && b.length > 0;
            if (have) {
                if (!overlap(a, b)) return "BAD_SIGNATURE|The downloaded file is not signed by the same key as this app";
            } else if (Build.VERSION.SDK_INT >= 28) {
                return "UNVERIFIED|Could not check who signed the downloaded file";
            }
            return null;
        } catch (Throwable t) {
            return "UNVERIFIED|Could not check the downloaded file (" + t.getClass().getSimpleName() + ")";
        }
    }

    @PluginMethod
    public void install(PluginCall call) {
        try {
            Context c = getContext();
            File f = apkFile();
            if (!f.exists()) {
                call.reject("NO_FILE");
                return;
            }
            String problem = problemWithApk(c, f);
            if (problem != null) {
                f.delete();
                int bar = problem.indexOf('|');
                call.reject(bar > 0 ? problem.substring(bar + 1) : problem, bar > 0 ? problem.substring(0, bar) : "BAD_APK");
                return;
            }
            if (Build.VERSION.SDK_INT >= 26 && !c.getPackageManager().canRequestPackageInstalls()) {
                Intent s = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + c.getPackageName()));
                s.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                c.startActivity(s);
                call.reject("NEEDS_PERMISSION");
                return;
            }
            Uri uri = FileProvider.getUriForFile(c, authority(), f);
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(uri, "application/vnd.android.package-archive");
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            c.startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("Install failed: " + e.getMessage());
        }
    }

    // ---------------------------------------------------------------- sharing a playlist

    /* The weekly backup Cyren makes by itself: a file in the app's own private folder (no permission needed, nothing
       leaves the phone). The newest three are kept. */
    private File backupDir() {
        File dir = new File(getContext().getFilesDir(), "backups");
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    private File[] backups() {
        File[] l = backupDir().listFiles((d, n) -> n.startsWith("cyren-") && n.endsWith(".json"));
        if (l == null) return new File[0];
        java.util.Arrays.sort(l, (x, y) -> Long.compare(y.lastModified(), x.lastModified()));
        return l;
    }

    @PluginMethod
    public void keepBackup(PluginCall call) {
        try {
            String data = call.getString("data", "");
            if (data == null || data.length() < 20) {
                call.reject("Backup failed: nothing to save");
                return;
            }
            String day = new java.text.SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new java.util.Date());
            File tmp = new File(backupDir(), "cyren-" + day + ".tmp");
            try (FileOutputStream os = new FileOutputStream(tmp)) {
                os.write(data.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            }
            File f = new File(backupDir(), "cyren-" + day + ".json");
            if (f.exists()) f.delete();
            if (!tmp.renameTo(f)) {
                call.reject("Backup failed: could not finish the file");
                return;
            }
            File[] l = backups();
            for (int i = 3; i < l.length; i++) l[i].delete();
            JSObject r = new JSObject();
            r.put("n", Math.min(l.length, 3));
            call.resolve(r);
        } catch (Throwable e) {
            call.reject("Backup failed: " + e.getClass().getSimpleName() + ": " + e.getMessage());
        }
    }

    /* "Erase my Cyren data": the automatic backups go too. */
    @PluginMethod
    public void clearBackups(PluginCall call) {
        File[] l = backupDir().listFiles();
        if (l != null) for (File f : l) f.delete();
        call.resolve();
    }

    /* One of the automatic backups, the newest unless i says another: when it was made, and (unless peek is set) what is in it. all: when each was made; size: the largest one */
    @PluginMethod
    public void lastBackup(PluginCall call) {
        try {
            File[] l = backups();
            JSObject r = new JSObject();
            r.put("n", l.length);
            org.json.JSONArray all = new org.json.JSONArray();
            long big = 0;
            for (File f : l) { all.put(f.lastModified()); big = Math.max(big, f.length()); }
            r.put("all", all);
            r.put("size", big);
            Integer at = call.getInt("i", 0);
            int i = at == null || at < 0 || at >= l.length ? 0 : at;
            if (l.length > 0) {
                r.put("when", l[i].lastModified());
                if (!Boolean.TRUE.equals(call.getBoolean("peek", false))) {
                    byte[] b = new byte[(int) l[i].length()];
                    try (java.io.FileInputStream in = new java.io.FileInputStream(l[i])) {
                        int off = 0, n;
                        while (off < b.length && (n = in.read(b, off, b.length - off)) > 0) off += n;
                    }
                    r.put("data", new String(b, java.nio.charset.StandardCharsets.UTF_8));
                }
            }
            call.resolve(r);
        } catch (Throwable e) {
            call.reject("Backup failed: " + e.getClass().getSimpleName() + ": " + e.getMessage());
        }
    }

    @PluginMethod
    public void shareFile(PluginCall call) {
        try {
            String name = call.getString("name", "cyphonic-playlist.csv");
            String b64 = call.getString("data", "");
            String mime = call.getString("mime", "text/csv");
            if (b64 == null || b64.length() == 0) {
                call.reject("Share failed: no file data");
                return;
            }
            byte[] bytes = android.util.Base64.decode(b64, android.util.Base64.DEFAULT);
            File dir = new File(getContext().getCacheDir(), "share");
            if (!dir.exists()) dir.mkdirs();
            File f = new File(dir, name.replaceAll("[^A-Za-z0-9._-]", "_"));
            try (FileOutputStream os = new FileOutputStream(f)) {
                os.write(bytes);
            }
            Uri uri = FileProvider.getUriForFile(getContext(), authority(), f);
            Intent i = new Intent(Intent.ACTION_SEND);
            i.setType(mime);
            i.putExtra(Intent.EXTRA_STREAM, uri);
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent ch = Intent.createChooser(i, "Save or share");
            ch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(ch);
            call.resolve();
        } catch (Throwable e) {
            call.reject("Share failed: " + e.getClass().getSimpleName() + ": " + e.getMessage());
        }
    }

    @PluginMethod
    public void shareText(PluginCall call) {
        try {
            String title = call.getString("title", "");
            Intent i = new Intent(Intent.ACTION_SEND);
            i.setType("text/plain");
            if (title.length() > 0) i.putExtra(Intent.EXTRA_SUBJECT, title);
            i.putExtra(Intent.EXTRA_TEXT, call.getString("text", ""));
            Intent ch = Intent.createChooser(i, null);
            ch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(ch);
            call.resolve();
        } catch (Exception e) {
            call.reject("Share failed: " + e.getMessage());
        }
    }

}
