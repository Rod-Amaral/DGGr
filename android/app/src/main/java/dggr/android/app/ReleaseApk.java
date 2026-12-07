package dggr.android.app;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Arrays;
import java.util.HashSet;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

import okhttp3.CookieJar;
import okhttp3.HttpUrl;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okio.ByteString;

/** The renderer may request a tag. It cannot supply a download location, hash, file or installer. */
final class ReleaseApk {
    private static final String REPO = "Rod-Amaral/DGGr";
    private static final String LATEST = "https://api.github.com/repos/" + REPO + "/releases/latest";
    private static final int MAX_METADATA = 1024 * 1024;
    private static final long MAX_APK = 256L * 1024 * 1024;
    private static final Pattern TAG = Pattern.compile("v[0-9]{1,4}\\.[0-9]{1,4}\\.[0-9]{1,4}");
    private static final Pattern DIGEST = Pattern.compile("sha256:[0-9a-f]{64}");

    /** Only locally authored messages from this exception are shown to the user. */
    static final class Refused extends IOException {
        Refused(String message) { super(message); }
    }

    static final class Asset {
        final String url;
        final long size;
        final String digest;

        Asset(String url, long size, String digest) {
            this.url = url;
            this.size = size;
            this.digest = digest;
        }
    }

    static boolean newer(String tag, String installed) {
        if (tag == null || !TAG.matcher(tag).matches() || !TAG.matcher("v" + installed).matches()) return false;
        String[] next = tag.substring(1).split("\\.");
        String[] current = installed.split("\\.");
        for (int i = 0; i < current.length; i++) {
            int difference = Integer.parseInt(next[i]) - Integer.parseInt(current[i]);
            if (difference != 0) return difference > 0;
        }
        return false;
    }

    static Asset asset(JSONObject release, String tag) throws JSONException, Refused {
        if (!tag.equals(release.optString("tag_name")) || !Boolean.FALSE.equals(release.opt("draft"))
                || !Boolean.FALSE.equals(release.opt("prerelease"))) {
            throw new Refused("The published release changed. Reopen Settings to check again.");
        }
        String name = "DGGr-" + tag.substring(1) + "-android.apk";
        String url = DggNativePlugin.RELEASE_ORIGIN + "/" + REPO + "/releases/download/" + tag + "/" + name;
        JSONArray assets = release.getJSONArray("assets");
        Asset found = null;
        for (int i = 0; i < assets.length(); i++) {
            JSONObject entry = assets.getJSONObject(i);
            if (!name.equals(entry.optString("name"))) continue;
            Object sizeValue = entry.opt("size");
            long size = sizeValue instanceof Integer || sizeValue instanceof Long ? ((Number) sizeValue).longValue() : -1;
            String digest = entry.optString("digest");
            if (found != null || !url.equals(entry.optString("browser_download_url"))
                    || !"uploaded".equals(entry.optString("state")) || size <= 0 || size > MAX_APK
                    || !DIGEST.matcher(digest).matches()) {
                throw new Refused("GitHub did not provide a verifiable Android package for this release.");
            }
            found = new Asset(url, size, digest);
        }
        if (found == null) throw new Refused("This release has no Android package.");
        return found;
    }

    static boolean assetRedirect(HttpUrl url) {
        return url != null && url.isHttps() && url.port() == 443 && url.username().isEmpty()
                && url.password().isEmpty() && url.fragment() == null
                && DggNativePlugin.RELEASE_ASSET_HOSTS.contains(url.host());
    }

    static void verifyDownload(InputStream input, OutputStream output, Asset asset) throws IOException {
        MessageDigest hash;
        try {
            hash = MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException impossible) {
            throw new AssertionError(impossible);
        }
        byte[] buffer = new byte[64 * 1024];
        long received = 0;
        int count;
        while ((count = input.read(buffer)) != -1) {
            received += count;
            if (received > asset.size) throw new Refused("The download exceeds the published APK size.");
            hash.update(buffer, 0, count);
            output.write(buffer, 0, count);
        }
        if (received != asset.size || !asset.digest.equals("sha256:" + ByteString.of(hash.digest()).hex())) {
            throw new Refused("The downloaded APK does not match GitHub’s size and SHA-256 digest. Try again.");
        }
    }

    private static void download(OkHttpClient client, Asset asset, File file) throws IOException {
        Request request = new Request.Builder().url(asset.url).header("Accept", "application/octet-stream").build();
        for (int redirects = 0; redirects <= 4; redirects++) {
            try (Response response = client.newCall(request).execute()) {
                if (response.isRedirect()) {
                    String location = response.header("Location");
                    HttpUrl next = location == null ? null : request.url().resolve(location);
                    if (!assetRedirect(next)) throw new Refused("GitHub returned an unexpected download location.");
                    request = request.newBuilder().url(next).build();
                    continue;
                }
                if (response.code() != 200 || response.body() == null) throw new IOException("download unavailable");
                long length = response.body().contentLength();
                if (length != -1 && length != asset.size) throw new Refused("The download size differs from the release.");
                try (FileOutputStream out = new FileOutputStream(file)) {
                    verifyDownload(response.body().byteStream(), out, asset);
                }
                return;
            }
        }
        throw new Refused("GitHub returned too many download redirects.");
    }

    @SuppressWarnings("deprecation")
    private static Signature[] signers(PackageInfo info) {
        if (Build.VERSION.SDK_INT >= 28) return info.signingInfo == null ? null : info.signingInfo.getApkContentsSigners();
        return info.signatures;
    }

    @SuppressWarnings("deprecation")
    private static long versionCode(PackageInfo info) {
        return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
    }

    static void verifyPackage(PackageInfo installed, PackageInfo apk, String tag) throws Refused {
        if (apk == null || !installed.packageName.equals(apk.packageName) || !tag.equals("v" + apk.versionName)
                || versionCode(apk) <= versionCode(installed)) {
            throw new Refused("This APK is not the requested newer version of DGGr.");
        }
        Signature[] original = signers(installed);
        Signature[] update = signers(apk);
        if (original == null || original.length == 0 || update == null || update.length != original.length
                || !new HashSet<>(Arrays.asList(original)).equals(new HashSet<>(Arrays.asList(update)))) {
            throw new Refused("The APK uses a different signing key from this installation. Android cannot update it in place.");
        }
    }

    /** Returns a verified private APK. Call on a worker thread; the caller owns the file. */
    @SuppressWarnings("deprecation")
    static File prepare(Context context, OkHttpClient plain, String tag, java.util.function.Consumer<Response> metadata) throws IOException, JSONException, PackageManager.NameNotFoundException {
        PackageManager pm = context.getPackageManager();
        int flags = Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageInfo installed = pm.getPackageInfo(context.getPackageName(), flags);
        if (!newer(tag, installed.versionName)) throw new Refused("Choose a release newer than the installed DGGr version.");
        OkHttpClient client = plain.newBuilder().cookieJar(CookieJar.NO_COOKIES)
                .followRedirects(false).followSslRedirects(false).callTimeout(5, TimeUnit.MINUTES).build();
        Asset apk;
        Request latest = new Request.Builder().url(LATEST).header("Accept", "application/vnd.github+json").build();
        try (Response response = client.newCall(latest).execute()) {
            metadata.accept(response);
            if (response.code() != 200 || response.body() == null) throw new IOException("latest release unavailable");
            if (response.body().source().request(MAX_METADATA + 1)) throw new Refused("The release information is too large.");
            String json = response.body().source().readString(StandardCharsets.UTF_8);
            apk = asset(new JSONObject(json), tag);
        }
        File dir = new File(context.getCacheDir(), "release-install");
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("private directory unavailable");
        // Remove a previous APK left behind if the process was replaced by a successful update.
        File[] stale = dir.listFiles();
        if (stale != null) for (File f : stale) if (f.lastModified() < System.currentTimeMillis() - TimeUnit.DAYS.toMillis(1)) f.delete();
        // A content URI stays bound to the same verified bytes even across retries.
        File verified = new File(dir, apk.digest.substring("sha256:".length()) + ".apk");
        File file = File.createTempFile("DGGr-" + tag + "-", ".apk", dir);
        try {
            download(client, apk, file);
            verifyPackage(installed, pm.getPackageArchiveInfo(file.getPath(), flags), tag);
            if (!file.renameTo(verified)) throw new IOException("could not stage APK");
            return verified;
        } finally {
            file.delete();
        }
    }

    private ReleaseApk() {}
}
