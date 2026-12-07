package dggr.android.app;

import java.io.IOException;
import java.net.URI;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

import okhttp3.HttpUrl;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;

/** Network boundary of the guest X WebView, independent of DGGr's authenticated HTTP client. */
final class XEmbedResource {
    static final String ORIGIN = "https://dggr-x-embed.invalid";
    static final String PAGE = ORIGIN + "/x-embed.html";
    static final String SCRIPT = ORIGIN + "/x-embed.js";
    private static final Pattern ID = Pattern.compile("[0-9]{1,20}");
    private final OkHttpClient client;

    XEmbedResource(OkHttpClient.Builder builder) {
        client = builder.followRedirects(false).followSslRedirects(false)
                .callTimeout(30, TimeUnit.SECONDS).build();
    }

    static boolean validId(String id) { return id != null && ID.matcher(id).matches(); }

    private static String httpsHost(String raw) {
        try {
            URI url = URI.create(raw);
            if (!"https".equalsIgnoreCase(url.getScheme()) || url.getHost() == null || url.getRawUserInfo() != null
                    || (url.getPort() != -1 && url.getPort() != 443)) return null;
            return url.getHost().toLowerCase(Locale.ROOT);
        } catch (IllegalArgumentException | NullPointerException malformed) {
            return null;
        }
    }

    static boolean provider(String raw) {
        String host = httpsHost(raw);
        if (host == null || host.startsWith("localhost.")) return false;
        return host.equals("twitter.com") || host.endsWith(".twitter.com")
                || host.equals("x.com") || host.endsWith(".x.com")
                || host.equals("twimg.com") || host.endsWith(".twimg.com");
    }

    /** The user may follow ordinary links to other sites in the system browser. */
    static boolean browserLink(String url) {
        String host = httpsHost(url);
        return host != null && !host.equals("dggr-x-embed.invalid");
    }

    /** WebViewClient alone only sees the first URL in a redirect chain. Never send a redirect to a new service. */
    Response get(String method, String url, Map<String, String> headers) throws IOException {
        if (!(method.equals("GET") || method.equals("HEAD")) || !provider(url)) throw new IOException("Blocked");
        HttpUrl target = HttpUrl.get(url);
        for (int hop = 0; hop <= 5; hop++) {
            Request.Builder request = new Request.Builder().url(target).method(method, null);
            // Preserve fetch/CORS semantics, content negotiation, and the player's partial media requests.
            // OkHttp handles compression, connection headers and decompression for the WebView.
            for (Map.Entry<String, String> header : headers.entrySet()) {
                String name = header.getKey().toLowerCase(Locale.ROOT);
                if (name.equals("user-agent") || name.equals("accept") || name.equals("accept-language")
                        || name.equals("range") || name.equals("origin") || name.equals("referer")
                        || name.startsWith("sec-fetch-")) request.header(name, header.getValue());
            }
            Response response = client.newCall(request.build()).execute();
            if (!response.isRedirect()) return response;
            String location = response.header("Location");
            response.close();
            HttpUrl next = location == null ? null : target.resolve(location);
            if (next == null || !provider(next.toString())) throw new IOException("Blocked redirect");
            target = next;
        }
        throw new IOException("Too many redirects");
    }

    void close() {
        client.dispatcher().cancelAll();
        client.connectionPool().evictAll();
    }
}
