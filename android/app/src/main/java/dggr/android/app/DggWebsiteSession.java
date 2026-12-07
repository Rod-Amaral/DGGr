package dggr.android.app;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.net.URI;
import java.util.Arrays;
import java.util.Locale;
import java.util.regex.Pattern;

import okhttp3.Cookie;
import okhttp3.HttpUrl;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.ResponseBody;

/** The two destiny.gg credentials the native chat client can use after website sign-in. */
final class DggWebsiteSession {
    static final String ORIGIN = "https://www.destiny.gg";
    static final String LOGIN_URL = ORIGIN + "/login?follow=/profile";
    private static final HttpUrl ACCOUNT_URL = HttpUrl.get(ORIGIN + "/api/chat/me");
    // Login-page navigation only. The chat HTTP proxy keeps its separate allowlist.
    private static final String[] PROVIDERS = {
            "twitch.tv", "kick.com", "reddit.com", "x.com", "twitter.com", "discord.com"
    };
    // RFC 6265 cookie octets. Reject values that cannot safely occur in a Cookie header.
    private static final Pattern COOKIE_VALUE = Pattern.compile(
            "^[\\x21\\x23-\\x2b\\x2d-\\x3a\\x3c-\\x5b\\x5d-\\x7e]{1,4096}$");

    final String sid;
    final String rememberMe;

    private DggWebsiteSession(String sid, String rememberMe) {
        this.sid = sid;
        this.rememberMe = rememberMe;
    }

    static final String GOOGLE_HANDOFF = "dggr-login://google/";

    static boolean googleLogin(String url) {
        if (GOOGLE_HANDOFF.equals(url)) return true;
        try {
            URI uri = URI.create(url);
            if (!("https".equalsIgnoreCase(uri.getScheme()) || "http".equalsIgnoreCase(uri.getScheme())) || uri.getHost() == null) return false;
            String host = uri.getHost().toLowerCase(Locale.ROOT);
            if (host.endsWith(".")) host = host.substring(0, host.length() - 1);
            return host.equals("accounts.google.com") || host.endsWith(".accounts.google.com");
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    static String loginHost(String url) {
        URI uri;
        try {
            uri = URI.create(url);
        } catch (IllegalArgumentException e) {
            return null;
        }
        if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getRawUserInfo() != null
                || (uri.getPort() != -1 && uri.getPort() != 443) || uri.getHost() == null) return null;
        String host = uri.getHost().toLowerCase(Locale.ROOT);
        if (isDestiny(host)) return host;
        return Arrays.stream(PROVIDERS).anyMatch(domain -> host.equals(domain) || host.endsWith("." + domain))
                ? host : null;
    }

    private static boolean isDestiny(String host) {
        return "www.destiny.gg".equals(host) || "destiny.gg".equals(host);
    }

    static boolean isDestinyPage(String url, String path) {
        if (!isDestiny(loginHost(url))) return false;
        String actualPath = URI.create(url).getRawPath();
        return actualPath.equals(path) || actualPath.startsWith(path + "/");
    }

    static DggWebsiteSession fromCookies(String header) {
        String sid = "";
        String rememberMe = "";
        if (header != null) {
            for (String pair : header.split(";")) {
                int equals = pair.indexOf('=');
                if (equals < 0) continue;
                String name = pair.substring(0, equals).trim();
                String value = usableCookie(pair.substring(equals + 1).trim());
                if ("sid".equals(name) && sid.isEmpty()) sid = value;
                if ("rememberme".equals(name) && rememberMe.isEmpty()) rememberMe = value;
            }
        }
        return sid.isEmpty() && rememberMe.isEmpty() ? null : new DggWebsiteSession(sid, rememberMe);
    }

    private static String usableCookie(String value) {
        return COOKIE_VALUE.matcher(value).matches() ? value : "";
    }

    Request verificationRequest() {
        String cookies = sid.isEmpty() ? "" : "sid=" + sid;
        if (!rememberMe.isEmpty()) cookies += (cookies.isEmpty() ? "" : "; ") + "rememberme=" + rememberMe;
        return new Request.Builder().url(ACCOUNT_URL)
                .header("Accept", "application/json")
                .header("Cookie", cookies)
                .build();
    }

    /** A guest can also have a sid. Only a verified account can replace the existing login. */
    DggWebsiteSession verified(Response response) throws IOException, JSONException {
        ResponseBody body = response.body();
        if (!response.isSuccessful() || body == null) return null;
        JSONObject account = new JSONObject(body.string());
        if (!account.optBoolean("success", true)) return null;
        JSONObject data = account.optJSONObject("data");
        if (data != null) account = data;
        Object nick = account.opt("nick");
        if (!(nick instanceof String) || ((String) nick).trim().isEmpty()) nick = account.opt("username");
        if (!(nick instanceof String) || ((String) nick).trim().isEmpty()) return null;

        // The account check can renew sid (including a session restored from rememberme).
        String verifiedSid = sid;
        String verifiedRememberMe = rememberMe;
        for (Cookie cookie : Cookie.parseAll(ACCOUNT_URL, response.headers())) {
            String value = cookie.expiresAt() <= System.currentTimeMillis() ? "" : usableCookie(cookie.value());
            if ("sid".equals(cookie.name())) verifiedSid = value;
            if ("rememberme".equals(cookie.name())) verifiedRememberMe = value;
        }
        return verifiedSid.isEmpty() && verifiedRememberMe.isEmpty() ? null
                : new DggWebsiteSession(verifiedSid, verifiedRememberMe);
    }
}
