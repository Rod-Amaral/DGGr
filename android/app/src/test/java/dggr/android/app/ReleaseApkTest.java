package dggr.android.app;

import org.junit.Test;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import okhttp3.HttpUrl;
import static org.junit.Assert.*;

public class ReleaseApkTest {
    @Test public void onlyNewerStableVersionTagsQualify() {
        assertTrue(ReleaseApk.newer("v10.0.0", "9.9.9"));
        assertTrue(ReleaseApk.newer("v2.1.0", "2.0.9"));
        assertTrue(ReleaseApk.newer("v2.0.11", "2.0.2"));
        for (String tag : new String[] {null, "bad", "v1.9.9", "v2.0.0", "v2.0.1-rc1", "v2.0.1/file"}) {
            assertFalse(ReleaseApk.newer(tag, "2.0.0"));
        }
    }

    @Test public void downloadsOnlyFollowGitHubAssetRedirects() {
        assertTrue(ReleaseApk.assetRedirect(HttpUrl.get("https://release-assets.githubusercontent.com/asset?sig=123")));
        assertTrue(ReleaseApk.assetRedirect(HttpUrl.get("https://objects.githubusercontent.com/asset")));
        for (String url : new String[] {"http://release-assets.githubusercontent.com/a", "https://github.com/a",
                "https://other.example/a", "https://objects.githubusercontent.com:444/a", "https://user@objects.githubusercontent.com/a"}) {
            assertFalse(ReleaseApk.assetRedirect(HttpUrl.get(url)));
        }
    }

    @Test public void streamMustMatchBothPublishedSizeAndDigest() throws Exception {
        byte[] contents = "abc".getBytes(StandardCharsets.UTF_8);
        String digest = "sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        ReleaseApk.verifyDownload(new ByteArrayInputStream(contents), output, new ReleaseApk.Asset("", 3, digest));
        assertArrayEquals(contents, output.toByteArray());
        for (ReleaseApk.Asset wrong : new ReleaseApk.Asset[] {
                new ReleaseApk.Asset("", 2, digest), new ReleaseApk.Asset("", 4, digest), new ReleaseApk.Asset("", 3, digest + "0")}) {
            assertThrows(ReleaseApk.Refused.class, () ->
                    ReleaseApk.verifyDownload(new ByteArrayInputStream(contents), new ByteArrayOutputStream(), wrong));
        }
    }
}
