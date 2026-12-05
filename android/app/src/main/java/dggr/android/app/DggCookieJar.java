package dggr.android.app;

import android.content.Context;
import android.content.SharedPreferences;

import androidx.annotation.NonNull;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import okhttp3.Cookie;
import okhttp3.CookieJar;
import okhttp3.HttpUrl;

/**
 * The app's destiny.gg cookie store (the Android counterpart of the desktop
 * app's persist:dgg session). Only destiny.gg cookies are kept or sent.
 * Cookies with an expiry are saved in app-private storage and survive a
 * restart; session cookies live only in memory, like in a browser.
 */
final class DggCookieJar implements CookieJar {
    static final String KEY_COOKIE = "authtoken";
    private static final String PREFS = "dggr_cookies";
    private static final String PREFS_KEY = "cookies";

    private final SharedPreferences prefs;
    private final Map<String, Cookie> cookies = new LinkedHashMap<>();

    private static DggCookieJar shared;

    /**
     * The one jar for the app process. The activity (and the plugin with it) can
     * be rebuilt while the process lives on (MainActivity, after Android
     * reclaimed the web view's renderer, or a configuration change). A jar per
     * plugin would drop the in-memory session cookies (`sid`) on every rebuild,
     * and two jars alive at once could write over each other's saved cookies.
     */
    static synchronized DggCookieJar shared(Context context) {
        if (shared == null) {
            shared = new DggCookieJar(context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE));
        }
        return shared;
    }

    DggCookieJar(SharedPreferences prefs) {
        this.prefs = prefs;
        load();
    }

    static boolean isDggHost(String host) {
        return host.equals("destiny.gg") || host.endsWith(".destiny.gg");
    }

    private static String id(Cookie c) {
        return c.name() + "|" + c.domain() + "|" + c.path();
    }

    @Override
    public synchronized void saveFromResponse(@NonNull HttpUrl url, @NonNull List<Cookie> list) {
        if (!isDggHost(url.host())) return;
        long now = System.currentTimeMillis();
        for (Cookie c : list) {
            if (c.expiresAt() <= now) cookies.remove(id(c));
            else cookies.put(id(c), c);
        }
        persist();
    }

    @NonNull
    @Override
    public synchronized List<Cookie> loadForRequest(@NonNull HttpUrl url) {
        List<Cookie> out = new ArrayList<>();
        if (!isDggHost(url.host())) return out;
        long now = System.currentTimeMillis();
        for (Iterator<Cookie> it = cookies.values().iterator(); it.hasNext(); ) {
            Cookie c = it.next();
            if (c.expiresAt() <= now) it.remove();
            else if (c.matches(url)) out.add(c);
        }
        return out;
    }

    private static Cookie loginCookie(String name, String value, long days) {
        Cookie.Builder builder = new Cookie.Builder()
                .name(name)
                .value(value)
                .domain("destiny.gg")
                .path("/")
                .secure()
                .httpOnly();
        if (days > 0) builder.expiresAt(System.currentTimeMillis() + days * 86_400_000L);
        return builder.build();
    }

    /** Sets a persistent destiny.gg-wide cookie. */
    synchronized void set(String name, String value, long days) {
        Cookie c = loginCookie(name, value, days);
        cookies.put(id(c), c);
        persist();
    }

    synchronized boolean replaceWebsiteSession(DggWebsiteSession session) {
        Map<String, Cookie> previous = new LinkedHashMap<>(cookies);
        cookies.values().removeIf(cookie -> "sid".equals(cookie.name()) || "rememberme".equals(cookie.name())
                || KEY_COOKIE.equals(cookie.name()));
        // A website sid is session-only. The remembered login renews it after a restart.
        // WebView exports values without expiry; use the manual import bound for rememberme.
        if (!session.sid.isEmpty()) {
            Cookie c = loginCookie("sid", session.sid, 0);
            cookies.put(id(c), c);
        }
        if (!session.rememberMe.isEmpty()) {
            Cookie c = loginCookie("rememberme", session.rememberMe, 365);
            cookies.put(id(c), c);
        }
        if (persist()) return true;
        cookies.clear();
        cookies.putAll(previous);
        persist();
        return false;
    }

    synchronized void remove(String... names) {
        for (Iterator<Cookie> it = cookies.values().iterator(); it.hasNext(); ) {
            Cookie c = it.next();
            for (String n : names) {
                if (c.name().equals(n)) {
                    it.remove();
                    break;
                }
            }
        }
        persist();
    }

    /**
     * Cookie header for the chat websocket. The chat server reads `sid` before
     * `authtoken`, so with a login key saved only the key is sent (mirrors
     * src/main/auth-cookies.ts).
     */
    synchronized String chatCookieHeader() {
        List<Cookie> list = loadForRequest(HttpUrl.get("https://chat.destiny.gg/ws"));
        boolean hasKey = false;
        for (Cookie c : list) if (c.name().equals(KEY_COOKIE) && !c.value().isEmpty()) hasKey = true;
        StringBuilder sb = new StringBuilder();
        for (Cookie c : list) {
            if (hasKey && (c.name().equals("sid") || c.name().equals("rememberme"))) continue;
            if (sb.length() > 0) sb.append("; ");
            sb.append(c.name()).append('=').append(c.value());
        }
        return sb.toString();
    }

    /** "key", "session" or null: only logins that survive a restart count (auth-cookies.ts › savedLogin). */
    synchronized String savedLogin() {
        List<Cookie> list = loadForRequest(HttpUrl.get("https://chat.destiny.gg/ws"));
        String result = null;
        for (Cookie c : list) {
            if (c.value().isEmpty()) continue;
            if (c.name().equals(KEY_COOKIE)) return "key";
            if (c.name().equals("rememberme") || (c.name().equals("sid") && c.persistent())) result = "session";
        }
        return result;
    }

    private void load() {
        try {
            JSONArray arr = new JSONArray(prefs.getString(PREFS_KEY, "[]"));
            long now = System.currentTimeMillis();
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.getJSONObject(i);
                long expires = o.getLong("expiresAt");
                if (expires <= now) continue;
                Cookie.Builder b = new Cookie.Builder()
                        .name(o.getString("name"))
                        .value(o.getString("value"))
                        .path(o.getString("path"))
                        .expiresAt(expires);
                if (o.getBoolean("hostOnly")) b.hostOnlyDomain(o.getString("domain"));
                else b.domain(o.getString("domain"));
                if (o.getBoolean("secure")) b.secure();
                if (o.getBoolean("httpOnly")) b.httpOnly();
                Cookie c = b.build();
                cookies.put(id(c), c);
            }
        } catch (Exception ignored) {
            cookies.clear();
        }
    }

    private boolean persist() {
        JSONArray arr = new JSONArray();
        try {
            for (Cookie c : cookies.values()) {
                if (!c.persistent()) continue;
                JSONObject o = new JSONObject();
                o.put("name", c.name());
                o.put("value", c.value());
                o.put("domain", c.domain());
                o.put("path", c.path());
                o.put("expiresAt", c.expiresAt());
                o.put("hostOnly", c.hostOnly());
                o.put("secure", c.secure());
                o.put("httpOnly", c.httpOnly());
                arr.put(o);
            }
        } catch (Exception ignored) {
            return false;
        }
        // commit(), not apply(): a saved login must survive the app being killed right after.
        return prefs.edit().putString(PREFS_KEY, arr.toString()).commit();
    }
}
