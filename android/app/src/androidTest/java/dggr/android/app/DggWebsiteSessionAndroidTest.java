package dggr.android.app;

import android.content.Context;
import android.content.SharedPreferences;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.Test;
import org.junit.runner.RunWith;

import okhttp3.MediaType;
import okhttp3.Protocol;
import okhttp3.Response;
import okhttp3.ResponseBody;

import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public class DggWebsiteSessionAndroidTest {
    @Test public void guestAndUnauthenticatedResponsesDoNotValidate() throws Exception {
        DggWebsiteSession candidate = DggWebsiteSession.fromCookies("sid=fake-guest-session");
        try (Response rejected = response(candidate, "{}", 403).build();
             Response noAccount = response(candidate, "{\"success\":true}", 200).build();
             Response failed = response(candidate, "{\"success\":false,\"data\":{\"nick\":\"TestUser\"}}", 200).build()) {
            assertNull(candidate.verified(rejected));
            assertNull(candidate.verified(noAccount));
            assertNull(candidate.verified(failed));
        }
    }

    @Test public void verifiedWebsiteSessionReplacesTheKeyAndKeepsRememberMeAfterRestart() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        SharedPreferences prefs = context.getSharedPreferences("dggr_website_session_test", Context.MODE_PRIVATE);
        prefs.edit().clear().commit();
        try {
            DggCookieJar jar = new DggCookieJar(prefs);
            jar.set(DggCookieJar.KEY_COOKIE, "fake-key-only", 1);
            DggWebsiteSession candidate = DggWebsiteSession.fromCookies("sid=fake-old; rememberme=fake-remembered");
            try (Response verified = response(candidate, "{\"data\":{\"nick\":\"TestUser\"}}", 200)
                    .addHeader("Set-Cookie", "sid=fake-refreshed; Domain=destiny.gg; Path=/; Secure; HttpOnly")
                    .build()) {
                DggWebsiteSession session = candidate.verified(verified);
                assertNotNull(session);
                assertTrue(jar.replaceWebsiteSession(session));
            }
            assertEquals("sid=fake-refreshed; rememberme=fake-remembered", jar.chatCookieHeader());
            DggCookieJar restored = new DggCookieJar(prefs);
            assertEquals("session", restored.savedLogin());
            assertEquals("rememberme=fake-remembered", restored.chatCookieHeader());
            restored.remove("sid", "rememberme", DggCookieJar.KEY_COOKIE);
            assertNull(new DggCookieJar(prefs).savedLogin());
        } finally {
            prefs.edit().clear().commit();
        }
    }

    private static Response.Builder response(DggWebsiteSession session, String json, int code) {
        return new Response.Builder().request(session.verificationRequest()).code(code)
                .protocol(Protocol.HTTP_1_1).message("Fixture")
                .body(ResponseBody.create(json, MediaType.get("application/json")));
    }
}
