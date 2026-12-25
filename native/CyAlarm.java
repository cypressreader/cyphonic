package com.cyphonic.app;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.os.UserManager;
import android.util.Log;
import java.util.Calendar;

/**
 * "Wake up to a station": one alarm at the time you chose, on the days you chose. Android's alarm clock starts CyRing at that
 * minute (the clock icon shows in the status bar meanwhile) and the page starts the station, quietly at first. The alarm used to
 * open Cyren's screen directly; Android 14 and later refuse that for a closed app, so nothing at all happened.
 * What it needs is kept where Android can read it before the phone's first unlock, so a restart at night loses nothing.
 * Snooze, "Try it now" and an alarm missed while the phone was starting are single rings of their own: they never touch the real alarm.
 */
public class CyAlarm extends BroadcastReceiver {

    private static final String TAG = "CyPhonic";
    /** The kinds of ring: the alarm itself, and the three single ones. Each has its own place with Android (44 to 47). */
    static final String REAL = "", SNOOZE = "snooze", TRY = "try", LATE = "late";
    static final long SNOOZE_FOR = 10 * 60 * 1000L;
    static final int SNOOZES = 3;
    /** An alarm whose minute went by while the phone was off or starting still rings when this little time has passed. */
    private static final long MISSED = 30 * 60 * 1000L;
    private static final int SNOOZE_NOTE = 10;

    /** The alarm's settings, readable before the first unlock. Alarms set before 10.2 are brought over once. */
    static SharedPreferences prefs(Context c) {
        SharedPreferences sp = c.createDeviceProtectedStorageContext().getSharedPreferences("cyalarm", Context.MODE_PRIVATE);
        if (!sp.contains("wakeOn") && !locked(c)) {
            SharedPreferences old = c.getSharedPreferences("cyphonic", Context.MODE_PRIVATE);
            sp.edit().putBoolean("wakeOn", old.getBoolean("wakeOn", false)).putInt("wakeH", old.getInt("wakeH", 7)).putInt("wakeM", old.getInt("wakeM", 0)).commit();
        }
        return sp;
    }

    /** True from a restart until the phone is unlocked for the first time: Cyren itself cannot open yet. */
    static boolean locked(Context c) {
        UserManager um = (UserManager) c.getSystemService(Context.USER_SERVICE);
        return um != null && !um.isUserUnlocked();
    }

    /** Saves the alarm and sets or clears it with Android. days: one bit a day, Sunday first. skip: the one day to leave out, as 20261231, 0 for none.
        Returns when it rings next, 0 when off. */
    static long save(Context c, boolean on, int h, int m, int days, int skip, int vol, String name) {
        SharedPreferences.Editor e = prefs(c).edit().putBoolean("wakeOn", on).putInt("wakeH", h).putInt("wakeM", m)
            .putInt("days", days).putInt("skip", skip).putInt("vol", vol).putString("name", name);
        if (!on) e.remove("snoozeAt").remove("snoozeN");
        e.commit();
        return arm(c, System.currentTimeMillis());
    }

    /** The first moment after "after" at this time on one of these days. Counted on the phone's own calendar, so 7:00 stays 7:00
        through a change of clocks or of time zone. */
    static long next(long after, int h, int m, int days, int skip) {
        if ((days & 127) == 0) days = 127;
        for (int i = 0; i < 15; i++) {
            Calendar at = Calendar.getInstance();
            at.setTimeInMillis(after);
            at.set(Calendar.HOUR_OF_DAY, 12);
            at.add(Calendar.DAY_OF_YEAR, i);
            int day = at.get(Calendar.YEAR) * 10000 + (at.get(Calendar.MONTH) + 1) * 100 + at.get(Calendar.DAY_OF_MONTH);
            if ((days >> (at.get(Calendar.DAY_OF_WEEK) - 1) & 1) == 0 || day == skip) continue;
            at.set(Calendar.HOUR_OF_DAY, Math.max(0, Math.min(23, h)));
            at.set(Calendar.MINUTE, Math.max(0, Math.min(59, m)));
            at.set(Calendar.SECOND, 0);
            at.set(Calendar.MILLISECOND, 0);
            if (at.getTimeInMillis() > after) return at.getTimeInMillis();
        }
        return 0;
    }

    static long arm(Context c) {
        return arm(c, System.currentTimeMillis());
    }

    /** Sets the next alarm from what was saved, and a snooze that is still to come. */
    static synchronized long arm(Context c, long after) {
        SharedPreferences sp = prefs(c);
        long now = System.currentTimeMillis(), nap = sp.getLong("snoozeAt", 0);
        if (nap > now) {
            set(c, nap, SNOOZE);
            snoozeNote(c, nap);
        } else {
            cancel(c, SNOOZE);
            snoozeNote(c, 0);
        }
        long t = sp.getBoolean("wakeOn", false) ? next(after, sp.getInt("wakeH", 7), sp.getInt("wakeM", 0), sp.getInt("days", 127), sp.getInt("skip", 0)) : 0;
        if (t > 0) set(c, t, REAL);
        else cancel(c, REAL);
        sp.edit().putLong("due", t).commit();
        return t;
    }

    /** The alarm is going off: the next one is set first, so nothing that goes wrong today can lose it. */
    static void rang(Context c, String kind) {
        SharedPreferences sp = prefs(c);
        if (SNOOZE.equals(kind)) sp.edit().remove("snoozeAt").commit();
        else if (TRY.equals(kind) && sp.getLong("snoozeAt", 0) > 0) Log.i(TAG, "a snooze waits: the trial leaves it alone");
        else sp.edit().remove("snoozeAt").remove("snoozeN").commit();
        arm(c, REAL.equals(kind) ? Math.max(System.currentTimeMillis(), sp.getLong("due", 0)) : System.currentTimeMillis());
    }

    /** Ten more minutes, three times at most. The count is saved, so a restart does not lose it. */
    static boolean snooze(Context c) {
        SharedPreferences sp = prefs(c);
        int n = sp.getInt("snoozeN", 0);
        if (n >= SNOOZES) return false;
        sp.edit().putInt("snoozeN", n + 1).putLong("snoozeAt", System.currentTimeMillis() + SNOOZE_FOR).commit();
        arm(c);
        return true;
    }

    static int snoozesLeft(Context c) {
        return Math.max(0, SNOOZES - prefs(c).getInt("snoozeN", 0));
    }

    static void noSnooze(Context c) {
        prefs(c).edit().remove("snoozeAt").remove("snoozeN").commit();
        arm(c);
    }

    /** "Try it now": the same ring in ten seconds. The real alarm stays as it is. */
    static long tryIt(Context c, String name, int vol) {
        prefs(c).edit().putString("tryName", name).putInt("tryVol", vol).commit();
        long t = System.currentTimeMillis() + 10 * 1000L;
        set(c, t, TRY);
        return t;
    }

    private static void set(Context c, long t, String kind) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        PendingIntent ring = ring(c, kind);
        try {
            am.setAlarmClock(new AlarmManager.AlarmClockInfo(t, open(c, null)), ring);
        } catch (SecurityException e) {
            // no exact alarms allowed: a near-enough one is better than none
            Log.w(TAG, "exact alarm refused: " + e);
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, t, ring);
        }
        // Android 13 and earlier still let an alarm open a screen: Cyren opens by itself there, as before
        if (Build.VERSION.SDK_INT < 34) {
            try {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, t, opens(c, kind));
            } catch (SecurityException e) {
                Log.w(TAG, "screen alarm refused: " + e);
            }
        }
    }

    private static void cancel(Context c, String kind) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        am.cancel(ring(c, kind));
        am.cancel(opens(c, kind));
    }

    private static int code(String kind) {
        return SNOOZE.equals(kind) ? 1 : TRY.equals(kind) ? 2 : LATE.equals(kind) ? 3 : 0;
    }

    /** The screen an alarm opens on Android 13 and earlier. The real alarm keeps the one it always had. */
    private static PendingIntent opens(Context c, String kind) {
        int k = code(kind);
        return k == 0 ? open(c, "wake") : PendingIntent.getActivity(c, 48 + k, screen(c, "wake"), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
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

    private static PendingIntent ring(Context c, String kind) {
        int k = code(kind);
        return PendingIntent.getBroadcast(c, k == 0 ? 44 : 52 + k, new Intent(c, CyReceiver.class).setAction(CyReceiver.RING).putExtra("kind", kind), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static String clock(Context c, long t) {
        return android.text.format.DateFormat.getTimeFormat(c).format(new java.util.Date(t));
    }

    /** While it is snoozed, a quiet note says until when and can call it off. at: 0 takes it away. */
    private static void snoozeNote(Context c, long at) {
        try {
            NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            if (at <= 0) {
                nm.cancel(SNOOZE_NOTE);
                return;
            }
            if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel("cyphonic_snooze") == null) {
                NotificationChannel ch = new NotificationChannel("cyphonic_snooze", "Snoozed alarm", NotificationManager.IMPORTANCE_LOW);
                ch.setShowBadge(false);
                nm.createNotificationChannel(ch);
            }
            PendingIntent off = PendingIntent.getBroadcast(c, 56, new Intent(c, CyReceiver.class).setAction(CyReceiver.NO_SNOOZE), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(c, "cyphonic_snooze") : new Notification.Builder(c);
            b.setSmallIcon(R.drawable.ic_stat_cyphonic)
                .setContentTitle("Snoozing until " + clock(c, at))
                .setOngoing(true)
                .setShowWhen(false)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setColor(0xFF00B86B)
                .addAction(new Notification.Action.Builder(Icon.createWithResource(c, R.drawable.ic_cy_x), "Stop", off).build());
            nm.notify(SNOOZE_NOTE, b.build());
        } catch (Throwable t) {
            Log.w(TAG, "no snooze note: " + t);
        }
    }

    /** After the phone restarts, Cyren is updated, or the clock or time zone changes, the alarm is set again for the same time on the wall. */
    @Override
    public void onReceive(Context c, Intent intent) {
        String a = intent == null ? null : intent.getAction();
        boolean boot = Intent.ACTION_BOOT_COMPLETED.equals(a) || Intent.ACTION_LOCKED_BOOT_COMPLETED.equals(a), clock = Intent.ACTION_TIME_CHANGED.equals(a);
        if (!boot && !clock && !Intent.ACTION_TIMEZONE_CHANGED.equals(a) && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(a)) return;
        try {
            SharedPreferences sp = prefs(c);
            long now = System.currentTimeMillis(), due = sp.getLong("due", 0), nap = sp.getLong("snoozeAt", 0), ago = Math.min(due > 0 && due <= now ? now - due : MISSED, nap > 0 && nap <= now ? now - nap : MISSED);
            // its minute went by while the phone was starting (or the clock was being set right just then): it rings in a few seconds.
            // Android does not let a restart start the ring itself. "due" moves on in arm(), so the second restart message finds nothing to do
            if (nap > 0 && nap <= now) sp.edit().remove("snoozeAt").commit();
            if (ago < (boot ? MISSED : clock ? 60 * 1000L : 0)) set(c, now + 5000, LATE);
            arm(c);
        } catch (Throwable t) {
            Log.w(TAG, "alarm not set again: " + t);
        }
    }
}
