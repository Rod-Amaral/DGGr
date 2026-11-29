package dggr.android.app;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public class ReleaseApkAndroidTest {
    @Test public void selectsExactlyOneUploadedOfficialApkFromTheStableRelease() throws Exception {
        String name = "DGGr-9.0.0-android.apk";
        String url = "https://github.com/Rod-Amaral/DGGr/releases/download/v9.0.0/" + name;
        JSONObject apk = new JSONObject().put("name", name).put("browser_download_url", url).put("state", "uploaded")
                .put("digest", "sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad").put("size", 3);
        JSONArray assets = new JSONArray().put(new JSONObject().put("name", "desktop.zip")).put(apk);
        JSONObject release = new JSONObject().put("assets", assets).put("draft", false).put("prerelease", false).put("tag_name", "v9.0.0");
        assertEquals(url, ReleaseApk.asset(release, "v9.0.0").url);
        assertThrows(ReleaseApk.Refused.class, () -> ReleaseApk.asset(release, "v9.1.0"));
        for (String field : new String[] {"draft", "prerelease"}) {
            release.put(field, true);
            assertThrows(ReleaseApk.Refused.class, () -> ReleaseApk.asset(release, "v9.0.0"));
            release.put(field, false);
        }
        for (String field : new String[] {"name", "digest", "state", "size", "browser_download_url"}) {
            Object original = apk.remove(field);
            assertThrows(ReleaseApk.Refused.class, () -> ReleaseApk.asset(release, "v9.0.0"));
            apk.put(field, original);
        }
        assets.put(apk);
        assertThrows(ReleaseApk.Refused.class, () -> ReleaseApk.asset(release, "v9.0.0"));
    }

    // Parse the emulator's own signed APK. All changes below are to in-memory PackageInfo fixtures.
    @Test @SuppressWarnings("deprecation") public void verifiesArchiveIdentityVersionCodeAndSigners() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        PackageManager pm = context.getPackageManager();
        int flags = Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageInfo installed = pm.getPackageInfo(context.getPackageName(), flags);
        PackageInfo apk = pm.getPackageArchiveInfo(context.getApplicationInfo().sourceDir, flags);
        assertNotNull(apk);
        String tag = "v" + installed.versionName;
        assertThrows(ReleaseApk.Refused.class, () -> ReleaseApk.verifyPackage(installed, apk, tag));
        installed.versionCode--;
        ReleaseApk.verifyPackage(installed, apk, tag);
        assertThrows(ReleaseApk.Refused.class, () -> ReleaseApk.verifyPackage(installed, apk, "v0.0.0"));
        apk.packageName = "other.app";
        assertThrows(ReleaseApk.Refused.class, () -> ReleaseApk.verifyPackage(installed, apk, tag));
        apk.packageName = installed.packageName;
        PackageInfo system = pm.getPackageInfo("android", flags);
        if (Build.VERSION.SDK_INT >= 28) apk.signingInfo = system.signingInfo;
        else apk.signatures = system.signatures;
        assertThrows(ReleaseApk.Refused.class, () -> ReleaseApk.verifyPackage(installed, apk, tag));
        if (Build.VERSION.SDK_INT >= 28) apk.signingInfo = null;
        else apk.signatures = null;
        assertThrows(ReleaseApk.Refused.class, () -> ReleaseApk.verifyPackage(installed, apk, tag));
    }

    @Test public void fileProviderSharesUpdateApksButRejectsUnrelatedCacheFiles() {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String authority = context.getPackageName() + ".fileprovider";
        File apk = new File(context.getCacheDir(), "release-install/test.apk");
        assertEquals("content", androidx.core.content.FileProvider.getUriForFile(context, authority, apk).getScheme());
        assertThrows(IllegalArgumentException.class, () ->
                androidx.core.content.FileProvider.getUriForFile(context, authority, new File(context.getCacheDir(), "other")));
    }
}
