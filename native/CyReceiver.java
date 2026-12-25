package com.cyphonic.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;
import android.view.KeyEvent;

/**
 * Hears a few things from Android while Cyren's own service is not running: the wake-up alarm going off (and its snooze and volume), and Play pressed
 * on headphones or in the car after Android has put the paused music away. Android lets an app start a service for both the alarm and Play.
 */
public class CyReceiver extends BroadcastReceiver {

    static final String RING = "com.cyphonic.app.RING", NO_SNOOZE = "com.cyphonic.app.NO_SNOOZE", VOLUME = "com.cyphonic.app.VOLUME";

    @Override
    public void onReceive(Context c, Intent intent) {
        String a = intent == null ? null : intent.getAction();
        try {
            if (RING.equals(a)) {
                String kind = intent.getStringExtra("kind");
                if (kind == null) kind = CyAlarm.REAL;
                CyAlarm.rang(c, kind);
                CyRing.start(c, kind);
            } else if (NO_SNOOZE.equals(a)) {
                CyAlarm.noSnooze(c);
            } else if (VOLUME.equals(a)) {
                // an hour after the alarm: the music volume goes back to what it was
                CyRing.volumeBack(c);
            } else if (Intent.ACTION_MEDIA_BUTTON.equals(a)) {
                KeyEvent k = intent.getParcelableExtra(Intent.EXTRA_KEY_EVENT);
                if (k == null || k.getAction() != KeyEvent.ACTION_DOWN || k.getRepeatCount() > 0) return;
                int code = k.getKeyCode();
                String cmd = code == KeyEvent.KEYCODE_MEDIA_PLAY ? "play"
                    : code == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE || code == KeyEvent.KEYCODE_HEADSETHOOK ? "toggle"
                    : code == KeyEvent.KEYCODE_MEDIA_NEXT ? "next" : null;
                if (cmd != null) PlayService.send(c, cmd);
            }
        } catch (Throwable t) {
            Log.w("CyPhonic", "not handled: " + t);
        }
    }
}
