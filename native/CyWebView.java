package com.cyphonic.app;

import android.content.Context;
import android.util.AttributeSet;
import android.view.View;
import com.getcapacitor.CapacitorWebView;

/**
 * Capacitor's web view, kept "in sight" while CyPhonic plays in the background.
 * When the screen turns off or another app comes up, Android tells a web view it is out of sight, and the
 * browser inside it then pauses video: YouTube's player, which plays CyPhonic's full songs, is video.
 * A radio has to keep going, so that message is not passed on. MainActivity tells the page separately
 * (window.cyAway) so it can stop drawing while nobody is looking.
 */
public class CyWebView extends CapacitorWebView {

    public CyWebView(Context context, AttributeSet attrs) {
        super(context, attrs);
    }

    @Override
    protected void onWindowVisibilityChanged(int visibility) {
        if (visibility != View.GONE) super.onWindowVisibilityChanged(View.VISIBLE);
    }
}
