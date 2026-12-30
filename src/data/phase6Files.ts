import type { BlueprintFile } from './phase1Files';
import { PHASE5_FILES } from './phase5Files';

// Derive Phase 6 game_core/src/lib.rs directly from Phase 5's single-source file,
// replacing the inline android_main stub with the dedicated android_entry module
// so there are zero duplicate symbols or drift between phases.
const phase5GameCoreLib =
  PHASE5_FILES.find((f) => f.path === 'crates/game_core/src/lib.rs')?.content ?? '';

const phase6GameCoreLib = phase5GameCoreLib
  .replace(
    'pub mod career_ui;\npub mod profiler;',
    '#[cfg(target_os = "android")]\nmod android_entry;\npub mod career_ui;\npub mod profiler;',
  )
  .replace(
    /\.with_title\("ApexRust Engine — Phase 5 Syndicate Race"\)/,
    '.with_title("Syndicate Race — ApexRust Engine")',
  )
  .replace(
    /\n#\[cfg\(target_os = "android"\)\]\n#\[no_mangle\]\nfn android_main[\s\S]*?\n\}\n?$/,
    '\n',
  );

export const PHASE6_FILES: BlueprintFile[] = [
  {
    path: '.github/workflows/apexrust_ci.yml',
    crateGroup: 'ci_android',
    lang: 'yaml',
    summary:
      'Automated GitHub Actions CI running on every push to main: verifies all 8 crates via cargo check --workspace and builds/uploads the Xiaomi Pad 7 arm64-v8a Vulkan APK.',
    content: `name: ApexRust CI & Xiaomi Pad 7 APK

on:
  push:
    branches: [ main ]
  pull_request:
    branches: [ main ]
  workflow_dispatch:

env:
  CARGO_TERM_COLOR: always
  ANDROID_NDK_VERSION: "26.3.11579264"
  ANDROID_API_LEVEL: "34"
  RUST_TOOLCHAIN: stable

jobs:
  desktop-check:
    name: Desktop Check (8 Crates)
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Install system Vulkan & windowing headers
        run: |
          sudo apt-get update
          sudo apt-get install -y --no-install-recommends \\
            pkg-config libvulkan-dev libxcb1-dev libxkbcommon-dev \\
            libwayland-dev libxrandr-dev libxi-dev libasound2-dev

      - name: Install Rust stable toolchain
        uses: dtolnay/rust-toolchain@master
        with:
          toolchain: \${{ env.RUST_TOOLCHAIN }}

      - name: Cache Cargo dependencies
        uses: Swatinem/rust-cache@v2

      - name: Type-check entire workspace (wgpu 24.0 + egui 0.31)
        run: cargo check --workspace --all-targets

      - name: Run deterministic simulation unit tests
        run: cargo test --workspace --exclude game_core

  android-pad7-apk:
    name: Build Xiaomi Pad 7 APK (arm64-v8a / Vulkan)
    runs-on: ubuntu-latest
    needs: desktop-check
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Install Rust stable + aarch64-linux-android target
        uses: dtolnay/rust-toolchain@master
        with:
          toolchain: \${{ env.RUST_TOOLCHAIN }}
          targets: aarch64-linux-android

      - name: Cache Cargo dependencies
        uses: Swatinem/rust-cache@v2
        with:
          key: android-arm64

      - name: Install Java 17 (Temurin)
        uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: "17"

      - name: Setup Android SDK & NDK r26d
        uses: android-actions/setup-android@v3

      - name: Install NDK & Android API 34 build-tools
        run: |
          yes | sdkmanager --licenses >/dev/null || true
          sdkmanager "platforms;android-\${ANDROID_API_LEVEL}" "build-tools;34.0.0" "ndk;\${ANDROID_NDK_VERSION}"
          echo "ANDROID_NDK_HOME=\${ANDROID_HOME}/ndk/\${ANDROID_NDK_VERSION}" >> "$GITHUB_ENV"

      - name: Install cargo-ndk
        uses: taiki-e/install-action@v2
        with:
          tool: cargo-ndk

      - name: Compile libgame_core.so (arm64-v8a / Vulkan)
        run: |
          mkdir -p android/app/src/main/jniLibs/arm64-v8a
          cargo ndk \\
            -t arm64-v8a \\
            --platform \${ANDROID_API_LEVEL} \\
            -o android/app/src/main/jniLibs \\
            build --profile release-android -p game_core

      - name: Setup Gradle 8.7
        uses: gradle/actions/setup-gradle@v4
        with:
          gradle-version: "8.7"

      - name: Package debug APK (sideload-ready for Xiaomi Pad 7)
        working-directory: android
        run: gradle assembleDebug --no-daemon --stacktrace

      - name: Optionally build unsigned/signed release APK
        if: github.event_name == 'workflow_dispatch' || startsWith(github.ref, 'refs/tags/')
        working-directory: android
        run: gradle assembleRelease --no-daemon --stacktrace

      - name: Upload Xiaomi Pad 7 Debug APK Artifact
        uses: actions/upload-artifact@v4
        with:
          name: apexrust-pad7-arm64-apk
          path: |
            android/app/build/outputs/apk/debug/*.apk
            android/app/build/outputs/apk/release/*.apk
          retention-days: 30
`,
  },
  {
    path: 'crates/game_core/Cargo.toml',
    crateGroup: 'game_core',
    lang: 'toml',
    summary:
      'Game core dual cdylib + desktop binary manifest with android-native-activity and android_logger for Xiaomi Pad 7 HyperOS logcat.',
    content: `[package]
name = "game_core"
version.workspace = true
edition.workspace = true
license.workspace = true

[lib]
name = "game_core"
crate-type = ["cdylib", "rlib"]

[[bin]]
name = "apexrust"
path = "src/main.rs"

[dependencies]
egui.workspace = true
egui-wgpu.workspace = true
engine_ai = { path = "../engine_ai" }
engine_culling = { path = "../engine_culling" }
engine_physics = { path = "../engine_physics" }
engine_pursuit = { path = "../engine_pursuit" }
engine_render = { path = "../engine_render" }
engine_terrain = { path = "../engine_terrain" }
env_logger.workspace = true
game_career = { path = "../game_career" }
glam.workspace = true
log.workspace = true
pollster.workspace = true
rapier3d.workspace = true
wgpu.workspace = true
winit.workspace = true

[target.'cfg(target_os = "android")'.dependencies]
android_logger = "0.14"
winit = { version = "0.30", features = ["android-native-activity"] }
`,
  },
  {
    path: 'crates/game_core/src/android_entry.rs',
    crateGroup: 'game_core',
    lang: 'rust',
    summary:
      'Dedicated Android NativeActivity cdylib entry-point wiring android_logger and winit 0.30 AndroidApp into GameApp.',
    content: `use winit::event_loop::EventLoop;
use winit::platform::android::activity::AndroidApp;
use winit::platform::android::EventLoopBuilderExtAndroid;

use crate::GameApp;

/// Native cdylib entry invoked by Android NativeActivity via android-activity glue.
#[no_mangle]
fn android_main(android_app: AndroidApp) {
    android_logger::init_once(
        android_logger::Config::default()
            .with_max_level(log::LevelFilter::Info)
            .with_tag("ApexRust"),
    );

    log::info!(
        "Booting Syndicate Race (arm64-v8a / Vulkan / wgpu 24.0) — target Xiaomi Pad 7 144 Hz"
    );

    let event_loop = EventLoop::builder()
        .with_android_app(android_app)
        .build()
        .expect("Failed to initialize Android EventLoop");

    let mut app = GameApp::default();
    if let Err(err) = event_loop.run_app(&mut app) {
        log::error!("Android event loop exited with error: {err}");
    }
}
`,
  },
  {
    path: 'crates/game_core/src/lib.rs',
    crateGroup: 'game_core',
    lang: 'rust',
    summary:
      'Phase 6 unified game_core loop delegating Android startup to mod android_entry with zero duplicate android_main symbols (wgpu 24.0 aligned).',
    content: phase6GameCoreLib,
  },
  {
    path: 'android/settings.gradle.kts',
    crateGroup: 'ci_android',
    lang: 'gradle',
    summary: 'Root Gradle settings declaring the single :app Android packaging module.',
    content: `pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "ApexRustSyndicateRace"
include(":app")
`,
  },
  {
    path: 'android/build.gradle.kts',
    crateGroup: 'ci_android',
    lang: 'gradle',
    summary: 'Top-level Gradle plugin declaration pinned to Android Gradle Plugin 8.5.2.',
    content: `plugins {
    id("com.android.application") version "8.5.2" apply false
}
`,
  },
  {
    path: 'android/gradle.properties',
    crateGroup: 'ci_android',
    lang: 'gradle',
    summary: 'Gradle JVM memory and AndroidX flags tuned for headless GitHub Actions runners.',
    content: `org.gradle.jvmargs=-Xmx3072m -Dfile.encoding=UTF-8
android.useAndroidX=true
android.nonTransitiveRClass=true
`,
  },
  {
    path: 'android/app/build.gradle.kts',
    crateGroup: 'ci_android',
    lang: 'gradle',
    summary:
      'Android application module packaging arm64-v8a libgame_core.so with 16 KB page alignment and Vulkan API 34 target.',
    content: `plugins {
    id("com.android.application")
}

android {
    namespace = "com.apexrust.syndicaterace"
    compileSdk = 34
    ndkVersion = "26.3.11579264"

    defaultConfig {
        applicationId = "com.apexrust.syndicaterace"
        minSdk = 28
        targetSdk = 34
        versionCode = 1
        versionName = "0.6.0"

        ndk {
            abiFilters += listOf("arm64-v8a")
        }
    }

    buildTypes {
        debug {
            isMinifyEnabled = false
            applicationIdSuffix = ".debug"
        }
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    // Keep native .so uncompressed & aligned for Android 15+ 16 KB page-size support
    packaging {
        jniLibs {
            useLegacyPackaging = false
        }
    }

    sourceSets {
        getByName("main") {
            jniLibs.srcDirs("src/main/jniLibs")
        }
    }
}
`,
  },
  {
    path: 'android/app/src/main/AndroidManifest.xml',
    crateGroup: 'ci_android',
    lang: 'xml',
    summary:
      'Minimal AndroidManifest requiring Vulkan 1.1+, landscape lock, cutout full-bleed mode, and ApexNativeActivity loading libgame_core.so.',
    content: `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

    <!-- Require Vulkan 1.1+ hardware (Xiaomi Pad 7 / Snapdragon 7+ Gen 3 Adreno GPU) -->
    <uses-feature
        android:name="android.hardware.vulkan.version"
        android:version="0x401000"
        android:required="true" />
    <uses-feature
        android:name="android.hardware.vulkan.level"
        android:version="0"
        android:required="true" />

    <!-- Optional touchscreen / gamepad support -->
    <uses-feature
        android:name="android.hardware.touchscreen"
        android:required="false" />
    <uses-feature
        android:name="android.hardware.gamepad"
        android:required="false" />

    <application
        android:label="@string/app_name"
        android:hasCode="true"
        android:allowBackup="false"
        android:extractNativeLibs="false"
        android:hardwareAccelerated="true"
        android:theme="@style/ApexRustFullscreen">

        <activity
            android:name=".ApexNativeActivity"
            android:exported="true"
            android:launchMode="singleTask"
            android:screenOrientation="sensorLandscape"
            android:configChanges="orientation|screenSize|smallestScreenSize|screenLayout|keyboard|keyboardHidden|navigation|uiMode|density">

            <meta-data
                android:name="android.app.lib_name"
                android:value="game_core" />

            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
    </application>
</manifest>
`,
  },
  {
    path: 'android/app/src/main/java/com/apexrust/syndicaterace/ApexNativeActivity.java',
    crateGroup: 'ci_android',
    lang: 'java',
    summary:
      'Pure-Java NativeActivity subclass requesting 144 Hz preferred display mode and immersive sticky fullscreen on Xiaomi Pad 7 HyperOS.',
    content: `package com.apexrust.syndicaterace;

import android.app.NativeActivity;
import android.os.Build;
import android.os.Bundle;
import android.view.Display;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;

public class ApexNativeActivity extends NativeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Window window = getWindow();
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        requestHighRefreshRate(window);
        enableImmersiveFullscreen(window);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            enableImmersiveFullscreen(getWindow());
        }
    }

    private void requestHighRefreshRate(Window window) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            return;
        }
        Display display = getDisplay();
        if (display == null) {
            return;
        }
        Display.Mode current = display.getMode();
        Display.Mode best = current;
        for (Display.Mode mode : display.getSupportedModes()) {
            boolean sameResolution =
                mode.getPhysicalWidth() == current.getPhysicalWidth()
                && mode.getPhysicalHeight() == current.getPhysicalHeight();
            if (sameResolution && mode.getRefreshRate() > best.getRefreshRate()) {
                best = mode;
            }
        }
        WindowManager.LayoutParams params = window.getAttributes();
        params.preferredDisplayModeId = best.getModeId();
        params.preferredRefreshRate = best.getRefreshRate();
        window.setAttributes(params);
    }

    @SuppressWarnings("deprecation")
    private void enableImmersiveFullscreen(Window window) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowInsetsController controller = window.getInsetsController();
            if (controller != null) {
                controller.hide(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
                controller.setSystemBarsBehavior(
                    WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                );
            }
        } else {
            window.getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_FULLSCREEN
            );
        }
    }
}
`,
  },
  {
    path: 'android/app/src/main/res/values/strings.xml',
    crateGroup: 'ci_android',
    lang: 'xml',
    summary: 'Android application label string resource for Syndicate Race.',
    content: `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="app_name">Syndicate Race</string>
</resources>
`,
  },
  {
    path: 'android/app/src/main/res/values/styles.xml',
    crateGroup: 'ci_android',
    lang: 'xml',
    summary: 'Fullscreen dark slate theme with shortEdges display cutout support for Xiaomi Pad 7.',
    content: `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="ApexRustFullscreen" parent="@android:style/Theme.NoTitleBar.Fullscreen">
        <item name="android:windowBackground">#0b0f14</item>
        <item name="android:windowLayoutInDisplayCutoutMode">shortEdges</item>
        <item name="android:navigationBarColor">#0b0f14</item>
        <item name="android:statusBarColor">#0b0f14</item>
    </style>
</resources>
`,
  },
];
