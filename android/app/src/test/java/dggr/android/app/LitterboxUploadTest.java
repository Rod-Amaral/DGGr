package dggr.android.app;

import org.junit.Test;

import okhttp3.MediaType;
import okhttp3.Request;
import okhttp3.RequestBody;

import static org.junit.Assert.*;

public class LitterboxUploadTest {
    @Test public void identifiesOnlyPostExchangesToTheLitterboxUploadEndpoint() {
        String api = "https://litterbox.catbox.moe/resources/internals/api.php";
        Request original = new Request.Builder()
                .url(api + "?time=1h")
                .post(RequestBody.create(new byte[]{1}, MediaType.get("image/png")))
                .header("User-Agent", "normal browser")
                .build();
        Request upload = DggNativePlugin.identifyLitterboxUpload(original);
        assertEquals("DGGr", upload.header("User-Agent"));
        assertSame(original.body(), upload.body());
        // OkHttp builds follow-ups from the original application request, not the rewritten network request.
        assertEquals("normal browser", original.header("User-Agent"));
        Request read = original.newBuilder().get().build();
        assertSame(read, DggNativePlugin.identifyLitterboxUpload(read));
        for (String url : new String[] {
                "https://femboy.beauty/api/upload", "https://litterbox.catbox.moe/",
                "https://litterbox.catbox.moe:8443/resources/internals/api.php",
                "http://litterbox.catbox.moe/resources/internals/api.php",
                "https://litterbox.catbox.moe.other.example/resources/internals/api.php"
        }) {
            Request followUp = original.newBuilder().url(url).build();
            assertSame(url, followUp, DggNativePlugin.identifyLitterboxUpload(followUp));
        }
    }
}
