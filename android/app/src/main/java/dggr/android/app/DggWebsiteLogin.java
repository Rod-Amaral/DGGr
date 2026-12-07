package dggr.android.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.appcompat.app.AppCompatDialog;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.webkit.Profile;
import androidx.webkit.ProfileStore;
import androidx.webkit.WebStorageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONException;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Collections;
import java.util.Arrays;
import java.util.HashSet;

import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.OkHttpClient;
import okhttp3.Response;

/** A temporary browser for the site's own sign-in, separate from the Capacitor chat page. */
final class DggWebsiteLogin {
    private static final String PROFILE = "dggr-website-login";
    private static final String UNAVAILABLE = "In-app sign-in needs an updated Android System WebView. You can use another sign-in method below.";
    private static final String CHECK_FAILED = "Destiny.gg didn’t verify this session. Try again or use another sign-in method.";
    private static final String PAGE_BLOCKED = "This page can’t open inside DGGr. Choose another sign-in method.";
    // Like desktop, start with Remember me checked on destiny.gg's own login page.
    private static final String REMEMBER_ME = "for (const box of document.querySelectorAll("
            + "'input[type=checkbox][name=rememberme]')) {"
            + "if (!box.checked) { box.checked = true; box.dispatchEvent(new Event('input',{bubbles:true}));"
            + "box.dispatchEvent(new Event('change',{bubbles:true})); }}";

    // The DGG login form posts the provider to /login. Intercept it in the first-party document,
    // before DGG creates OAuth state tied to the isolated WebView's cookies.
    private static final String GOOGLE_FORM = """
            addEventListener('submit', event => {
              const form = event.target;
              if (!(form instanceof HTMLFormElement) || form.method.toLowerCase() !== 'post') return;
              const target = new URL(form.action);
              if (target.origin !== location.origin || !['/login','/login/'].includes(target.pathname)) return;
              const button = event.submitter;
              if (!(button?.name === 'authProvider' && button.value === 'google') &&
                  !new FormData(form).getAll('authProvider').includes('google')) return;
              event.preventDefault();
              event.stopImmediatePropagation();
              location.assign('%s');
            }, true);
            """.replace("%s", DggWebsiteSession.GOOGLE_HANDOFF);

    // All profile and dialog operations run on the UI thread. A replacement activity
    // must wait for the old login browser's asynchronous cleanup to finish.
    private static boolean prepared;
    private static boolean inUse;

    static void clearAfterRestart() {
        if (prepared || !WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) return;
        try {
            ProfileStore.getInstance().deleteProfile(PROFILE);
            prepared = true;
        } catch (IllegalStateException ignored) {
            // If cleanup cannot be confirmed, don't use this profile to sign in.
        }
    }

    interface Result {
        void finish(DggWebsiteSession session, String error, boolean browserLogin);
    }

    private final Activity activity;
    private final OkHttpClient client;
    private final Result result;
    private AppCompatDialog dialog;
    private LinearLayout content;
    private TextView site;
    private WebView web;
    private Profile profile;
    private Call verification;
    private boolean finished;
    private boolean browserLogin;
    private DggWebsiteSession pendingSession;

    DggWebsiteLogin(Activity activity, OkHttpClient client, Result result) {
        this.activity = activity;
        this.client = client;
        this.result = result;
    }

    @SuppressLint("SetJavaScriptEnabled") // The provider pages need JavaScript; this view has no native bridge.
    void start() {
        clearAfterRestart();
        if (!prepared || !WebViewFeature.isFeatureSupported(WebViewFeature.DELETE_BROWSING_DATA)
                || !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            result.finish(null, UNAVAILABLE, false);
            return;
        }
        if (inUse) {
            result.finish(null, "Wait for the previous sign-in to close and try again.", false);
            return;
        }
        inUse = true;
        try {
            profile = ProfileStore.getInstance().getOrCreateProfile(PROFILE);
            web = new WebView(activity);
            WebViewCompat.setProfile(web, PROFILE);
            WebViewCompat.addDocumentStartJavaScript(web, GOOGLE_FORM, new HashSet<>(Arrays.asList("https://www.destiny.gg", "https://destiny.gg")));
            WebSettings settings = web.getSettings();
            settings.setJavaScriptEnabled(true);
            settings.setDomStorageEnabled(true);
            settings.setAllowFileAccess(false);
            settings.setAllowContentAccess(false);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
            // Use the stock WebView identity. Some providers can refuse sign-in inside apps.
            profile.getCookieManager().setAcceptThirdPartyCookies(web, true);
            web.setWebViewClient(new WebViewClient() {
                @Override
                public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                    String url = request.getUrl().toString();
                    if (DggWebsiteSession.googleLogin(url)) {
                        handoffGoogle();
                        return true;
                    }
                    if (!request.isForMainFrame() || DggWebsiteSession.loginHost(url) != null) return false;
                    finish(null, PAGE_BLOCKED);
                    return true;
                }

                @Override
                public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                    // Form POSTs don't go through shouldOverrideUrlLoading.
                    String url = request.getUrl().toString();
                    if (DggWebsiteSession.googleLogin(url)) {
                        if (request.isForMainFrame()) activity.runOnUiThread(DggWebsiteLogin.this::handoffGoogle);
                    } else {
                        if (!request.isForMainFrame() || DggWebsiteSession.loginHost(url) != null) return null;
                        activity.runOnUiThread(() -> finish(null, PAGE_BLOCKED));
                    }
                    return new WebResourceResponse("text/plain", "UTF-8", 403, "Blocked",
                            Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
                }

                @Override
                public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) {
                    if (finished) return;
                    if (DggWebsiteSession.googleLogin(url)) {
                        handoffGoogle();
                        return;
                    }
                    String host = DggWebsiteSession.loginHost(url);
                    if (host == null) {
                        finish(null, PAGE_BLOCKED);
                        return;
                    }
                    site.setText(host);
                }

                @Override
                public void onPageFinished(WebView view, String url) {
                    if (finished || !url.equals(view.getUrl())) return;
                    if (DggWebsiteSession.isDestinyPage(url, "/login")) view.evaluateJavascript(REMEMBER_ME, null);
                    if (DggWebsiteSession.isDestinyPage(url, "/profile")) verify();
                }

                @Override
                public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                    if (request.isForMainFrame()) finish(null, "Couldn’t load the sign-in page. Try again or use another sign-in method.");
                }

                @Override
                public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                    finish(null, "The sign-in page closed. Try again or use another sign-in method.");
                    return true;
                }
            });
            showDialog();
            web.loadUrl(DggWebsiteSession.LOGIN_URL);
        } catch (RuntimeException e) {
            finish(null, "Couldn’t open in-app sign-in. Use another sign-in method.");
        }
    }

    private void showDialog() {
        dialog = new AppCompatDialog(activity, R.style.AppTheme_NoActionBar);
        dialog.setOnDismissListener(ignored -> {
            if (!finished) cancel();
        });
        content = new LinearLayout(activity);
        content.setOrientation(LinearLayout.VERTICAL);
        LinearLayout toolbar = new LinearLayout(activity);
        Button close = new Button(activity);
        close.setText("Close sign-in");
        close.setOnClickListener(v -> cancel());
        site = new TextView(activity);
        site.setText("Sign in to destiny.gg");
        toolbar.addView(close);
        toolbar.addView(site);
        content.addView(toolbar);
        content.addView(web, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        ViewCompat.setOnApplyWindowInsetsListener(content, (view, insets) -> {
            Insets padding = insets.getInsets(WindowInsetsCompat.Type.systemBars()
                    | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
            view.setPadding(padding.left, padding.top, padding.right, padding.bottom);
            return insets;
        });
        dialog.setContentView(content);
        Window window = dialog.getWindow();
        window.setTitle("DGGr website sign-in");
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        WindowCompat.setDecorFitsSystemWindows(window, false);
        dialog.show();
        window.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
        ViewCompat.requestApplyInsets(content);
    }

    private void verify() {
        if (verification != null) return;
        CookieManager cookies = profile.getCookieManager();
        DggWebsiteSession session = DggWebsiteSession.fromCookies(cookies.getCookie(DggWebsiteSession.ORIGIN));
        if (session == null) {
            finish(null, CHECK_FAILED);
            return;
        }
        site.setText("Checking your destiny.gg session…");
        // Use the proposed session alone, and never forward its Cookie header to a redirect.
        verification = client.newBuilder().followRedirects(false).build().newCall(session.verificationRequest());
        verification.enqueue(new Callback() {
            @Override
            public void onFailure(@NonNull Call call, @NonNull IOException e) {
                activity.runOnUiThread(() -> finish(null, CHECK_FAILED));
            }

            @Override
            public void onResponse(@NonNull Call call, @NonNull Response response) {
                DggWebsiteSession checked;
                try (Response closeable = response) {
                    checked = session.verified(closeable);
                } catch (IOException | JSONException e) {
                    checked = null;
                }
                DggWebsiteSession verified = checked;
                activity.runOnUiThread(() -> finish(verified, verified == null ? CHECK_FAILED : null));
            }
        });
    }

    private void handoffGoogle() {
        if (finished) return;
        browserLogin = true;
        finish(null, null);
    }

    void cancel() {
        browserLogin = false;
        // Logout or activity teardown can race with the cleanup after verification.
        pendingSession = null;
        finish(null, null);
    }

    private void finish(DggWebsiteSession session, String error) {
        if (finished) return;
        finished = true;
        pendingSession = session;
        if (verification != null) verification.cancel();
        // Destroy the page before deletion so its scripts cannot write data back.
        if (web != null) {
            if (web.getParent() instanceof ViewGroup) ((ViewGroup) web.getParent()).removeView(web);
            web.destroy();
        }
        if (dialog != null) {
            // Keep the chat sheet covered until there is an outcome to show it.
            dialog.setCancelable(false);
            site.setText("Closing sign-in…");
        }
        Runnable complete = () -> {
            inUse = false;
            if (dialog != null) dialog.dismiss();
            DggWebsiteSession verified = pendingSession;
            pendingSession = null;
            result.finish(verified, error, browserLogin);
        };
        if (profile == null) complete.run();
        else WebStorageCompat.deleteBrowsingData(profile.getWebStorage(), complete);
    }
}
