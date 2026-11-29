#!/usr/bin/env bash
set -euo pipefail

# Local multiplatform build, signing & GitHub Release uploader (NO GitHub Actions CI required)
# Usage: ./scripts/release-local.sh v4.0.0

TAG="${1:-v4.0.0}"
if [[ ! "$TAG" =~ ^v[0-9]+\.[0-9]+\.[0-9]+([.-][0-9A-Za-z.-]+)?$ ]]; then
  echo "✗ Invalid release tag: '$TAG' (expected semver like v4.1.2)" >&2
  exit 1
fi
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
STUDIO="$ROOT/web/apps/studio"
KEY_PATH="${TAURI_SIGNING_PRIVATE_KEY_PATH:-$HOME/.tauri/mactuner.key}"

echo "▶ 1/4 Running core tests, strict TypeScript check & Web production build..."
cd "$ROOT/web"
npm run test
npm run typecheck
npm run build

echo "▶ 2/4 Packaging static Web bundle..."
cd "$STUDIO"
rm -f "$ROOT/dist/MacTuner-Web-${TAG}.zip"
mkdir -p "$ROOT/dist"
(cd dist && zip -qr "$ROOT/dist/MacTuner-Web-${TAG}.zip" .)
echo "  ✓ $ROOT/dist/MacTuner-Web-${TAG}.zip"

if command -v cargo >/dev/null 2>&1; then
  echo "▶ 3/4 Building signed Tauri v2 desktop app (local host OS)..."
  if [[ ! -f "$KEY_PATH" ]]; then
    echo "✗ Signing key not found at '$KEY_PATH'" >&2
    exit 1
  fi
  KEY_PERMS="$(stat -f '%Lp' "$KEY_PATH" 2>/dev/null || stat -c '%a' "$KEY_PATH" 2>/dev/null || echo '')"
  if [[ -n "$KEY_PERMS" && $(( 8#$KEY_PERMS & 0077 )) -ne 0 ]]; then
    echo "✗ Signing key '$KEY_PATH' has overly permissive mode $KEY_PERMS (must not be group/world-readable; run: chmod 600 \"$KEY_PATH\")" >&2
    exit 1
  fi
  TAURI_SIGNING_PRIVATE_KEY="$(cat "$KEY_PATH")" \
    TAURI_SIGNING_PRIVATE_KEY_PASSWORD="${TAURI_SIGNING_PRIVATE_KEY_PASSWORD:-}" \
    npm run tauri:build
  echo "  ✓ Desktop bundles & updater artifacts written to $STUDIO/src-tauri/target/release/bundle/"
else
  echo "⚠ Rust (cargo) is not installed locally — skipping native Tauri desktop build."
  echo "  Install Rust once with: curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh"
fi

echo "▶ 4/4 Ready to publish with:"
echo "  gh release create \"$TAG\" \"$ROOT/dist/MacTuner-Web-${TAG}.zip\" --title \"MacTuner $TAG\" --generate-notes"
