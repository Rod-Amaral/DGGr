package dggr.android.app;

import android.app.Activity;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ContentResolver;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.Intent;
import android.database.Cursor;
import android.content.pm.PackageInfo;
import android.content.pm.ResolveInfo;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.Uri;
import android.os.Build;
import android.os.SystemClock;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.content.ClipData;
import android.util.Base64;
import android.view.ContentInfo;
import android.view.OnReceiveContentListener;
import android.view.View;
import android.view.inputmethod.InputMethodManager;
import android.webkit.WebSettings;
import android.webkit.WebView;

import android.Manifest;
import android.content.pm.PackageManager;

import androidx.activity.result.ActivityResult;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.annotation.RequiresApi;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.mlkit.vision.barcode.common.Barcode;
import com.google.mlkit.vision.codescanner.GmsBarcodeScanner;
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions;
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;
import java.util.regex.Pattern;

import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.MediaType;
import okhttp3.MultipartBody;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okhttp3.ResponseBody;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;
import okio.BufferedSink;
import okio.Okio;
import okio.Source;

/**
 * Native side of DGGr for Android: what the desktop main process does
 * (src/main/main.ts, http-proxy.ts, dgg-socket.ts). The web view has no
 * network access of its own (CSP connect-src 'none') and never sees cookies.
 */
@CapacitorPlugin(name = "DggNative")
public class DggNativePlugin extends Plugin {
    private static final String ORIGIN = "https://www.destiny.gg";

    /** Same list as ALLOWED_HOSTS in src/main/http-proxy.ts. */
    private static final Set<String> ALLOWED_HOSTS = new HashSet<>(Arrays.asList(
            "www.destiny.gg", "destiny.gg", "cdn.destiny.gg", "r2cdn.destiny.gg",
            "api-v2.rustlesearch.dev", "youtube.com", "www.youtube.com",
            // New-release check (src/renderer/core/releases.ts).
            "api.github.com"));
    // Dedicated native update path only. These hosts never enter the renderer HTTP proxy.
    static final String RELEASE_ORIGIN = "https://github.com";
    static final Set<String> RELEASE_ASSET_HOSTS = new HashSet<>(Arrays.asList(
            "release-assets.githubusercontent.com", "objects.githubusercontent.com"));
    private static final Set<String> FORBIDDEN_HEADERS = new HashSet<>(Arrays.asList(
            "cookie", "host", "content-length", "origin", "referer", "connection", "user-agent"));
    private static final Pattern LOGIN_KEY = Pattern.compile("^[A-Za-z0-9]{10,64}$");
    private static final Pattern COOKIE_VALUE = Pattern.compile("^[^;\\r\\n\\s]{1,4096}$");
    private static final int MAX_BODY_BYTES = 10 * 1024 * 1024;

    private DggCookieJar jar;
    private OkHttpClient plain;
    private OkHttpClient withCookies;
    private OkHttpClient uploads;
    private String userAgent = "";
    private DggWebsiteLogin websiteLogin;
    private DggXPost xPost;

    /** The user's "Stay connected in the background" choice (off by default). */
    private volatile boolean stayConnected = false;
    /** In the background with the connection closed: no reconnects (or logins) until the app is opened. */
    private volatile boolean paused = false;
    /** Our own file picker is open: leaving for it isn't "going to the background". */
    private volatile boolean pickerOpen = false;
    /** null until the first resume; an activity can be covered even when the chat connection stays open. */
    private volatile Boolean visible = null;

    private final Object wsLock = new Object();
    private WebSocket socket;
    private int generation = 0;
    /** When the open socket last got anything from the server (elapsedRealtime, which counts deep sleep). */
    private volatile long lastFrameAt = 0;

    /**
     * Whether DGGr was on screen and whether the connection was paused, kept
     * while the activity is rebuilt (MainActivity, after Android reclaimed the
     * web view's renderer). A rebuild in the background must stay in the
     * background: no connection in the default mode, and the new page must
     * know it isn't on screen.
     */
    private static OkHttpClient sharedPlain;
    private static OkHttpClient sharedWithCookies;
    private static OkHttpClient sharedUploads;

    private static Boolean carriedVisible = null;
    private static boolean carriedPaused = false;

    @Override
    public void load() {
        jar = DggCookieJar.shared(getContext());
        try {
            // The system WebView's own user agent, without the "wv" marker (like the desktop app drops "Electron").
            userAgent = WebSettings.getDefaultUserAgent(getContext()).replace("; wv)", ")");
        } catch (Exception ignored) {
            userAgent = "";
        }
        synchronized (DggNativePlugin.class) {
            // Shared by every plugin instance in the process, like the cookie jar
            // (one connection pool and thread pool, not a new set per rebuild).
            if (sharedPlain == null) {
                sharedPlain = new OkHttpClient.Builder()
                        .connectTimeout(15, TimeUnit.SECONDS)
                        .readTimeout(20, TimeUnit.SECONDS)
                        .callTimeout(20, TimeUnit.SECONDS)
                        .pingInterval(30, TimeUnit.SECONDS)
                        .build();
                sharedWithCookies = sharedPlain.newBuilder().cookieJar(jar).build();
                // Uploads can be large and slow on mobile data: no overall time limit.
                sharedUploads = sharedPlain.newBuilder()
                        // A network interceptor identifies only the matching exchange, even across redirects.
                        .addNetworkInterceptor(chain -> chain.proceed(identifyLitterboxUpload(chain.request())))
                        .callTimeout(0, TimeUnit.SECONDS)
                        .writeTimeout(120, TimeUnit.SECONDS)
                        .readTimeout(120, TimeUnit.SECONDS)
                        .build();
            }
            plain = sharedPlain;
            withCookies = sharedWithCookies;
            uploads = sharedUploads;
        }
        if (carriedVisible != null) {
            visible = carriedVisible;
            paused = carriedPaused;
            carriedVisible = null;
            // The new page isn't listening yet: keep this until it is (bridge.ts).
            if (!visible) notifyListeners("appState", appState(false), true);
        }
    }

    // ---------------------------------------------------------------- websocket

    private void emit(int gen, JSObject event) {
        synchronized (wsLock) {
            if (gen != generation) return;
        }
        notifyListeners("ws", event);
    }

    private static JSObject event(String type) {
        JSObject e = new JSObject();
        e.put("type", type);
        return e;
    }

    @PluginMethod
    public void wsConnect(PluginCall call) {
        if (paused && !stayConnected) {
            // In the background without "stay connected": never connect (or log in) until the app is opened.
            call.resolve();
            return;
        }
        String url = call.getString("url", "");
        final int gen;
        synchronized (wsLock) {
            gen = ++generation;
            if (socket != null) socket.cancel();
            socket = null;
        }
        Uri u = Uri.parse(url);
        if (!"wss".equals(u.getScheme()) || !"chat.destiny.gg".equals(u.getHost())) {
            JSObject err = event("error");
            err.put("message", "blocked websocket url");
            emit(gen, err);
            JSObject close = event("close");
            close.put("code", 1008);
            close.put("reason", "blocked");
            emit(gen, close);
            call.resolve();
            return;
        }
        JSObject connecting = event("connecting");
        connecting.put("url", url);
        emit(gen, connecting);

        Request.Builder rb = new Request.Builder().url(url).header("Origin", ORIGIN);
        if (!userAgent.isEmpty()) rb.header("User-Agent", userAgent);
        String cookie = jar.chatCookieHeader();
        if (!cookie.isEmpty()) rb.header("Cookie", cookie);

        WebSocket ws = plain.newWebSocket(rb.build(), new WebSocketListener() {
            @Override
            public void onOpen(@NonNull WebSocket webSocket, @NonNull Response response) {
                lastFrameAt = SystemClock.elapsedRealtime();
                emit(gen, event("open"));
            }

            @Override
            public void onMessage(@NonNull WebSocket webSocket, @NonNull String text) {
                lastFrameAt = SystemClock.elapsedRealtime();
                JSObject e = event("message");
                e.put("data", text);
                emit(gen, e);
            }

            @Override
            public void onClosing(@NonNull WebSocket webSocket, int code, @NonNull String reason) {
                webSocket.close(code, null);
            }

            @Override
            public void onClosed(@NonNull WebSocket webSocket, int code, @NonNull String reason) {
                JSObject e = event("close");
                e.put("code", code);
                e.put("reason", reason);
                emit(gen, e);
            }

            @Override
            public void onFailure(@NonNull WebSocket webSocket, @NonNull Throwable t, @Nullable Response response) {
                JSObject err = event("error");
                err.put("message", t.getMessage() == null ? "connection failed" : t.getMessage());
                emit(gen, err);
                JSObject close = event("close");
                close.put("code", 1006);
                close.put("reason", "");
                emit(gen, close);
            }
        });
        synchronized (wsLock) {
            if (gen == generation) socket = ws;
            else ws.cancel();
        }
        call.resolve();
    }

    @PluginMethod
    public void wsSend(PluginCall call) {
        String frame = call.getString("frame", "");
        synchronized (wsLock) {
            if (socket != null && frame.length() <= 65536) socket.send(frame);
        }
        call.resolve();
    }

    @PluginMethod
    public void wsDisconnect(PluginCall call) {
        synchronized (wsLock) {
            generation++;
            if (socket != null) socket.close(1000, null);
            socket = null;
        }
        call.resolve();
    }

    // --------------------------------------------------------------------- http

    @PluginMethod
    public void http(PluginCall call) {
        Uri u = Uri.parse(call.getString("url", ""));
        String method = call.getString("method", "GET").toUpperCase(Locale.ROOT);
        if (!"https".equals(u.getScheme()) || u.getHost() == null || !ALLOWED_HOSTS.contains(u.getHost())
                || u.getUserInfo() != null) {
            call.resolve(result(false, 0, "blocked", ""));
            return;
        }
        if (!Arrays.asList("GET", "POST", "DELETE", "PUT").contains(method)) {
            call.resolve(result(false, 0, "bad method", ""));
            return;
        }
        boolean dgg = DggCookieJar.isDggHost(u.getHost());
        boolean credentials = dgg && Boolean.TRUE.equals(call.getBoolean("credentials", false));

        Request.Builder rb = new Request.Builder().url(u.toString());
        JSObject headers = call.getObject("headers", new JSObject());
        String contentType = null;
        boolean hasAccept = false;
        for (Iterator<String> it = headers.keys(); it.hasNext(); ) {
            String key = it.next();
            String value = headers.optString(key, null);
            if (value == null || FORBIDDEN_HEADERS.contains(key.toLowerCase(Locale.ROOT))) continue;
            if (key.equalsIgnoreCase("content-type")) contentType = value;
            if (key.equalsIgnoreCase("accept")) hasAccept = true;
            rb.header(key, value);
        }
        if (!hasAccept) rb.header("Accept", "application/json, text/plain, */*");
        // The public GitHub policy check identifies the app instead of sending the WebView UA.
        if ("api.github.com".equalsIgnoreCase(u.getHost()) && "DGGr".equals(headers.optString("User-Agent"))) {
            rb.header("User-Agent", "DGGr");
        } else if (!userAgent.isEmpty()) {
            rb.header("User-Agent", userAgent);
        }
        if (dgg && !method.equals("GET")) {
            // The website checks where state-changing requests come from.
            rb.header("Origin", ORIGIN);
            rb.header("Referer", ORIGIN + "/embed/chat");
        }
        String body = call.getString("body");
        RequestBody requestBody = null;
        if (!method.equals("GET")) {
            MediaType type = MediaType.parse(contentType != null ? contentType : "text/plain; charset=utf-8");
            requestBody = RequestBody.create(body == null ? "" : body, type);
        }
        rb.method(method, method.equals("GET") ? null : requestBody);

        OkHttpClient client = credentials ? withCookies : plain;
        client.newCall(rb.build()).enqueue(new Callback() {
            @Override
            public void onFailure(@NonNull Call c, @NonNull IOException e) {
                call.resolve(result(false, 0, String.valueOf(e.getMessage()), ""));
            }

            @Override
            public void onResponse(@NonNull Call c, @NonNull Response response) {
                try (ResponseBody rbody = response.body()) {
                    String text = "";
                    String type = "";
                    if (rbody != null) {
                        MediaType mt = rbody.contentType();
                        type = mt == null ? "" : mt.toString();
                        long len = rbody.contentLength();
                        if (len > MAX_BODY_BYTES) {
                            call.resolve(result(false, response.code(), "too large", type));
                            return;
                        }
                        text = rbody.string();
                        if (text.length() > MAX_BODY_BYTES) text = text.substring(0, MAX_BODY_BYTES);
                    }
                    JSObject data = result(response.isSuccessful(), response.code(), text, type);
                    if ("api.github.com".equalsIgnoreCase(u.getHost())) {
                        data.put("githubRateLimit", githubRateHeaders(response));
                    }
                    call.resolve(data);
                } catch (Exception e) {
                    call.resolve(result(false, 0, String.valueOf(e.getMessage()), ""));
                }
            }
        });
    }

    private static JSObject result(boolean ok, int status, String body, String contentType) {
        JSObject r = new JSObject();
        r.put("ok", ok);
        r.put("status", status);
        r.put("body", body);
        r.put("contentType", contentType);
        return r;
    }

    // -------------------------------------------------------------------- login

    /**
     * "Scan from desktop": Google's QR scanner (in Play services, so DGGr needs
     * no camera permission). Returns the raw text; the web side checks it
     * (src/shared/phone-login.ts) and logs in with setLoginKey/setSessionCookies.
     */
    @PluginMethod
    public void scanLoginQr(PluginCall call) {
        if (getActivity() == null) {
            call.reject("No screen to scan from.");
            return;
        }
        GmsBarcodeScannerOptions options = new GmsBarcodeScannerOptions.Builder()
                .setBarcodeFormats(Barcode.FORMAT_QR_CODE)
                .build();
        GmsBarcodeScanner scanner = GmsBarcodeScanning.getClient(getActivity(), options);
        scanner.startScan()
                .addOnSuccessListener(barcode -> {
                    JSObject r = new JSObject();
                    String raw = barcode.getRawValue();
                    r.put("value", raw == null ? "" : raw);
                    call.resolve(r);
                })
                .addOnCanceledListener(() -> {
                    JSObject r = new JSObject();
                    r.put("cancelled", true);
                    call.resolve(r);
                })
                .addOnFailureListener(e -> call.reject("The scanner isn't available (it needs Google Play services)."));
    }

    private static JSObject loginResult(boolean ok, @Nullable String error) {
        JSObject r = new JSObject();
        r.put("ok", ok);
        if (error != null) r.put("error", error);
        return r;
    }

    @PluginMethod
    public void startWebsiteLogin(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.resolve(loginResult(false, "In-app sign-in is unavailable."));
            return;
        }
        activity.runOnUiThread(() -> {
            if (activity.isFinishing() || activity.isDestroyed() || websiteLogin != null) {
                call.resolve(loginResult(false, "Close the current sign-in before trying again."));
                return;
            }
            websiteLogin = new DggWebsiteLogin(activity, plain, (session, error, browserLogin) -> {
                websiteLogin = null;
                boolean saved = session != null && jar.replaceWebsiteSession(session);
                JSObject result = loginResult(saved, session != null && !saved ? "Couldn’t save your destiny.gg session." : error);
                if (browserLogin) result.put("browserLogin", true);
                else if (session == null && error == null) result.put("cancelled", true);
                call.resolve(result);
            });
            websiteLogin.start();
        });
    }

    @PluginMethod
    public void setLoginKey(PluginCall call) {
        String key = call.getString("key", "").trim();
        if (!LOGIN_KEY.matcher(key).matches()) {
            call.resolve(loginResult(false, "That doesn’t look like a login key (10–64 letters and digits)."));
            return;
        }
        // One login method at a time: an old `sid` would hide the key from chat.
        jar.remove("sid", "rememberme", DggCookieJar.KEY_COOKIE);
        jar.set(DggCookieJar.KEY_COOKIE, key, 365);
        call.resolve(loginResult(true, null));
    }

    @PluginMethod
    public void setSessionCookies(PluginCall call) {
        String sid = call.getString("sid", "").trim();
        String remember = call.getString("rememberme", "").trim();
        if ((sid.isEmpty() && remember.isEmpty())
                || (!sid.isEmpty() && !COOKIE_VALUE.matcher(sid).matches())
                || (!remember.isEmpty() && !COOKIE_VALUE.matcher(remember).matches())) {
            call.resolve(loginResult(false, "Those values don’t look like destiny.gg cookies."));
            return;
        }
        jar.remove("sid", "rememberme", DggCookieJar.KEY_COOKIE);
        if (!sid.isEmpty()) jar.set("sid", sid, 30);
        if (!remember.isEmpty()) jar.set("rememberme", remember, 365);
        call.resolve(loginResult(true, null));
    }

    @PluginMethod
    public void logout(PluginCall call) {
        getBridge().executeOnMainThread(() -> {
            if (websiteLogin != null) websiteLogin.cancel();
            jar.remove("sid", "rememberme", DggCookieJar.KEY_COOKIE);
            call.resolve();
        });
    }

    @PluginMethod
    public void savedLogin(PluginCall call) {
        JSObject r = new JSObject();
        String value = jar.savedLogin();
        r.put("value", value == null ? JSObject.NULL : value);
        call.resolve(r);
    }

    // ------------------------------------------------------------------ uploads

    private static final String KAPPALOL_UPLOAD = "https://kappalol.com/api/upload";
    private static final String LITTERBOX_UPLOAD = "https://litterbox.catbox.moe/resources/internals/api.php";
    private static final int MAX_RESPONSE_CHARS = 64 * 1024;

    static Request identifyLitterboxUpload(Request request) {
        if (!request.method().equals("POST")) return request;
        String endpoint = request.url().newBuilder().query(null).fragment(null).build().toString();
        if (!LITTERBOX_UPLOAD.equals(endpoint)) return request;
        return request.newBuilder().header("User-Agent", "DGGr").build();
    }

    /**
     * Lets the user pick a file with the system picker and uploads it to the
     * file host's own upload API (the same request the host's web page makes).
     * Resolves with the raw response; the web side takes the link out of it
     * with src/main/upload-links.ts, like the desktop app.
     */
    @PluginMethod
    public void uploadFile(PluginCall call) {
        String host = call.getString("host", "");
        if (!host.equals("femboy") && !host.equals("litterbox")) {
            call.reject("This upload site isn't supported in the Android app yet.");
            return;
        }
        Intent pick = new Intent(Intent.ACTION_GET_CONTENT);
        pick.setType("*/*");
        pick.addCategory(Intent.CATEGORY_OPENABLE);
        pick.putExtra(Intent.EXTRA_MIME_TYPES, new String[] {"image/*", "video/*", "audio/*", "*/*"});
        pickerOpen = true;
        startActivityForResult(call, Intent.createChooser(pick, "Upload a file"), "uploadPicked");
    }

    @ActivityCallback
    private void uploadPicked(PluginCall call, ActivityResult result) {
        pickerOpen = false;
        if (call == null) return;
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null || data.getData() == null) {
            JSObject r = new JSObject();
            r.put("cancelled", true);
            call.resolve(r);
            return;
        }
        final Uri uri = data.getData();
        final ContentResolver resolver = getContext().getContentResolver();
        String name = "upload";
        long size = -1;
        try (Cursor c = resolver.query(uri, new String[] {OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE}, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                if (!c.isNull(0)) name = c.getString(0);
                if (!c.isNull(1)) size = c.getLong(1);
            }
        } catch (Exception ignored) {
        }
        name = name.replaceAll("[\\r\\n\"/\\\\]", "_");
        String type = resolver.getType(uri);
        final MediaType mediaType = MediaType.parse(type != null ? type : "application/octet-stream");
        final long length = size;
        RequestBody file = new RequestBody() {
            @Override
            public MediaType contentType() {
                return mediaType;
            }

            @Override
            public long contentLength() {
                return length;
            }

            @Override
            public void writeTo(@NonNull BufferedSink sink) throws IOException {
                InputStream in = resolver.openInputStream(uri);
                if (in == null) throw new IOException("Could not open the file");
                try (Source source = Okio.source(in)) {
                    sink.writeAll(source);
                }
            }
        };

        JSObject started = new JSObject();
        started.put("name", name);
        started.put("size", size);
        notifyListeners("uploadStarted", started);
        postUpload(call.getString("host", ""), call.getString("time", "1h"), name, file, call::resolve);
    }

    /** Pasted images and videos (in memory, base64): at most this many bytes per file. */
    private static final int MAX_PASTED_BYTES = 25 * 1024 * 1024;
    private static final Pattern PASTED_TYPE = Pattern.compile("^(image|video)/[a-z0-9][a-z0-9.+-]{0,60}$", Pattern.CASE_INSENSITIVE);
    private static final Pattern PASTED_NAME = Pattern.compile("^[A-Za-z0-9_.-]{1,100}$");

    /**
     * "Upload pasted images and videos": an image or video pasted into the
     * message box, uploaded to the file host's upload API exactly like a picked
     * file (uploadFile). The web side has already checked and named it
     * (src/shared/uploads.ts); it's checked again here.
     */
    @PluginMethod
    public void uploadBytes(PluginCall call) {
        String host = call.getString("host", "");
        if (!host.equals("femboy") && !host.equals("litterbox")) {
            call.reject("This upload site isn't supported in the Android app yet.");
            return;
        }
        String name = call.getString("name", "");
        String type = call.getString("type", "");
        String data = call.getString("data", "");
        if (!PASTED_NAME.matcher(name).matches() || name.startsWith(".") || !PASTED_TYPE.matcher(type).matches()) {
            call.reject("That pasted file can't be uploaded.");
            return;
        }
        // base64 is 4 characters per 3 bytes: refuse oversized input before decoding it.
        if (data.isEmpty() || data.length() > (MAX_PASTED_BYTES / 3 + 1) * 4) {
            call.reject("That pasted file is too big to upload from the phone.");
            return;
        }
        byte[] bytes;
        try {
            bytes = Base64.decode(data, Base64.NO_WRAP);
        } catch (IllegalArgumentException e) {
            call.reject("That pasted file can't be uploaded.");
            return;
        }
        if (bytes.length == 0 || bytes.length > MAX_PASTED_BYTES) {
            call.reject("That pasted file is too big to upload from the phone.");
            return;
        }
        postUpload(host, call.getString("time", "1h"), name, RequestBody.create(bytes, MediaType.parse(type)), call::resolve);
    }

    /** Sends one file to the host's upload API; `done` gets the raw response ({ cancelled, url, status, body }). */
    private void postUpload(String host, String time, String name, RequestBody file, Consumer<JSObject> done) {
        MultipartBody.Builder form = new MultipartBody.Builder().setType(MultipartBody.FORM);
        final String url;
        if (host.equals("femboy")) {
            url = KAPPALOL_UPLOAD;
            form.addFormDataPart("file", name, file);
        } else {
            // Litterbox deletes files after `time` (the user's choice; the site's own choices only).
            if (!Arrays.asList("1h", "12h", "24h", "72h").contains(time)) time = "1h";
            url = LITTERBOX_UPLOAD;
            form.addFormDataPart("reqtype", "fileupload");
            form.addFormDataPart("time", time);
            form.addFormDataPart("fileToUpload", name, file);
        }

        Request.Builder rb = new Request.Builder().url(url).post(form.build());
        if (!userAgent.isEmpty()) rb.header("User-Agent", userAgent);
        uploads.newCall(rb.build()).enqueue(new Callback() {
            @Override
            public void onFailure(@NonNull Call c, @NonNull IOException e) {
                JSObject r = new JSObject();
                r.put("cancelled", false);
                r.put("url", url);
                r.put("status", 0);
                r.put("body", String.valueOf(e.getMessage()));
                done.accept(r);
            }

            @Override
            public void onResponse(@NonNull Call c, @NonNull Response response) {
                JSObject r = new JSObject();
                r.put("cancelled", false);
                r.put("url", url);
                r.put("status", response.code());
                try (ResponseBody body = response.body()) {
                    String text = body == null ? "" : body.string();
                    r.put("body", text.length() > MAX_RESPONSE_CHARS ? text.substring(0, MAX_RESPONSE_CHARS) : text);
                } catch (Exception e) {
                    r.put("body", "");
                }
                done.accept(r);
            }
        });
    }

    // ------------------------------------------- images and videos from the keyboard

    /** Where "Upload pasted images and videos" sends keyboard content ('' = off). */
    private volatile String pasteHost = "";
    private volatile String pasteTime = "1h";
    private static final String[] PASTE_MIME_TYPES = {"image/*", "video/*"};

    /**
     * "Upload pasted images and videos" for images a keyboard inserts (Gboard's
     * clipboard, GIFs, stickers). Keyboards only offer those to an app that says it
     * accepts images, which the web view doesn't by itself: while the setting is on
     * (and the upload site is kappalol.com or Litterbox), the web view registers for
     * images and videos, so the keyboard hands them over instead of saying DGGr
     * can't take them. Android 12 and newer; older versions keep text only.
     */
    @PluginMethod
    public void setPasteUpload(PluginCall call) {
        String host = call.getString("host", "");
        String time = call.getString("time", "1h");
        pasteHost = host.equals("femboy") || host.equals("litterbox") ? host : "";
        pasteTime = time;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            call.resolve();
            return;
        }
        getActivity().runOnUiThread(() -> {
            WebView web = getBridge() == null ? null : getBridge().getWebView();
            if (web != null) {
                boolean on = !pasteHost.isEmpty();
                boolean was = web.getReceiveContentMimeTypes() != null;
                web.setOnReceiveContentListener(on ? PASTE_MIME_TYPES : null, on ? new KeyboardContent() : null);
                // The keyboard reads what the field accepts when it connects: reconnect it.
                if (on != was) {
                    InputMethodManager imm = (InputMethodManager) getContext().getSystemService(Context.INPUT_METHOD_SERVICE);
                    if (imm != null) imm.restartInput(web);
                }
            }
            call.resolve();
        });
    }

    @RequiresApi(Build.VERSION_CODES.S)
    private final class KeyboardContent implements OnReceiveContentListener {
        @Override
        public ContentInfo onReceiveContent(@NonNull View view, @NonNull ContentInfo payload) {
            String host = pasteHost;
            if (host.isEmpty()) return payload;
            ClipData clip = payload.getClip();
            ContentResolver resolver = getContext().getContentResolver();
            // Items that aren't files (text) are handed back and inserted as usual.
            ClipData rest = null;
            for (int i = 0; i < clip.getItemCount(); i++) {
                ClipData.Item item = clip.getItemAt(i);
                Uri uri = item.getUri();
                if (uri == null) {
                    if (rest == null) rest = new ClipData(clip.getDescription(), item);
                    else rest.addItem(item);
                    continue;
                }
                String type = resolver.getType(uri);
                if (type == null && clip.getDescription().getMimeTypeCount() > 0) type = clip.getDescription().getMimeType(0);
                if (type == null || !PASTED_TYPE.matcher(type).matches()) {
                    android.util.Log.i("DGGr", "keyboard content skipped: type " + type);
                    continue;
                }
                byte[] bytes;
                // Read it now: the keyboard's permission to the file may end once this returns.
                try (InputStream in = resolver.openInputStream(uri)) {
                    if (in == null) continue;
                    ByteArrayOutputStream out = new ByteArrayOutputStream();
                    byte[] buf = new byte[64 * 1024];
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        out.write(buf, 0, n);
                        if (out.size() > MAX_PASTED_BYTES) break;
                    }
                    if (out.size() > MAX_PASTED_BYTES) {
                        JSObject r = new JSObject();
                        r.put("error", "too big");
                        notifyListeners("keyboardUpload", r);
                        continue;
                    }
                    bytes = out.toByteArray();
                } catch (Exception e) {
                    android.util.Log.w("DGGr", "keyboard content couldn't be read", e);
                    continue;
                }
                if (bytes.length == 0) continue;
                String name = pastedName(resolver, uri, type, i);
                JSObject started = new JSObject();
                started.put("started", true);
                started.put("type", type);
                notifyListeners("keyboardUpload", started);
                postUpload(host, pasteTime, name, RequestBody.create(bytes, MediaType.parse(type)), (r) -> notifyListeners("keyboardUpload", r));
            }
            return rest == null ? null : new ContentInfo.Builder(payload).setClip(rest).build();
        }
    }

    /** A safe file name for keyboard content (like pasteFileName in src/shared/uploads.ts). */
    private static String pastedName(ContentResolver resolver, Uri uri, String type, int index) {
        String name = "";
        try (Cursor c = resolver.query(uri, new String[] {OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst() && !c.isNull(0)) name = c.getString(0);
        } catch (Exception ignored) {
        }
        name = name.replaceAll("[^A-Za-z0-9_.-]+", "_").replaceAll("^[._]+", "");
        if (name.length() > 80) name = name.substring(name.length() - 80);
        if (PASTED_NAME.matcher(name).matches() && name.matches(".*\\.[A-Za-z0-9]{1,10}$")) return name;
        String sub = type.substring(type.indexOf('/') + 1).toLowerCase(Locale.ROOT);
        String ext = sub.equals("jpeg") ? "jpg" : sub.equals("quicktime") ? "mov" : sub.replaceAll("[^a-z0-9]", "");
        return "pasted-" + (index + 1) + (ext.isEmpty() ? "" : "." + ext);
    }

    // ------------------------------------------------------- durable storage

    /**
     * A copy of the web view's localStorage that is written to disk at once
     * (the WebView flushes lazily, so a setting changed just before Android
     * kills the app could be lost). Holds settings only: no cookies or keys.
     */
    private SharedPreferences webStorage() {
        return getContext().getSharedPreferences("dggr_webstorage", Context.MODE_PRIVATE);
    }

    private static boolean isStorageKey(@Nullable String key) {
        return key != null && key.length() <= 512;
    }

    @PluginMethod
    public void storageGetAll(PluginCall call) {
        JSObject items = new JSObject();
        JSArray removed = new JSArray();
        for (java.util.Map.Entry<String, ?> e : webStorage().getAll().entrySet()) {
            if (e.getValue() instanceof String) items.put(e.getKey(), (String) e.getValue());
            else if (Boolean.FALSE.equals(e.getValue())) removed.put(e.getKey());
        }
        JSObject r = new JSObject();
        r.put("items", items);
        r.put("removed", removed);
        call.resolve(r);
    }

    // ------------------------------------------------------------------ draft

    /**
     * The message being written, kept only while DGGr is in the background so it
     * survives Android closing the app (src/android/draft.ts). Its own file,
     * excluded from backup and device transfer (res/xml). The page deletes it
     * once DGGr is back on screen.
     */
    private SharedPreferences draftStore() {
        return getContext().getSharedPreferences("dggr_draft", Context.MODE_PRIVATE);
    }

    /** Saves the unsent message; an empty text deletes it. */
    @PluginMethod
    public void draftSet(PluginCall call) {
        String text = call.getString("text", "");
        if (text == null || text.isEmpty() || text.length() > 8192) draftStore().edit().clear().commit();
        else draftStore().edit().putString("text", text).commit();
        call.resolve();
    }

    /** The saved message ("" if none). */
    @PluginMethod
    public void draftGet(PluginCall call) {
        String text = draftStore().getString("text", "");
        JSObject r = new JSObject();
        r.put("text", text == null ? "" : text);
        call.resolve(r);
    }

    @PluginMethod
    public void storageSet(PluginCall call) {
        String key = call.getString("key");
        String value = call.getString("value");
        if (isStorageKey(key) && value != null && value.length() <= 1_000_000) {
            webStorage().edit().putString(key, value).commit();
        }
        call.resolve();
    }

    @PluginMethod
    public void storageRemove(PluginCall call) {
        String key = call.getString("key");
        // The WebView may still have the removed value on disk when the app restarts.
        if (isStorageKey(key)) webStorage().edit().putBoolean(key, false).commit();
        call.resolve();
    }

    @PluginMethod
    public void storageClear(PluginCall call) {
        SharedPreferences storage = webStorage();
        SharedPreferences.Editor edit = storage.edit();
        for (String key : storage.getAll().keySet()) edit.putBoolean(key, false);
        JSArray keys = call.getArray("keys", new JSArray());
        for (int i = 0; i < keys.length(); i++) {
            Object key = keys.opt(i);
            if (key instanceof String && isStorageKey((String) key)) edit.putBoolean((String) key, false);
        }
        edit.commit();
        call.resolve();
    }

    // ------------------------------------------------------------------- skins

    /*
     * The user's skins (src/renderer/core/skins): one JSON file per skin in the
     * app's private files. Same limits as src/shared/skin-files.ts. The web
     * side validates every skin it reads; this side checks ids and sizes.
     */
    private static final Pattern SKIN_ID = Pattern.compile("^[a-z0-9][a-z0-9-]{0,39}$");
    private static final Pattern EXPORT_NAME = Pattern.compile("^[\\p{L}\\p{N} _.-]{1,90}$");
    private static final int MAX_SKIN_BYTES = 8 * 1024 * 1024;
    private static final int MAX_SKINS = 100;
    private static final int MAX_PICKED_IMAGE_BYTES = 20 * 1024 * 1024;

    private File skinsDir() {
        return new File(getContext().getFilesDir(), "skins");
    }

    private static boolean looksLikeSkin(String json) {
        return json != null && json.length() <= MAX_SKIN_BYTES && json.contains("\"dggr-skin\"")
            && json.getBytes(StandardCharsets.UTF_8).length <= MAX_SKIN_BYTES;
    }

    /** Reads at most `max` bytes; null if the stream is longer. */
    @Nullable
    private static byte[] readLimited(InputStream in, int max) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[64 * 1024];
        int n;
        while ((n = in.read(buf)) != -1) {
            if (out.size() + n > max) return null;
            out.write(buf, 0, n);
        }
        return out.toByteArray();
    }

    @PluginMethod
    public void skinsList(PluginCall call) {
        JSArray items = new JSArray();
        File[] files = skinsDir().listFiles();
        int count = 0;
        if (files != null) {
            for (File f : files) {
                String name = f.getName();
                if (count >= MAX_SKINS || !name.endsWith(".json")) continue;
                if (!SKIN_ID.matcher(name.substring(0, name.length() - 5)).matches()) continue;
                if (f.length() > MAX_SKIN_BYTES) continue;
                try (InputStream in = new FileInputStream(f)) {
                    byte[] bytes = readLimited(in, MAX_SKIN_BYTES);
                    if (bytes == null) continue;
                    String text = new String(bytes, StandardCharsets.UTF_8);
                    if (!looksLikeSkin(text)) continue;
                    items.put(text);
                    count++;
                } catch (IOException ignored) {
                }
            }
        }
        JSObject r = new JSObject();
        r.put("items", items);
        call.resolve(r);
    }

    @PluginMethod
    public void skinsSave(PluginCall call) {
        String id = call.getString("id", "");
        String json = call.getString("json");
        JSObject r = new JSObject();
        r.put("ok", false);
        if (id == null || !SKIN_ID.matcher(id).matches() || !looksLikeSkin(json)) {
            call.resolve(r);
            return;
        }
        File dir = skinsDir();
        File file = new File(dir, id + ".json");
        File[] existing = dir.listFiles();
        if (!file.exists() && existing != null && existing.length >= MAX_SKINS) {
            call.resolve(r);
            return;
        }
        // Written at once and atomically: a user's change (AGENTS.md rule 12).
        File tmp = new File(dir, id + ".json.tmp");
        try {
            if (!dir.exists() && !dir.mkdirs()) throw new IOException("mkdirs");
            try (FileOutputStream out = new FileOutputStream(tmp)) {
                out.write(json.getBytes(StandardCharsets.UTF_8));
                out.getFD().sync();
            }
            if (!tmp.renameTo(file)) throw new IOException("rename");
            r.put("ok", true);
        } catch (IOException e) {
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
        }
        call.resolve(r);
    }

    @PluginMethod
    public void skinsRemove(PluginCall call) {
        String id = call.getString("id", "");
        boolean removed = false;
        if (id != null && SKIN_ID.matcher(id).matches()) {
            File file = new File(skinsDir(), id + ".json");
            removed = file.delete() || !file.exists();
        }
        JSObject r = new JSObject();
        r.put("ok", removed);
        call.resolve(r);
    }

    @PluginMethod
    public void skinsExport(PluginCall call) {
        String json = call.getString("json");
        if (!looksLikeSkin(json)) {
            JSObject r = new JSObject();
            r.put("saved", false);
            call.resolve(r);
            return;
        }
        String name = call.getString("fileName", "skin.dggr-skin.json");
        if (name == null || !EXPORT_NAME.matcher(name).matches()) name = "skin.dggr-skin.json";
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("application/json");
        intent.putExtra(Intent.EXTRA_TITLE, name);
        pickerOpen = true;
        startActivityForResult(call, intent, "skinExportPicked");
    }

    @ActivityCallback
    private void skinExportPicked(PluginCall call, ActivityResult result) {
        pickerOpen = false;
        if (call == null) return;
        JSObject r = new JSObject();
        r.put("saved", false);
        Intent data = result.getData();
        if (result.getResultCode() == Activity.RESULT_OK && data != null && data.getData() != null) {
            try (OutputStream out = getContext().getContentResolver().openOutputStream(data.getData(), "wt")) {
                if (out == null) throw new IOException("no stream");
                out.write(call.getString("json", "").getBytes(StandardCharsets.UTF_8));
                r.put("saved", true);
            } catch (IOException ignored) {
            }
        }
        call.resolve(r);
    }

    @PluginMethod
    public void skinsImport(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        // .json files are labelled differently by different file managers.
        intent.setType("*/*");
        pickerOpen = true;
        startActivityForResult(call, intent, "skinImportPicked");
    }

    @ActivityCallback
    private void skinImportPicked(PluginCall call, ActivityResult result) {
        pickerOpen = false;
        if (call == null) return;
        JSObject r = new JSObject();
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null || data.getData() == null) {
            r.put("cancelled", true);
            call.resolve(r);
            return;
        }
        try (InputStream in = getContext().getContentResolver().openInputStream(data.getData())) {
            if (in == null) throw new IOException("no stream");
            byte[] bytes = readLimited(in, MAX_SKIN_BYTES);
            if (bytes == null) r.put("error", "That file is too big to be a skin.");
            else r.put("text", new String(bytes, StandardCharsets.UTF_8));
        } catch (IOException e) {
            r.put("error", "Couldn't read that file.");
        }
        call.resolve(r);
    }

    @PluginMethod
    public void pickImage(PluginCall call) {
        Intent pick = new Intent(Intent.ACTION_GET_CONTENT);
        pick.setType("image/*");
        pick.addCategory(Intent.CATEGORY_OPENABLE);
        pick.putExtra(Intent.EXTRA_MIME_TYPES, new String[] {"image/png", "image/apng", "image/jpeg", "image/webp", "image/gif"});
        pickerOpen = true;
        startActivityForResult(call, Intent.createChooser(pick, "Choose an image"), "imagePicked");
    }

    @ActivityCallback
    private void imagePicked(PluginCall call, ActivityResult result) {
        pickerOpen = false;
        if (call == null) return;
        JSObject r = new JSObject();
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null || data.getData() == null) {
            r.put("cancelled", true);
            call.resolve(r);
            return;
        }
        Uri uri = data.getData();
        int max = Math.min(MAX_PICKED_IMAGE_BYTES, Math.max(1, call.getInt("maxBytes", MAX_PICKED_IMAGE_BYTES)));
        ContentResolver resolver = getContext().getContentResolver();
        String name = "image";
        try (Cursor c = resolver.query(uri, new String[] {OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst() && !c.isNull(0)) name = c.getString(0);
        } catch (Exception ignored) {
        }
        try (InputStream in = resolver.openInputStream(uri)) {
            if (in == null) throw new IOException("no stream");
            byte[] bytes = readLimited(in, max);
            if (bytes == null) {
                r.put("error", "That image is too big.");
            } else {
                r.put("base64", Base64.encodeToString(bytes, Base64.NO_WRAP));
                r.put("name", name.replace('\r', '_').replace('\n', '_'));
            }
        } catch (IOException e) {
            r.put("error", "Couldn't read that image.");
        }
        call.resolve(r);
    }

    // --------------------------------------------------------- release updates

    private final AtomicBoolean installingRelease = new AtomicBoolean();
    private File pendingApk;
    private volatile JSObject installMetadata;

    private static JSObject githubRateHeaders(Response response) {
        JSObject hints = new JSObject();
        hints.put("retryAfter", response.header("Retry-After"));
        hints.put("remaining", response.header("X-RateLimit-Remaining"));
        hints.put("reset", response.header("X-RateLimit-Reset"));
        return hints;
    }

    private void observeInstallMetadata(Response response) {
        if (response.code() != 403 && response.code() != 429 && response.header("Retry-After") == null
                && response.header("X-RateLimit-Remaining") == null) return;
        JSObject data = new JSObject();
        data.put("ok", response.isSuccessful());
        data.put("status", response.code());
        data.put("githubRateLimit", githubRateHeaders(response));
        String body = "";
        if (response.code() == 403 && response.header("Retry-After") == null
                && !"0".equals(response.header("X-RateLimit-Remaining"))) {
            try { body = response.peekBody(8192).string(); } catch (IOException ignored) { }
        }
        data.put("body", body);
        installMetadata = data;
    }

    private static void installResult(PluginCall call, boolean ok, String message, JSObject metadata) {
        if (call == null) return;
        JSObject result = new JSObject();
        result.put("ok", ok);
        result.put("message", message);
        if (metadata != null) result.put("githubResponse", metadata);
        call.resolve(result);
    }

    private void finishInstallRequest(PluginCall call, boolean ok, String message) {
        pendingApk = null;
        JSObject metadata = installMetadata;
        installMetadata = null;
        installingRelease.set(false);
        installResult(call, ok, message, metadata);
    }

    @PluginMethod
    public void installRelease(PluginCall call) {
        if (!installingRelease.compareAndSet(false, true)) {
            installResult(call, false, "An update is already in progress.", null);
            return;
        }
        Activity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
            finishInstallRequest(call, false, "Return to DGGr and tap Update again.");
            return;
        }
        Context context = getContext().getApplicationContext();
        String tag = call.getString("tag", "");
        new Thread(() -> {
            try {
                File apk = ReleaseApk.prepare(context, plain, tag, this::observeInstallMetadata);
                activity.runOnUiThread(() -> presentVerifiedApk(call, apk));
            } catch (ReleaseApk.Refused e) {
                finishInstallRequest(call, false, e.getMessage());
            } catch (Exception unavailable) {
                finishInstallRequest(call, false, "Couldn’t download and verify the DGGr update. Try again.");
            }
        }, "DGGr APK download").start();
    }

    // Native UI handoff after download and verification; only installRelease is exposed to JavaScript.
    void presentVerifiedApk(PluginCall call, File apk) {
        Activity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed() || Boolean.FALSE.equals(visible)) {
            finishInstallRequest(call, false, "Return to DGGr and tap Update again.");
            return;
        }
        pendingApk = apk;
        if (Build.VERSION.SDK_INT >= 26 && !activity.getPackageManager().canRequestPackageInstalls()) {
            Intent permission = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.fromParts("package", activity.getPackageName(), null));
            try {
                startActivityForResult(call, permission, "installPermissionResult");
            } catch (RuntimeException unavailable) {
                finishInstallRequest(call, false, "Allow DGGr to install apps in Android settings, then tap Update again.");
            }
        } else {
            openReleaseInstaller(call);
        }
    }

    @ActivityCallback
    private void installPermissionResult(PluginCall call, ActivityResult result) {
        if (call == null || pendingApk == null || (Build.VERSION.SDK_INT >= 26 && !getContext().getPackageManager().canRequestPackageInstalls())) {
            finishInstallRequest(call, false, "Allow DGGr to install apps, then return and tap Update again.");
            return;
        }
        openReleaseInstaller(call);
    }

    @SuppressWarnings("deprecation")
    private void openReleaseInstaller(PluginCall call) {
        Context context = getContext();
        try {
            Uri uri = FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", pendingApk);
            Intent install = new Intent(Intent.ACTION_INSTALL_PACKAGE)
                    .setDataAndType(uri, "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            // Restrict this single-file grant to the system's package installer.
            List<ResolveInfo> installers = context.getPackageManager().queryIntentActivities(install,
                    PackageManager.MATCH_SYSTEM_ONLY | PackageManager.MATCH_DEFAULT_ONLY);
            if (installers.isEmpty()) throw new IllegalStateException("no system installer");
            ResolveInfo system = installers.get(0);
            install.setClassName(system.activityInfo.packageName, system.activityInfo.name);
            getActivity().startActivity(install);
            finishInstallRequest(call, true, "Confirm the DGGr update in Android’s installer.");
        } catch (RuntimeException unavailable) {
            finishInstallRequest(call, false, "Couldn’t open the Android package installer. Try again.");
        }
    }

    // -------------------------------------------------------------------- misc

    @PluginMethod
    public void composeDestinyReport(PluginCall call) {
        String body = call.getString("body", "");
        boolean opened = false;
        if (!body.trim().isEmpty() && body.length() <= 12000 && body.indexOf(0) < 0) {
            String crlf = body.replace("\r\n", "\n").replace('\r', '\n').replace("\n", "\r\n");
            Uri draft = Uri.parse("mailto:contact@destiny.gg?subject=" + Uri.encode("Public destiny.gg chat message report")
                    + "&body=" + Uri.encode(crlf));
            try {
                getActivity().startActivity(new Intent(Intent.ACTION_SENDTO, draft));
                opened = true;
            } catch (RuntimeException unavailable) {
                // The user can copy the draft when there is no email app.
            }
        }
        JSObject result = new JSObject();
        result.put("ok", opened);
        call.resolve(result);
    }

    @PluginMethod
    public void openXPost(PluginCall call) {
        String id = call.getString("id", "");
        Activity activity = getActivity();
        if (activity == null || !XEmbedResource.validId(id)) {
            call.resolve(new JSObject().put("ok", false));
            return;
        }
        activity.runOnUiThread(() -> {
            boolean opened = false;
            if (xPost == null && !activity.isFinishing() && !activity.isDestroyed()) {
                xPost = new DggXPost(activity, id, () -> xPost = null);
                opened = xPost.show();
            }
            call.resolve(new JSObject().put("ok", opened));
        });
    }

    @PluginMethod
    public void openUrl(PluginCall call) {
        Uri u = Uri.parse(call.getString("url", ""));
        String scheme = u.getScheme();
        if (!"https".equals(scheme) && !"http".equals(scheme)) {
            call.resolve();
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, u);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
        } catch (Exception ignored) {
            // no browser installed
        }
        call.resolve();
    }

    @PluginMethod
    public void appInfo(PluginCall call) {
        JSObject r = new JSObject();
        String version = "";
        try {
            PackageInfo pi = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            version = pi.versionName;
        } catch (Exception ignored) {
        }
        String webView = "";
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            PackageInfo wv = WebView.getCurrentWebViewPackage();
            if (wv != null) webView = wv.versionName;
        }
        r.put("version", version);
        r.put("webView", webView);
        r.put("visible", Boolean.TRUE.equals(visible));
        call.resolve(r);
    }

    // ----------------------------------------------------------- notifications

    static final String EXTRA_KIND = "dggr.notification.kind";
    static final String EXTRA_NICK = "dggr.notification.nick";
    static final String EXTRA_REF = "dggr.notification.ref";
    private static final String REF_PATTERN = "^[0-9a-f]{32}$";
    /**
     * Notification ids (and their tap intents' request codes) must not repeat
     * after Android restarts the app: a new notification would replace an old
     * one still in the shade, and the old one's tap would open the new one's
     * whisper. Seeded from the clock, kept clear of the service's id 1.
     */
    private int notificationId = 100 + (int) ((System.currentTimeMillis() / 1000) % 1_000_000_000);

    /**
     * A mention or whisper while DGGr is in the background (the web side
     * decides what's notification-worthy and applies the user's settings, like
     * the desktop app's main process).
     */
    @PluginMethod
    public void showNotification(PluginCall call) {
        String kind = "whisper".equals(call.getString("kind")) ? "whisper" : "mention";
        String title = call.getString("title", "");
        String body = call.getString("body", "");
        String nick = call.getString("nick", "");
        String ref = call.getString("ref", "");
        if (ref == null || !ref.matches(REF_PATTERN)) ref = "";
        if (title.isEmpty()) {
            call.resolve();
            return;
        }
        if (title.length() > 120) title = title.substring(0, 120);
        if (body.length() > 500) body = body.substring(0, 500);
        if (nick == null || !nick.matches("^\\w{1,32}$")) nick = "";
        Context ctx = getContext();
        if (Build.VERSION.SDK_INT >= 33
                && ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            call.resolve();
            return;
        }
        String channel = kind.equals("whisper") ? "whispers" : "mentions";
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm != null) {
            NotificationChannel ch = new NotificationChannel(channel,
                    kind.equals("whisper") ? "Whispers" : "Mentions",
                    NotificationManager.IMPORTANCE_HIGH);
            nm.createNotificationChannel(ch);
        }
        Intent open = new Intent(ctx, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra(EXTRA_KIND, kind)
                .putExtra(EXTRA_NICK, nick)
                .putExtra(EXTRA_REF, ref);
        int id = notificationId++;
        if (notificationId < 100) notificationId = 100; // wrapped around
        PendingIntent pending = PendingIntent.getActivity(ctx, id, open,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, channel)
                .setSmallIcon(R.drawable.ic_stat_dggr)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setContentIntent(pending)
                .setAutoCancel(true)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_MESSAGE);
        try {
            NotificationManagerCompat.from(ctx).notify(id, b.build());
        } catch (SecurityException ignored) {
            // permission revoked meanwhile
        }
        call.resolve();
    }

    /**
     * The notification that started the app, if Android had closed it: tapping a
     * notification then starts a fresh activity (handleOnNewIntent isn't called).
     * Returned once.
     */
    @PluginMethod
    public void takeLaunchNotification(PluginCall call) {
        JSObject r = new JSObject();
        Intent intent = getActivity() == null ? null : getActivity().getIntent();
        if (intent != null && intent.hasExtra(EXTRA_KIND)) {
            r.put("kind", "whisper".equals(intent.getStringExtra(EXTRA_KIND)) ? "whisper" : "mention");
            String nick = intent.getStringExtra(EXTRA_NICK);
            if (nick != null && nick.matches("^\\w{1,32}$")) r.put("nick", nick);
            intent.removeExtra(EXTRA_KIND);
            intent.removeExtra(EXTRA_NICK);
            intent.removeExtra(EXTRA_REF);
        }
        call.resolve(r);
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (intent == null || !intent.hasExtra(EXTRA_KIND)) return;
        JSObject e = new JSObject();
        e.put("kind", intent.getStringExtra(EXTRA_KIND));
        String nick = intent.getStringExtra(EXTRA_NICK);
        if (nick != null && !nick.isEmpty()) e.put("nick", nick);
        String ref = intent.getStringExtra(EXTRA_REF);
        if (ref != null && ref.matches(REF_PATTERN)) e.put("ref", ref);
        notifyListeners("notificationClick", e);
    }

    // ---------------------------------------------------------------- network

    private ConnectivityManager.NetworkCallback networkCallback;
    /** The default network the last callback reported (null after a loss). */
    private Network defaultNetwork;
    /** The first callback reports the network we started on: not a change. */
    private boolean networkSeen = false;

    private boolean isOnline() {
        ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm == null) return true;
        try {
            return cm.getActiveNetwork() != null;
        } catch (SecurityException e) {
            return true; // can't tell: behave as before (retries)
        }
    }

    /**
     * Network loss and return, so the chat doesn't retry while there's no
     * network (each retry fetches the chat page and opens a socket) and
     * connects as soon as it's back.
     */
    private void watchNetwork() {
        ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm == null || networkCallback != null) return;
        networkCallback = new ConnectivityManager.NetworkCallback() {
            @Override
            public void onAvailable(@NonNull Network network) {
                // A different default network (Wi-Fi to mobile data, or back after a
                // loss): an open socket still belongs to the old one and dies
                // without either side noticing until a ping fails. The page reconnects.
                boolean changed;
                synchronized (wsLock) {
                    changed = networkSeen && !network.equals(defaultNetwork);
                    networkSeen = true;
                    defaultNetwork = network;
                }
                emitNetwork(true, changed);
            }

            @Override
            public void onLost(@NonNull Network network) {
                // The default network is gone and none replaced it (a switch, Wi-Fi to
                // mobile data, arrives as onAvailable instead). Don't ask getActiveNetwork()
                // here: it can still return the network that was just lost.
                synchronized (wsLock) {
                    if (network.equals(defaultNetwork)) defaultNetwork = null;
                }
                emitNetwork(false, false);
            }
        };
        try {
            cm.registerDefaultNetworkCallback(networkCallback);
        } catch (RuntimeException e) {
            networkCallback = null; // no permission or too many callbacks: the chat just keeps retrying
        }
    }

    private void emitNetwork(boolean online, boolean changed) {
        JSObject e = new JSObject();
        e.put("online", online);
        e.put("changed", changed);
        notifyListeners("network", e);
    }

    @PluginMethod
    public void networkState(PluginCall call) {
        watchNetwork();
        JSObject r = new JSObject();
        r.put("online", isOnline());
        call.resolve(r);
    }

    // ------------------------------------------------------------- background

    /**
     * Called by the web side with the user's choice (on start and when it
     * changes). The notification permission is asked for only when the user
     * turns the option on (`ask`), not on every start: a refusal would bring
     * the dialog back each time, and a page rebuilt in the background must not
     * show one at all.
     */
    @PluginMethod
    public void setBackgroundMode(PluginCall call) {
        stayConnected = Boolean.TRUE.equals(call.getBoolean("stayConnected", false));
        boolean ask = Boolean.TRUE.equals(call.getBoolean("ask", false));
        if (stayConnected && ask && Boolean.TRUE.equals(visible) && Build.VERSION.SDK_INT >= 33 && getActivity() != null
                && ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            // The required "connected" notification; the service runs even if the user says no.
            ActivityCompat.requestPermissions(getActivity(), new String[] {Manifest.permission.POST_NOTIFICATIONS}, 7310);
        }
        if (!stayConnected) ChatConnectionService.stop(getContext());
        call.resolve();
    }

    @Override
    protected void handleOnPause() {
        super.handleOnPause();
        // Start the service while DGGr is still in front: Android refuses
        // foreground-service starts from the background. A pause that doesn't
        // end in leaving (a system dialog) stops it again on resume.
        if (stayConnected && !pickerOpen) ChatConnectionService.start(getContext());
    }

    /**
     * Leaving happens on stop, not on pause: a permission dialog or the
     * recents screen only pauses DGGr while the chat is still on screen, and
     * closing the connection for those meant a reconnect (and a fresh login)
     * every time.
     */
    @Override
    protected void handleOnStop() {
        super.handleOnStop();
        visible = false;
        if (pickerOpen) return;
        if (!stayConnected) {
            // Default: no background connection. Close it now; the web side reconnects on return.
            paused = true;
            synchronized (wsLock) {
                generation++;
                if (socket != null) socket.close(1000, null);
                socket = null;
            }
        }
        // The page must know it's in the background: that's when it may notify.
        // Kept if the page isn't listening yet (it's still loading after a rebuild).
        notifyListeners("appState", appState(false), true);
    }

    private static JSObject appState(boolean active) {
        JSObject e = new JSObject();
        e.put("active", active);
        return e;
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        boolean reopened = Boolean.FALSE.equals(visible);
        visible = true;
        ChatConnectionService.stop(getContext());
        boolean wasPaused = paused;
        paused = false;
        JSObject e = appState(true);
        e.put("wasPaused", wasPaused);
        e.put("reopened", reopened);
        synchronized (wsLock) {
            // How long the open socket has been silent. After hours away (Doze,
            // a network change) it can be dead without either side noticing yet;
            // OkHttp's ping would only tell in up to a minute. The page decides.
            if (socket != null && lastFrameAt > 0) e.put("silentMs", SystemClock.elapsedRealtime() - lastFrameAt);
        }
        notifyListeners("appState", e, true);
    }

    /**
     * The page's renderer is gone and the activity is being rebuilt
     * (MainActivity). Close the connection now, so nothing more is sent to the
     * dead web view before it's destroyed; the new page connects again.
     */
    void pageGone() {
        if (websiteLogin != null) websiteLogin.cancel();
        synchronized (wsLock) {
            generation++;
            if (socket != null) socket.cancel();
            socket = null;
        }
    }

    @Override
    protected void handleOnDestroy() {
        if (xPost != null) xPost.close();
        if (websiteLogin != null) websiteLogin.cancel();
        // A rebuild (MainActivity's recreate) keeps the background state and,
        // with "Stay connected", the service: the new page connects again.
        boolean rebuilding = getActivity() != null && getActivity().isChangingConfigurations();
        if (rebuilding) {
            carriedVisible = Boolean.TRUE.equals(visible);
            carriedPaused = paused;
        }
        if (!rebuilding || !stayConnected) ChatConnectionService.stop(getContext());
        if (networkCallback != null) {
            ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            try {
                if (cm != null) cm.unregisterNetworkCallback(networkCallback);
            } catch (RuntimeException ignored) {
                // already gone
            }
            networkCallback = null;
        }
        synchronized (wsLock) {
            generation++;
            if (socket != null) socket.cancel();
            socket = null;
        }
        super.handleOnDestroy();
    }
}
