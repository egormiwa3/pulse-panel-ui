#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PATCH_FILE="$SCRIPT_DIR/../patches/pulse-panel-ui.patch"
TARGET_DIR="${T3_FRONTEND_CHECKOUT:-$HOME/.t3/custom-frontend}"

if [ -f "$HOME/.config/vite-plus/env" ]; then
  # shellcheck disable=SC1091
  . "$HOME/.config/vite-plus/env"
fi

if ! command -v vp >/dev/null 2>&1; then
  echo "Vite+ (vp) is required. Install it with: curl -fsSL https://vite.plus | bash" >&2
  exit 1
fi

DETECTED_VERSION=""
for app in "/Applications/T3 Code (Nightly).app" "/Applications/T3 Code (Beta).app" "/Applications/T3 Code.app"; do
  if [ -f "$app/Contents/Info.plist" ]; then
    DETECTED_VERSION="$(defaults read "$app/Contents/Info" CFBundleShortVersionString 2>/dev/null || true)"
    if [ -n "$DETECTED_VERSION" ]; then
      break
    fi
  fi
done

TAG="${1:-${DETECTED_VERSION:+v$DETECTED_VERSION}}"
if [ -z "$TAG" ]; then
  echo "Usage: $0 <v-tag> (could not auto-detect installed desktop app version)" >&2
  exit 1
fi

echo "==> Target release tag: $TAG"
echo "==> Checkout directory: $TARGET_DIR"

if [ ! -d "$TARGET_DIR/.git" ]; then
  git clone --depth 1 --branch "$TAG" https://github.com/pingdotgg/t3code.git "$TARGET_DIR"
else
  git -C "$TARGET_DIR" fetch --depth 1 origin "refs/tags/$TAG:refs/tags/$TAG"
  git -C "$TARGET_DIR" checkout -f "$TAG"
fi

cd "$TARGET_DIR"
git checkout -B pulse-panel-ui
git apply --3way "$PATCH_FILE"

vp i
vp run --filter @t3tools/shared --filter @t3tools/web typecheck
(cd apps/web && vp build)

echo ""
echo "Build complete!"
echo "Open View -> Use Custom Frontend... and select:"
echo "  $TARGET_DIR/apps/web/dist"
