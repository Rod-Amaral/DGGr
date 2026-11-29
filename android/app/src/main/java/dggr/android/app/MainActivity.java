package dggr.android.app;

import android.content.pm.ApplicationInfo;
import android.os.Bundle;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(DggNativePlugin.class);
        super.onCreate(savedInstanceState);
        // Debug builds only: lets developers inspect the web view (chrome://inspect). Release builds stay closed.
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);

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
