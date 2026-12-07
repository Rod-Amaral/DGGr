package dggr.android.app;

import org.junit.Test;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import okhttp3.OkHttpClient;
import okhttp3.Protocol;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.ResponseBody;

import static org.junit.Assert.*;

public class XEmbedResourceTest {
    @Test public void restrictsIdsResourcesAndUserNavigation() {
        assertTrue(XEmbedResource.validId("18446744073709551615"));
        for (String id : new String[]{null, "", "123?x", "123/4", "１２３", "123456789012345678901"}) {
            assertFalse(XEmbedResource.validId(id));
        }
        for (String url : new String[]{"https://platform.twitter.com/js/tweet.js", "https://cdn.syndication.twimg.com/a",
                "https://x.com:443/i/status/2", "https://video.twimg.com/clip", "https://PBS.TWIMG.COM/img"}) {
            assertTrue(url, XEmbedResource.provider(url));
        }
        for (String url : new String[]{"https://twitter.com.unrelated.test/a", "https://notx.com", "https://localhost.twitter.com:8444",
                "http://platform.twitter.com/widgets.js", "https://u@x.com/post", "https://x.com:8443", XEmbedResource.PAGE,
                "https://t.co/a", "file:///android_asset/x-embed.html", "intent://x", "data:text/html,test"}) {
            assertFalse(url, XEmbedResource.provider(url));
        }
        assertTrue(XEmbedResource.browserLink("https://t.co/from-a-post"));
        assertTrue(XEmbedResource.browserLink("https://x.com/i/status/123"));
        assertFalse(XEmbedResource.browserLink("https://user@t.co/a"));
        assertTrue(XEmbedResource.browserLink("https://example.net/a-clicked-link"));
        assertFalse(XEmbedResource.browserLink("https://example.net:8443/path"));
        assertFalse(XEmbedResource.browserLink(XEmbedResource.PAGE));
        assertFalse(XEmbedResource.browserLink("intent://x"));
    }

    @Test public void enforcesEveryRedirectWithoutForwardingCredentials() throws IOException {
        List<Request> requests = new ArrayList<>();
        XEmbedResource resources = new XEmbedResource(new OkHttpClient.Builder().addInterceptor(chain -> {
            Request request = chain.request();
            requests.add(request);
            Response.Builder response = new Response.Builder().request(request).protocol(Protocol.HTTP_1_1)
                    .body(ResponseBody.create("test fixture", null));
            if (request.url().host().equals("platform.twitter.com"))
                return response.code(302).message("Found").header("Location", "https://pbs.twimg.com/photo").build();
            return response.code(206).message("Partial Content").build();
        }));
        Map<String,String> headers = new HashMap<>();
        headers.put("Cookie", "test-cookie");
        headers.put("Authorization", "ignore");
        headers.put("X-Requested-With", "private.package");
        headers.put("Accept", "image/avif");
        headers.put("Range", "bytes=0-64");
        headers.put("Origin", XEmbedResource.ORIGIN);
        try (Response response = resources.get("GET", "https://platform.twitter.com/photo", headers)) {
            assertEquals(206, response.code());
            assertEquals(2, requests.size());
            for (Request req : requests) {
                assertNull(req.header("Cookie")); assertNull(req.header("Authorization")); assertNull(req.header("X-Requested-With"));
                assertEquals("image/avif",req.header("Accept")); assertEquals("bytes=0-64",req.header("Range"));
                assertEquals(XEmbedResource.ORIGIN,req.header("Origin"));
            }
        } finally { resources.close(); }
    }

    @Test public void blocksExternalRedirectsBeforeFetchingThemAndDeniesFormPosts() {
        List<String> requests = new ArrayList<>();
        XEmbedResource resources = new XEmbedResource(new OkHttpClient.Builder().addInterceptor(chain -> {
            requests.add(chain.request().url().toString());
            return new Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1)
                    .code(307).message("Redirect").body(ResponseBody.create("", null))
                    .header("Location", "https://unrelated.test/").build();
        }));
        String start = "https://platform.twitter.com/widget";
        try {
            assertThrows(IOException.class, () -> resources.get("POST", start, Collections.emptyMap()));
            assertTrue(requests.isEmpty());
            assertThrows(IOException.class, () -> resources.get("GET", start, Collections.emptyMap()));
            assertEquals(Collections.singletonList(start), requests);
        } finally { resources.close(); }
    }
}
