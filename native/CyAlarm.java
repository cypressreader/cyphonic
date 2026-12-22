package com.cyphonic.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.util.Log;
import java.util.Calendar;

/**
 * "Wake up to a station": one alarm a day at the time you chose. Android's alarm clock starts CyRing at that minute
 * (the clock icon shows in the status bar meanwhile) and the page starts the station, quietly at first. The alarm used to
 * open Cyren's screen directly; Android 14 and later refuse that for a closed app, so nothing at all happened.
 * The time lives in the phone's settings for Cyren too, so a restart of the phone sets the alarm again.
 */
public class CyAlarm extends BroadcastReceiver {

    private static final String TAG = "CyPhonic";
    private static final String PREFS = "cyphonic";

    /** Saves the alarm (on or off, hour, minute) and sets or clears it with Android. Returns when it rings next, 0 when off. */
    static long save(Context c, boolean on, int h, int m) {
        c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putBoolean("wakeOn", on).putInt("wakeH", h).putInt("wakeM", m).apply();
        return arm(c);
    }

    /** Sets the next alarm from what was saved. */
    static long arm(Context c) {
        SharedPreferences sp = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return 0;
        PendingIntent ring = ring(c);
        PendingIntent screen = open(c, "wake");
        am.cancel(ring);
        am.cancel(screen);
        if (!sp.getBoolean("wakeOn", false)) return 0;
        Calendar at = Calendar.getInstance();
        at.set(Calendar.HOUR_OF_DAY, Math.max(0, Math.min(23, sp.getInt("wakeH", 7))));
        at.set(Calendar.MINUTE, Math.max(0, Math.min(59, sp.getInt("wakeM", 0))));
        at.set(Calendar.SECOND, 0);
        at.set(Calendar.MILLISECOND, 0);
        if (at.getTimeInMillis() <= System.currentTimeMillis() + 5000) at.add(Calendar.DAY_OF_YEAR, 1);
        long t = at.getTimeInMillis();
        try {
            am.setAlarmClock(new AlarmManager.AlarmClockInfo(t, open(c, null)), ring);
        } catch (SecurityException e) {
            // no exact alarms allowed: a near-enough one is better than none
            Log.w(TAG, "exact alarm refused: " + e);
            if (Build.VERSION.SDK_INT >= 23) am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, t, ring);
            else am.set(AlarmManager.RTC_WAKEUP, t, ring);
        }
        // Android 13 and earlier still let an alarm open a screen: Cyren opens by itself there, as before
        if (Build.VERSION.SDK_INT < 34) {
            try {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, t, screen);
            } catch (SecurityException e) {
                Log.w(TAG, "screen alarm refused: " + e);
            }
        }
        return t;
    }

    /** Opens Cyren, with a command for the page ("wake", "play") or none. */
    static PendingIntent open(Context c, String cmd) {
        int code = cmd == null ? 40 : ("wake".equals(cmd) ? 41 : 42);
        return PendingIntent.getActivity(c, code, screen(c, cmd), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static Intent screen(Context c, String cmd) {
        Intent i = new Intent(c, MainActivity.class);
        i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (cmd != null) i.putExtra("cy_cmd", cmd);
        return i;
    }

    private static PendingIntent ring(Context c) {
        return PendingIntent.getBroadcast(c, 44, new Intent(c, CyReceiver.class).setAction(CyReceiver.RING), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** After the phone restarts or Cyren is updated, Android has forgotten the alarm: set it again. */
    @Override
    public void onReceive(Context c, Intent intent) {
        String a = intent == null ? null : intent.getAction();
        if (!Intent.ACTION_BOOT_COMPLETED.equals(a) && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(a)) return;
        try {
            arm(c);
        } catch (Throwable t) {
            Log.w(TAG, "alarm not set again: " + t);
        }
    }
}
