#!/usr/bin/env bash
# Tests and packages the Linux build from Windows, inside WSL (Ubuntu).
# Usage (from Windows): npm run dist:linux:wsl
#
# - Copies the repo to ~/dggb-linux-build (building on /mnt/c is slow and
#   loses executable bits), installs dependencies, type-checks, runs unit tests,
#   runs the live self-test, packages AppImage/deb/tar.gz and copies them to dist/.
# - Needs Node 22+ in WSL. If it isn't installed, a private copy is downloaded
#   to ~/.local (no sudo).
# - Electron needs libnss3/libnspr4/libasound2. If they're missing and you have
#   no sudo, set ELECTRON_LIBS to a folder with them extracted
#   (see docs/TESTING.md); with sudo just `apt install libnss3 libasound2t64`.
set -euo pipefail

NODE_VER="${NODE_VER:-v22.22.0}"
SRC="$(cd "$(dirname "$0")/.." && pwd)"
WORK_ROOT="${WORK:-$HOME/dggb-linux-build}"
OUTPUT="${OUTPUT:-$SRC/dist}"

if ! command -v node >/dev/null 2>&1 || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  NODE_DIR="$HOME/.local/node-$NODE_VER-linux-x64"
  if [ ! -x "$NODE_DIR/bin/node" ]; then
    mkdir -p "$HOME/.local"
    curl -fsSL "https://nodejs.org/dist/$NODE_VER/node-$NODE_VER-linux-x64.tar.xz" -o /tmp/node.tar.xz
    tar -xJf /tmp/node.tar.xz -C "$HOME/.local"
  fi
  export PATH="$NODE_DIR/bin:$PATH"
fi
LIBS="${ELECTRON_LIBS:-$HOME/.local/electron-libs/root/usr/lib/x86_64-linux-gnu}"
[ -d "$LIBS" ] && export LD_LIBRARY_PATH="$LIBS${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"

# Copy the working files, including uncommitted edits and new files, without pulling
# node_modules, signing keys or build output into the staging tree. On Windows worktrees
# the .git pointer contains a Windows path that native WSL Git cannot resolve.
cd "$SRC"
source_git=(git)
if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  source_git=(git.exe)
fi
mkdir -p "$WORK_ROOT"
WORK="$(mktemp -d "$WORK_ROOT/build.XXXXXXXX")"
trap 'rm -rf -- "$WORK"' EXIT
echo "== copying $SRC -> $WORK"
"${source_git[@]}" ls-files --cached --others --exclude-standard -z |
  while IFS= read -r -d '' item; do
    if [[ -e "$item" || -L "$item" ]]; then printf '%s\0' "$item"; fi
  done | tar -cf - --null -T - | tar -xf - -C "$WORK"
cd "$WORK"
# The image metadata checks use git ls-files. Keep their index entirely inside the snapshot.
git init --quiet
git add --force --all

echo "== installing"
npm ci --no-fund --no-audit --ignore-scripts >/dev/null
node node_modules/electron/install.js

echo "== typecheck + unit tests + build"
npx tsc -p tsconfig.json --noEmit
npx vitest run
npm run -s build

if [ "${SKIP_SELFTEST:-0}" != "1" ]; then
  echo "== live self-test"
  timeout 600 node scripts/run-selftest.js /tmp/dgg-selftest | grep -E "^(FAIL|PASS)|checks passed|CRASH"
fi

echo "== packaging"
npx electron-builder --linux --x64 --publish never
mkdir -p "$OUTPUT"
cp dist/*.AppImage dist/*.deb dist/*.tar.gz "$OUTPUT/"
ls -la "$OUTPUT"
