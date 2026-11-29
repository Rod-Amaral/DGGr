package dggr.android.app;

import android.app.Instrumentation;
import android.app.UiAutomation;
import android.content.Context;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.os.SystemClock;
import android.view.accessibility.AccessibilityNodeInfo;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.Assume;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;

/** Opt-in check for the English emulator. After the runner exits, reset REQUEST_INSTALL_PACKAGES
 * with adb shell appops set dggr.android.app REQUEST_INSTALL_PACKAGES default (revoking it kills the app).
 */
@RunWith(AndroidJUnit4.class)
public class ReleaseInstallPromptTest {
    private void shell(UiAutomation ui, String command) throws Exception {
        try (InputStream out = new ParcelFileDescriptor.AutoCloseInputStream(ui.executeShellCommand(command))) {
            while (out.read() != -1) { /* wait for completion */ }
        }
    }

    private String waitForScreen(UiAutomation ui, String namePart, String text) {
        long deadline = SystemClock.elapsedRealtime() + 10000;
        while (SystemClock.elapsedRealtime() < deadline) {
            AccessibilityNodeInfo root = ui.getRootInActiveWindow();
            if (root != null && root.getPackageName() != null && root.getPackageName().toString().contains(namePart)
                    && (text == null || !root.findAccessibilityNodeInfosByText(text).isEmpty())) {
                return root.getPackageName().toString();
            }
            SystemClock.sleep(100);
        }
        return "";
    }

    @Test public void returnsFromSourcePermissionToSystemConfirmationAndCancels() throws Exception {
        Assume.assumeTrue("true".equals(InstrumentationRegistry.getArguments().getString("verifyInstallPrompt")));
        Assume.assumeTrue("ranchu".equals(Build.HARDWARE) && Build.VERSION.SDK_INT >= 26);
        Instrumentation instrumentation = InstrumentationRegistry.getInstrumentation();
        Context target = instrumentation.getTargetContext();
        assertFalse("Use an emulator with the source permission off", target.getPackageManager().canRequestPackageInstalls());
        UiAutomation ui = instrumentation.getUiAutomation();
        File dir = new File(target.getCacheDir(), "release-install");
        assertTrue(dir.isDirectory() || dir.mkdirs());
        File fixture = new File(dir, "prompt-test.apk");
        // The APK installed on this emulator is the local, signed fixture. Nothing is downloaded or installed.
        try (InputStream in = new FileInputStream(target.getApplicationInfo().sourceDir); FileOutputStream out = new FileOutputStream(fixture)) {
            byte[] buffer = new byte[65536];
            int read;
            while ((read = in.read(buffer)) != -1) out.write(buffer, 0, read);
        }
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            AtomicReference<JSObject> result = new AtomicReference<>();
            CountDownLatch handedOff = new CountDownLatch(1);
            PluginCall capture = new PluginCall(null, "DggNative", "prompt-test", "installRelease", new JSObject()) {
                @Override public void resolve(JSObject data) { result.set(data); handedOff.countDown(); }
            };
            scenario.onActivity(activity -> {
                DggNativePlugin plugin = (DggNativePlugin) activity.getBridge().getPlugin("DggNative").getInstance();
                plugin.presentVerifiedApk(capture, fixture);
            });
            assertEquals("com.android.settings", waitForScreen(ui, "com.android.settings", null));
            shell(ui, "appops set " + target.getPackageName() + " REQUEST_INSTALL_PACKAGES allow");
            shell(ui, "input keyevent KEYCODE_BACK");
            assertTrue("The settings return reached the plugin", handedOff.await(12, TimeUnit.SECONDS));
            assertTrue(result.get().toString(), result.get().optBoolean("ok"));
            assertFalse("The system confirmation appeared", waitForScreen(ui, "packageinstaller", "Update this app?").isEmpty());
            shell(ui, "input keyevent KEYCODE_BACK"); // Cancel; never approve the install.
            assertEquals(target.getPackageName(), waitForScreen(ui, target.getPackageName(), null));
        } finally {
            fixture.delete();
        }
    }
}
