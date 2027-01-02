#!/usr/bin/env bash
# Builds lovecode.app for this Mac: the Rust engine, the Swift bridge UniFFI
# writes for it, the SwiftUI app, and the icon from the web app's brand.
#   editor/build.sh          builds build/lovecode.app
#   editor/build.sh --open   and opens it
# Needs: Xcode (or its command line tools) and Rust (rustup.rs).
set -euo pipefail
cd "$(dirname "$0")"

case "$(uname -m)" in
  arm64) TARGET=aarch64-apple-darwin; ARCH=arm64 ;;
  x86_64) TARGET=x86_64-apple-darwin; ARCH=x86_64 ;;
  *) echo "lovecode for Mac builds on an Apple silicon or Intel Mac." >&2; exit 1 ;;
esac
rustup target add "$TARGET" >/dev/null 2>&1 || true

echo "1/5 The engine (Rust)"
cargo build --release --manifest-path core/Cargo.toml --target "$TARGET"
LIB="core/target/$TARGET/release/liblovecore.a"

echo "2/5 The bridge (UniFFI)"
rm -rf mac/build
mkdir -p mac/build/gen mac/build/headers
(cd core && cargo run --release --manifest-path Cargo.toml --features uniffi/cli --bin uniffi-bindgen-swift -- \
  "target/$TARGET/release/liblovecore.a" ../mac/build/gen --swift-sources --headers --modulemap --module-name lovecoreFFI --modulemap-filename module.modulemap)
cp mac/build/gen/lovecore.swift mac/Sources/Lovecore/lovecore.swift
cp mac/build/gen/lovecoreFFI.h mac/build/gen/module.modulemap mac/build/headers/
xcodebuild -create-xcframework -library "$LIB" -headers mac/build/headers -output mac/build/lovecoreFFI.xcframework >/dev/null

echo "3/5 The app (Swift)"
(cd mac && swift build -c release --arch "$ARCH")
BIN="$(cd mac && swift build -c release --arch "$ARCH" --show-bin-path)/Lovecode"

echo "4/5 lovecode.app"
APP=build/lovecode.app
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$BIN" "$APP/Contents/MacOS/lovecode"
strip -x "$APP/Contents/MacOS/lovecode"
ICONS=build/lovecode.iconset
rm -rf "$ICONS" && mkdir -p "$ICONS"
SRC=../web/public/brand/macos-icon-1024.png
for s in 16 32 128 256 512; do
  sips -z $s $s "$SRC" --out "$ICONS/icon_${s}x${s}.png" >/dev/null
  sips -z $((s * 2)) $((s * 2)) "$SRC" --out "$ICONS/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$ICONS" -o "$APP/Contents/Resources/lovecode.icns"
rm -rf "$ICONS"
VERSION=$(sed -n 's/^version = "\(.*\)"/\1/p' core/Cargo.toml | head -1)
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>lovecode</string>
  <key>CFBundleDisplayName</key><string>lovecode</string>
  <key>CFBundleIdentifier</key><string>in.lovecode.mac</string>
  <key>CFBundleExecutable</key><string>lovecode</string>
  <key>CFBundleIconFile</key><string>lovecode</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleVersion</key><string>$VERSION</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.developer-tools</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSSupportsAutomaticTermination</key><false/>
</dict>
</plist>
PLIST

echo "5/5 Signing it for this Mac"
codesign --force --deep --sign - "$APP" >/dev/null
echo
echo "Built $APP ($(du -sh "$APP" | cut -f1))."
[[ "${1:-}" == "--open" ]] && open "$APP"
exit 0
