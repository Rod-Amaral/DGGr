package dggr.android.app;

import android.content.pm.ApplicationInfo;
import android.os.Bundle;
import android.os.SystemClock;
import android.util.Log;
import android.view.ViewGroup;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.PluginHandle;
import com.getcapacitor.WebViewListener;

public class MainActivity extends BridgeActivity {
    private static final String TAG = "DGGr";
    /** A renderer that dies again this soon after a recovery is crashing, not being reclaimed: give up. */
    private static final long RECOVERY_LOOP_MS = 10_000;
    /** When the page was last rebuilt after its renderer died (elapsed time, survives the recreate). */
    private static long lastRecoveryAt = 0;
    /** This activity is already being rebuilt for a dead renderer. */
    private boolean rebuilding = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // A restored activity (Android closed DGGr in the background, or the page
        // was rebuilt) gets the intent it was first opened with. If that was a
        // notification tap, it was handled back then: don't open that whisper or
        // mention again hours later.
        if (savedInstanceState != null && getIntent() != null) {
            getIntent().removeExtra(DggNativePlugin.EXTRA_KIND);
            getIntent().removeExtra(DggNativePlugin.EXTRA_NICK);
            getIntent().removeExtra(DggNativePlugin.EXTRA_REF);
        }
        registerPlugin(DggNativePlugin.class);
        super.onCreate(savedInstanceState);
        DggWebsiteLogin.clearAfterRestart();
        DggXPost.clearAfterRestart();
        // Debug builds only: lets developers inspect the web view (chrome://inspect). Release builds stay closed.
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);

        // Android reclaims the web view's renderer process when memory is short,
        // typically while DGGr sits in the background for a long time (the app
        // process itself may live on, e.g. with "Stay connected"). Capacitor
        // doesn't handle that, and an unhandled renderer death kills the whole app
        // or leaves a blank page. Rebuild the page instead: it restores settings
        // from durable storage and reconnects like a fresh start.
        if (getBridge() != null) {
            getBridge().addWebViewListener(new WebViewListener() {
                @Override
                public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                    // Once per activity: a replaced activity (and its web view) still
                    // hears about later renderer deaths, which isn't a crash loop.
                    if (rebuilding || isFinishing() || isDestroyed()) return true;
                    rebuilding = true;
                    Log.w(TAG, "web view renderer gone (crashed: " + detail.didCrash() + "), rebuilding the page");
                    long now = SystemClock.elapsedRealtime();
                    boolean looping = lastRecoveryAt != 0 && now - lastRecoveryAt < RECOVERY_LOOP_MS;
                    lastRecoveryAt = now;
                    PluginHandle plugin = getBridge().getPlugin("DggNative");
                    if (plugin != null && plugin.getInstance() instanceof DggNativePlugin) {
                        ((DggNativePlugin) plugin.getInstance()).pageGone();
                    }
                    // The dead web view can't be used again: take it out and destroy it now.
                    // recreate() keeps the window, so Capacitor's own cleanup may not run.
                    if (view.getParent() instanceof ViewGroup) ((ViewGroup) view.getParent()).removeView(view);
                    view.destroy();
                    if (looping) finish(); // keeps crashing: close rather than loop
                    else recreate(); // a fresh activity with a new web view and page
                    return true;
                }
            });
        }

        // Back closes the innermost open thing in the chat (a sheet, a menu, a
        // whisper conversation) before leaving the app: see src/android/back.ts.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (getBridge() == null || getBridge().getWebView() == null) {
                    leave();
                    return;
                }
                getBridge().getWebView().evaluateJavascript(
                        "(window.__dggBack && window.__dggBack()) ? 'handled' : 'no'",
                        value -> {
                            if (!"\"handled\"".equals(value)) leave();
                        });
            }

            private void leave() {
                setEnabled(false);
                getOnBackPressedDispatcher().onBackPressed();
                setEnabled(true);
            }
        });
    }
}
