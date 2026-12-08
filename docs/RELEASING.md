# Releasing

Versions follow [SemVer](https://semver.org): **major** for breaking changes to behaviour or settings, **minor** for features, **patch** for fixes.

## Publishing changes to DGGr’s terms or privacy policy

Review the complete document before merging it to `main`. For the first approved Terms of Service, replace the approval line immediately after the title with `**Published: YYYY-MM-DD**`, using the actual publication date. Keep the Privacy Policy’s dated `_Last updated: D Month YYYY_` line and the `<!-- dggr-published-policy -->` marker below it. Update the relevant date when publishing a change. DGGr compares document content so it can also detect two revisions published on the same day. Users receive changes through the daily check after the merge is pushed. A draft Terms file does not trigger a notice.

## Checklist

1. Review third-party terms and licenses for this release candidate (AGENTS.md rules 14–15). Check the integrations enabled in each shipping build, external requests and credentials, content display and retention, and notices included in the packages. Revisit outstanding audit findings against current official sources. Record the outcome and source links in your release preparation notes. If you find a violation, warn the maintainer with the affected feature, platform, clause and proposed resolution. Pause the release and wait for direction. Verify the fix, removal or applicable provider permission before tagging, pushing, publishing or submitting. Flag any material uncertainty explicitly.
2. `main` is clean and `npm run check` passes.
3. `npm run selftest` passes, with all checks reported as `PASS`.
4. Update `CHANGELOG.md`: move items from _Unreleased_ into a new `## [x.y.z] - YYYY-MM-DD` section, and start that section with a `### Summary`:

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

5. Bump the version with `npm version x.y.z --no-git-tag-version`. This updates `package.json` and the lock file. Set the same `versionName` and increment `versionCode` in `android/app/build.gradle` so Android can upgrade the previous public APK in place.
6. Commit `chore(release): vX.Y.Z` and tag `vX.Y.Z`.
7. Build the packages from a default build. Keep the desktop source option `--enable-youtube-chat` out of release builds:
   - Windows: `npm run dist:win` → `dist/DGGr-X.Y.Z-win-x64.exe` (installer) and `-portable.exe`.
   - Microsoft Store: `npm run dist:store` → `dist/DGGr-X.Y.Z-store-x64.appx`. Submit it in Partner Center (see [Microsoft Store](#microsoft-store)).
   - Linux: `npm run dist:linux:wsl` (from Windows) or `npm run dist:linux` (on Linux) → AppImage, deb, tar.gz.
   - macOS: on a Mac, `npm run dist:mac`. The release workflow builds separate x64 and arm64 packages, including `DGGr-X.Y.Z-mac-<arch>.pkg` for the in-app updater alongside the DMG and ZIP downloads. On a version tag it attaches the desktop packages and the signed `DGGr-X.Y.Z-android.apk` to a draft release.
8. Smoke-test the Windows installer: install it, launch it, confirm it connects and that you stay logged in after a restart.
9. Logged-in checks (the user does these; Claude has no account):
   - Send a message; it must not be faded/struck through.
   - Open a whisper conversation; history loads.
   - Change a setting; it matches on the website after a reload.
   - Restart; still logged in.
   - Moderators can open Spotlight for a public destiny.gg message and mute/ban on the user card.

## Microsoft Store

The Store gets an MSIX package (`npm run dist:store`, Windows only). Microsoft signs it, so it needs no certificate, and the Store delivers updates.

**How the Store copy differs.** `process.windowsStore` is true inside the package (`isWindowsStore()` in `src/main/background.ts`):

- No GitHub release checks, pop-up, banner or **Update** button (`AppInfo.updatesFromStore`). Store policy only allows Store updates, and the Store publishes a version days after GitHub, once certification passes.
- **Start at Login** is a startup task in the package manifest (`build/appx-extensions.xml`), off by default. The user turns it on in Windows Settings > Apps > Startup. An MSIX app can't use the Run key that the menu item writes.
- No custom AUMID or Start menu shortcut: the package identity provides both, and Windows notifications use it.
- Settings and skins live in `%APPDATA%\DGGr`, like every other copy, but Windows redirects the package's writes to its own private folder. Updates keep that folder, and uninstalling the app deletes it.
- The single-instance lock is named after that folder. So when an installed (NSIS) DGGr is already running, opening the Store copy brings that window forward and the Store copy closes. Only one of the two runs at a time.

**Package identity.** `build.appx.identityName`, `publisher` and `publisherDisplayName` in `package.json` must match Partner Center > the app > Product identity exactly, or the upload is rejected. The other fields stay as they are.

**Images.** `build/appx/` holds the tile and taskbar images, generated from `build/icon.png` with `npm run icons:appx`. Run that again whenever the icon changes.

**Build tools.** `scripts/dist-store.mjs` uses electron-builder's Windows Kits 10.0.26100 bundle (`toolsets.winCodeSign` 1.1.0). It copies the bundle to a plain temp folder because `makeappx.exe` can't load its side-by-side DLLs from electron-builder's `win-codesign@1.1.0` cache path.

**Each release:**

1. Build the `.appx` with the same version as the GitHub release. Store versions must always increase. The fourth number stays 0.
2. Partner Center > the app > **Update** a submission > Packages: upload the `.appx`. Update "What's new in this version" from the CHANGELOG summary.
3. Submit. Certification usually takes 1–3 days. Store users get the update automatically after that.

**First submission, besides the package:**

- Privacy policy URL: https://github.com/Rod-Amaral/DGGr/blob/main/PRIVACY.md. Required (Store policy 10.5.1), because DGGr stores login cookies. Update [PRIVACY.md](../PRIVACY.md) whenever a feature contacts a new service or stores new data.
- Age rating questionnaire. DGGr shows unmoderated chat from other users.
- Screenshots and a description. Say DGGr is an unofficial destiny.gg client, and use no destiny.gg logos.
- Pricing: free. Markets: all.
- Notes for certification: the app works as a guest without an account, and logging in uses the user's own destiny.gg account.

**Testing a package locally** needs Developer Mode (Windows Settings > System > For developers). Then unpack it and register the folder: `makeappx unpack /p dist\DGGr-X.Y.Z-store-x64.appx /d <folder>`, then `Add-AppxPackage -Register <folder>\AppxManifest.xml`. Remove it with `Get-AppxPackage *DGGr* | Remove-AppxPackage`.

## Signing

Windows release builds are unsigned and can show SmartScreen prompts. The default macOS build uses ad-hoc signing for the app and an unsigned installer. For a Developer ID release, configure the macOS workflow secrets `MAC_CSC_LINK` and `MAC_CSC_KEY_PASSWORD` for the Application certificate, `MAC_CSC_INSTALLER_LINK` and `MAC_CSC_INSTALLER_KEY_PASSWORD` for the Installer certificate, and `APPLE_TEAM_ID`. Supply `APPLE_ID` and `APPLE_APP_SPECIFIC_PASSWORD` for notarization. macOS applies its normal Gatekeeper policy when the updater opens the package.

Before publishing the draft, check that the platform installers have their original build filenames and GitHub reports a SHA-256 digest for each. The in-app updater uses the tag, exact filename, size and digest from the public release API. A published release with a missing or unverifiable package leaves the current installation in place. Test the **Update** button from an older packaged build using a disposable installation when validating a release.
