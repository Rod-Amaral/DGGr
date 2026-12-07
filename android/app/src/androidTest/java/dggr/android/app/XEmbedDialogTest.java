package dggr.android.app;

import android.os.SystemClock;
import android.webkit.WebView;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.webkit.WebViewFeature;

import org.junit.Assume;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Protocol;
import okhttp3.Response;
import okhttp3.ResponseBody;

import static androidx.test.espresso.Espresso.onView;
import static androidx.test.espresso.action.ViewActions.click;
import static androidx.test.espresso.matcher.RootMatchers.isDialog;
import static androidx.test.espresso.matcher.ViewMatchers.isAssignableFrom;
import static androidx.test.espresso.matcher.ViewMatchers.withText;
import static org.junit.Assert.*;

/** Exercises the packaged page, isolation, fallback, and native dismissal. All X requests are fixtures. */
@RunWith(AndroidJUnit4.class)
public class XEmbedDialogTest {
    private String widgetState() throws InterruptedException {
        CountDownLatch read = new CountDownLatch(1);
        AtomicReference<String> result = new AtomicReference<>("");
        onView(isAssignableFrom(WebView.class)).inRoot(isDialog()).check((view, missing) -> {
            if (missing != null) throw missing;
            ((WebView) view).evaluateJavascript(
                    "JSON.stringify([location.href,document.getElementById('status')?.textContent,"
                            + "document.getElementById('post')?.dataset.fixture])",
                    value -> { result.set(value); read.countDown(); });
        });
        assertTrue(read.await(3, TimeUnit.SECONDS));
        return result.get();
    }

    @Test public void showsOfficialWidgetOptionsInAnIsolatedPageAndClosesIt() throws Exception {
        Assume.assumeTrue(WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)
                && WebViewFeature.isFeatureSupported(WebViewFeature.DELETE_BROWSING_DATA));
        String script = "window.twttr = {ready: cb => cb({widgets: {createTweet: (id, host, options) => {"
                + "if(id !== '12345' || options.dnt !== true || window.Capacitor || window.androidBridge || window.dggDesktop) throw Error();"
                + "window.addEventListener('message', e => { if(e.origin === 'https://platform.twitter.com' && e.data === 'fixture-rendered') host.dataset.fixture = 'verified-child'; });"
                + "const frame = document.createElement('iframe'); frame.src = 'https://platform.twitter.com/embed-local-fixture';"
                + "host.append(frame); return Promise.resolve(frame); }}})};";
        String frame = "<!doctype html><meta charset=utf-8><p id=result></p><script>"
                + "if (!window.Capacitor && !window.androidBridge && !window.dggDesktop) "
                + "{ document.getElementById('result').textContent = 'Verified local X widget'; parent.postMessage('fixture-rendered','*'); }</script>";
        AtomicInteger loaderRequests = new AtomicInteger();
        AtomicInteger frameRequests = new AtomicInteger();
        XEmbedResource resources = new XEmbedResource(new OkHttpClient.Builder().addInterceptor(chain -> {
            String url = chain.request().url().toString();
            boolean loader = url.equals("https://platform.twitter.com/widgets.js");
            boolean post = url.equals("https://platform.twitter.com/embed-local-fixture");
            if (loader) loaderRequests.incrementAndGet();
            if (post) frameRequests.incrementAndGet();
            return new Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1)
                    .code(loader || post ? 200 : 403).message("Fixture").body(ResponseBody.create(loader ? script : post ? frame : "",
                            MediaType.get(loader ? "application/javascript; charset=utf-8" : "text/html; charset=utf-8"))).build();
        }));
        CountDownLatch closed = new CountDownLatch(1);
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            scenario.onActivity(activity -> assertTrue(new DggXPost(activity, "12345", closed::countDown, resources).show()));
            String state = "";
            long end = SystemClock.elapsedRealtime() + 12000;
            do {
                state = widgetState();
                if (state.contains("verified-child")) break;
                SystemClock.sleep(100);
            } while (SystemClock.elapsedRealtime() < end);
            assertTrue("Widget state: " + state + "; loader=" + loaderRequests.get() + "; frame=" + frameRequests.get(),
                    state.contains("verified-child"));
            assertEquals(1, loaderRequests.get());
            assertEquals(1, frameRequests.get());
            onView(withText("Close")).inRoot(isDialog()).perform(click());
            assertTrue(closed.await(5, TimeUnit.SECONDS));
        } finally { resources.close(); }
    }
}
