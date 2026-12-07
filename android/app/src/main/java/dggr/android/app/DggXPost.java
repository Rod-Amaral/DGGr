package dggr.android.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.view.ViewGroup;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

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

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;

import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Response;
import okhttp3.ResponseBody;

/** Displays X's own widget without a native bridge or access to the chat or login profiles. */
final class DggXPost {
    private static final String PROFILE = "dggr-x-post";
    private static final String UNAVAILABLE = "This post preview is unavailable. You can open the post on X.";
    // The local page has its own CSP. Apply this boundary inside X's child frames as well (including WebSockets).
    private static final String SOURCES = " https://x.com https://*.x.com https://twitter.com https://*.twitter.com https://twimg.com https://*.twimg.com";
    // X's video player demuxes a stream in a Blob worker; its network requests still inherit this connect-src.
    private static final String FRAME_CSP = "connect-src" + SOURCES + "; form-action 'none'; worker-src blob:; object-src 'none'";
    private static boolean prepared;
    private static boolean busy;
    private final Activity activity;
    private final String postUrl;
    private final String page;
    private final Runnable done;
    private final XEmbedResource resources;
    private final AppCompatDialog dialog;
    private final LinearLayout content;
    private WebView web;
    private Profile profile;
    private volatile boolean closed;
    private boolean ownsProfile;

    DggXPost(Activity activity, String id, Runnable done) {
        this(activity, id, done, new XEmbedResource(new OkHttpClient.Builder()));
    }

    DggXPost(Activity activity, String id, Runnable done, XEmbedResource resources) {
        this.activity = activity;
        this.done = done;
        this.resources = resources;
        postUrl = "https://x.com/i/status/" + id;
        page = XEmbedResource.PAGE + "#" + id;
        dialog = new AppCompatDialog(activity, R.style.AppTheme_NoActionBar);
        content = new LinearLayout(activity);
    }

    /** Android may kill the process without dismissing the dialog. Erase any prior preview first. */
    static void clearAfterRestart() {
        if (prepared || busy || !WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) return;
        try {
            ProfileStore.getInstance().deleteProfile(PROFILE);
            prepared = true;
        } catch (IllegalStateException unavailable) {
            // Leave the browser fallback available until a fresh profile can be established.
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    boolean show() {
        try {
            content.setOrientation(LinearLayout.VERTICAL);
            LinearLayout toolbar = new LinearLayout(activity);
            Button close = new Button(activity);
            close.setText("Close");
            close.setOnClickListener(v -> close());
            Button browser = new Button(activity);
            browser.setText("Open on X");
            browser.setOnClickListener(v -> openBrowser(postUrl));
            toolbar.addView(close);
            toolbar.addView(browser);
            content.addView(toolbar);
            clearAfterRestart();
            if (prepared && !busy && WebViewFeature.isFeatureSupported(WebViewFeature.DELETE_BROWSING_DATA)) {
                busy = true;
                ownsProfile = true;
                profile = ProfileStore.getInstance().getOrCreateProfile(PROFILE);
                web = new WebView(activity);
                WebViewCompat.setProfile(web, PROFILE);
                WebSettings settings = web.getSettings();
                settings.setJavaScriptEnabled(true);
                settings.setDomStorageEnabled(true);
                settings.setAllowFileAccess(false);
                settings.setAllowContentAccess(false);
                settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
                settings.setMediaPlaybackRequiresUserGesture(true);
                settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
                profile.getCookieManager().setAcceptThirdPartyCookies(web, false);
                web.setWebViewClient(new WebViewClient() {
                    @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                        String url = request.getUrl().toString();
                        if (!closed && request.hasGesture() && !request.isRedirect() && XEmbedResource.browserLink(url)) {
                            openBrowser(url);
                            return true;
                        }
                        return request.isForMainFrame() || !XEmbedResource.provider(url);
                    }

                    @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                        return resource(request);
                    }

                    @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                        removeWeb();
                        unavailable();
                        return true;
                    }
                });
                content.addView(web, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
                web.loadUrl(page);
            } else unavailable();
            ViewCompat.setOnApplyWindowInsetsListener(content, (view, insets) -> {
                Insets padding = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
                view.setPadding(padding.left, padding.top, padding.right, padding.bottom);
                return insets;
            });
            dialog.setContentView(content);
            dialog.setOnDismissListener(ignored -> close());
            dialog.setTitle("X post");
            WindowCompat.setDecorFitsSystemWindows(dialog.getWindow(), false);
            dialog.show();
            dialog.getWindow().setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
            ViewCompat.requestApplyInsets(content);
            return true;
        } catch (RuntimeException unavailable) {
            close();
            return false;
        }
    }

    private void unavailable() {
        TextView message = new TextView(activity);
        message.setText(UNAVAILABLE);
        content.addView(message);
    }

    private WebResourceResponse resource(WebResourceRequest request) {
        String url = request.getUrl().toString();
        String method = request.getMethod();
        if (closed) return blocked();
        try {
            if (request.isForMainFrame()) {
                if (!method.equals("GET") || !(url.equals(page) || url.equals(XEmbedResource.PAGE))) return blocked();
                return asset("x-embed.html", "text/html");
            }
            if (url.equals(XEmbedResource.SCRIPT) && method.equals("GET")) return asset("x-embed.js", "application/javascript");
            Response response = resources.get(method, url, request.getRequestHeaders());
            ResponseBody body = response.body();
            if (body == null || response.code() < 200 || (response.code() >= 300 && response.code() < 400)) {
                response.close();
                return blocked();
            }
            MediaType type = body.contentType();
            String mime = type == null ? "application/octet-stream" : type.type() + "/" + type.subtype();
            String encoding = type == null || type.charset() == null ? null : type.charset().name();
            Map<String, String> headers = new HashMap<>();
            for (String name : response.headers().names()) {
                // Cookies belong to neither the chat nor the device's browser. The guest widget needs neither.
                if (!name.equalsIgnoreCase("set-cookie")) headers.put(name, android.text.TextUtils.join(", ", response.headers(name)));
            }
            if (mime.equals("text/html") || mime.equals("application/xhtml+xml")) {
                String original = android.text.TextUtils.join(", ", response.headers("Content-Security-Policy"));
                headers.keySet().removeIf(k -> k.equalsIgnoreCase("Content-Security-Policy"));
                headers.put("Content-Security-Policy", original.isEmpty() ? FRAME_CSP : original + ", " + FRAME_CSP);
            }
            // WebView closes the stream (and therefore the OkHttp response body) when it finishes.
            return new WebResourceResponse(mime, encoding, response.code(), response.message().isEmpty() ? "Response" : response.message(),
                    headers, body.byteStream());
        } catch (IOException | RuntimeException failed) {
            return blocked();
        }
    }

    private WebResourceResponse asset(String name, String type) throws IOException {
        InputStream input = activity.getAssets().open(name);
        return new WebResourceResponse(type, "UTF-8", 200, "OK",
                Collections.singletonMap("Cache-Control", "no-store"), input);
    }

    private static WebResourceResponse blocked() {
        return new WebResourceResponse("text/plain", "UTF-8", 403, "Unavailable", Collections.emptyMap(),
                new ByteArrayInputStream(new byte[0]));
    }

    private void openBrowser(String url) {
        try {
            activity.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE));
        } catch (RuntimeException unavailable) {
            android.widget.Toast.makeText(activity, "Couldn’t open a browser.", android.widget.Toast.LENGTH_SHORT).show();
        }
    }

    private void removeWeb() {
        if (web == null) return;
        if (web.getParent() instanceof ViewGroup) ((ViewGroup) web.getParent()).removeView(web);
        web.destroy();
        web = null;
    }

    void close() {
        if (closed) return;
        closed = true;
        removeWeb();
        resources.close();
        dialog.dismiss();
        if (!ownsProfile) {
            done.run();
            return;
        }
        if (profile != null) {
            try {
                WebStorageCompat.deleteBrowsingData(profile.getWebStorage(), () -> {
                    busy = false;
                    done.run();
                });
                return;
            } catch (RuntimeException failed) {
                // Refuse to reuse a profile whose cleanup could not be confirmed.
            }
        }
        busy = false;
        prepared = false;
        done.run();
    }
}
