# Bundled software notices

Settings › Software licenses and notices reads the notice files packaged with the app. The JavaScript build uses the packages that contribute bytes to esbuild’s outputs. Desktop builds also read the installed Electron distribution’s Chromium credits, including Node.js and its dependencies.

Android lists each Maven library in the variant’s runtime classpath. `android-runtime.json` records the licenses declared in the corresponding published POMs from Google Maven or Maven Central. Guava’s `listenablefuture:1.0` inherits its license from `guava-parent:26.0-android`. When upgrading a native dependency, check the new version’s license and record its coordinates here. The Android build extracts the upstream `LICENSE` and `NOTICE` files, including those in nested runtime JARs, and decodes each Google AAR’s own byte-indexed third-party license table. [Google Play services notice guidance](https://developers.google.com/android/guides/opensource)

These files supply redistribution texts that some packages omit or reference by URL.

| File                           | Upstream source                                                                                             |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| `qrcode-generator-LICENSE.txt` | [QR Code Generator MIT license](https://github.com/kazuhikoarase/qrcode-generator/blob/master/LICENSE)      |
| `cordova-android-NOTICE.txt`   | [Apache Cordova Android 14.0.1 NOTICE](https://github.com/apache/cordova-android/blob/14.0.1/NOTICE)        |
| `Apache-2.0.txt`               | [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0.txt)                                       |
| `MPL-2.0.txt`                  | [Mozilla Public License 2.0](https://www.mozilla.org/MPL/2.0/) for the Public Suffix List bundled by OkHttp |

The Google code scanner module and Android System WebView are supplied by the device. The APK includes the notices for the SDK libraries and bridge code DGGr distributes.
