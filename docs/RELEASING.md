# Releasing

Versions follow [SemVer](https://semver.org): **major** for breaking changes to behaviour or settings, **minor** for features, **patch** for fixes.

## Checklist

1. `main` is clean and `npm run check` passes.
2. `npm run selftest` passes, with all checks reported as `PASS`.
3. Update `CHANGELOG.md`: move items from _Unreleased_ into a new `## [x.y.z] - YYYY-MM-DD` section, and start that section with a `### Summary`:

   ```md
   ## [3.2.0] - 2026-12-01

   ### Summary

   - New-version notices: DGGr tells you when a new release is out
   - Bug fixes

   ### Added

   …
   ```

   The app shows these lines in its "new version" pop-up and at the top of Settings (`src/renderer/core/releases.ts`), so write them for people using the app:
   - 1–5 lines, each under 160 characters, plain words (links and formatting are dropped).
   - Name each new feature briefly.
   - Bug fixes are one line, "Bug fixes", unless a fix is big enough that people would want to hear about it (for example a crash on start, or lost settings). Then it gets its own line.
   - A release with only fixes has just "Bug fixes".

   The release notes are this CHANGELOG section (`.github/workflows/release.yml`), so the summary is in them too.

4. Bump the version with `npm version x.y.z --no-git-tag-version`. This updates `package.json` and the lock file. Set the same `versionName` and increment `versionCode` in `android/app/build.gradle` so Android can upgrade the previous public APK in place.
5. Commit `chore(release): vX.Y.Z` and tag `vX.Y.Z`.
6. Build the packages:
   - Windows: `npm run dist:win` → `dist/DGGr-X.Y.Z-win-x64.exe` (installer) and `-portable.exe`.
   - Linux: `npm run dist:linux:wsl` (from Windows) or `npm run dist:linux` (on Linux) → AppImage, deb, tar.gz.
   - macOS: on a Mac, `npm run dist:mac`. The release workflow builds separate x64 and arm64 packages, including `DGGr-X.Y.Z-mac-<arch>.pkg` for the in-app updater alongside the DMG and ZIP downloads. On a version tag it attaches the desktop packages and the signed `DGGr-X.Y.Z-android.apk` to a draft release.
7. Smoke-test the Windows installer: install it, launch it, confirm it connects and that you stay logged in after a restart.
8. Logged-in checks (the user does these; Claude has no account):
   - Send a message; it must not be faded/struck through.
   - Open a whisper conversation; history loads.
   - Change a setting; it matches on the website after a reload.
   - Restart; still logged in.
   - Mods: the message actions (⋯) and mute/ban on the user card.

## Signing

Windows release builds are unsigned and can show SmartScreen prompts. The default macOS build uses ad-hoc signing for the app and an unsigned installer. For a Developer ID release, configure the macOS workflow secrets `MAC_CSC_LINK` and `MAC_CSC_KEY_PASSWORD` for the Application certificate, `MAC_CSC_INSTALLER_LINK` and `MAC_CSC_INSTALLER_KEY_PASSWORD` for the Installer certificate, and `APPLE_TEAM_ID`. Supply `APPLE_ID` and `APPLE_APP_SPECIFIC_PASSWORD` for notarization. macOS applies its normal Gatekeeper policy when the updater opens the package.

Before publishing the draft, check that the platform installers have their original build filenames and GitHub reports a SHA-256 digest for each. The in-app updater uses the tag, exact filename, size and digest from the public release API. A published release with a missing or unverifiable package leaves the current installation in place. Test the **Update** button from an older packaged build using a disposable installation when validating a release.
