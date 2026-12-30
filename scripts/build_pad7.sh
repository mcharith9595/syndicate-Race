#!/usr/bin/env bash
set -euo pipefail

: "${ANDROID_NDK_HOME:?Set ANDROID_NDK_HOME to NDK r26d or newer}"

echo "[1/3] Running host unit tests across simulation crates..."
cargo test --workspace --exclude game_core

echo "[2/3] Generating procedural LOD0-LOD3 blueprint GLB (offline bpy)..."
if command -v blender >/dev/null 2>&1; then
  blender --background --python tools/blender_gen/generate_vehicle_lods.py -- --id xiaomi_su7_ultra --w 1.97 --h 1.46 --l 5.12
else
  echo "  -> Blender not found; skipping offline mesh rebuild."
fi

echo "[3/3] Building ARM64 release library for Xiaomi Pad 7 (Vulkan)..."
cargo ndk -t arm64-v8a --platform 34 build --profile release-android -p game_core

echo "Build complete."
