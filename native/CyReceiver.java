package com.cyphonic.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;
import android.view.KeyEvent;

/**
 * Hears two things from Android while Cyren's own service is not running: the wake-up alarm going off, and Play pressed
 * on headphones or in the car after Android has put the paused music away. Android lets an app start a service for both.
 */
public class CyReceiver extends BroadcastReceiver {

    static final String RING = "com.cyphonic.app.RING";

    @Override
    public void onReceive(Context c, Intent intent) {
        String a = intent == null ? null : intent.getAction();
        try {
            if (RING.equals(a)) {
                // tomorrow's first, so nothing that goes wrong today can lose it
                CyAlarm.arm(c);
                CyRing.start(c);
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
