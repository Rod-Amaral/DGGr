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

4. Bump the version: `npm version x.y.z --no-git-tag-version`. This updates `package.json` and the lock file.
5. Commit `chore(release): vX.Y.Z` and tag `vX.Y.Z`.
6. Build the packages:
   - Windows: `npm run dist:win` → `dist/DGGr-X.Y.Z-win-x64.exe` (installer) and `-portable.exe`.
   - Linux: `npm run dist:linux:wsl` (from Windows) or `npm run dist:linux` (on Linux) → AppImage, deb, tar.gz.
   - macOS: on a Mac, `npm run dist:mac`. Or push the tag to GitHub, where `.github/workflows/release.yml` builds all three, plus the Android APK (`DGGr-X.Y.Z-android.apk`, signed with the release key from the repository secrets), and attaches them to a draft release.
7. Smoke-test the Windows installer: install it, launch it, confirm it connects and that you stay logged in after a restart.
8. Logged-in checks (the user does these; Claude has no account):
   - Send a message; it must not be faded/struck through.
   - Open a whisper conversation; history loads.
   - Change a setting; it matches on the website after a reload.
   - Restart; still logged in.
   - Mods: the message actions (⋯) and mute/ban on the user card.

## Signing

Builds are unsigned. Windows SmartScreen warns, and macOS builds are ad-hoc signed (`mac.identity: "-"`). Real signing needs certificates: `CSC_LINK`/`CSC_KEY_PASSWORD` for Windows, an Apple Developer ID for macOS. See the electron-builder docs.
