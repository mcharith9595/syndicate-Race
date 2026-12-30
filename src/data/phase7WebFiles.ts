import type { BlueprintFile } from './phase1Files';
import { PHASE6_FILES } from './phase6Files';

// Derive game_core/src/lib.rs directly from Phase 6 so desktop, Android, and
// wasm32/WebGPU share one single-source implementation with zero drift.
const baseLib =
  PHASE6_FILES.find((f) => f.path === 'crates/game_core/src/lib.rs')?.content ?? '';

const webAwareLib = baseLib
  // Swap std::time::Instant for web_time::Instant on wasm32 (std::time panics in browsers)
  .replace(
    'use std::time::Instant;',
    `#[cfg(not(target_arch = "wasm32"))]
use std::time::Instant;
#[cfg(target_arch = "wasm32")]
use web_time::Instant;
#[cfg(target_arch = "wasm32")]
use std::cell::RefCell;
#[cfg(target_arch = "wasm32")]
use std::rc::Rc;`,
  )
  // Expose dedicated wasm32 canvas entry module alongside android_entry
  .replace(
    '#[cfg(target_os = "android")]\nmod android_entry;',
    `#[cfg(target_os = "android")]
mod android_entry;
#[cfg(target_arch = "wasm32")]
pub mod web_entry;`,
  )
  // Hold async WebGPU/WebGL2 initialization handle on wasm32 without blocking the browser thread
  .replace(
    '    swapchain: Option<VulkanSwapchain<\'static>>,\n    gpu: Option<Phase5Gpu>,',
    `    swapchain: Option<VulkanSwapchain<'static>>,
    gpu: Option<Phase5Gpu>,
    #[cfg(target_arch = "wasm32")]
    pending_web_init: Option<Rc<RefCell<Option<(VulkanSwapchain<'static>, Phase5Gpu)>>>>,`,
  )
  .replace(
    '            swapchain: None,\n            gpu: None,',
    `            swapchain: None,
            gpu: None,
            #[cfg(target_arch = "wasm32")]
            pending_web_init: None,`,
  )
  // Poll completed async wasm32 surface creation before stepping each frame
  .replace(
    '    fn step_frame(&mut self) {',
    `    fn step_frame(&mut self) {
        #[cfg(target_arch = "wasm32")]
        if self.gpu.is_none() {
            if let Some(slot) = &self.pending_web_init {
                if let Some((sc, gpu)) = slot.borrow_mut().take() {
                    self.swapchain = Some(sc);
                    self.gpu = Some(gpu);
                    self.pending_web_init = None;
                }
            }
        }`,
  )
  // Non-blocking async surface creation on wasm32; native/Android keeps pollster::block_on
  .replace(
    `                let win = Arc::new(win);
                let sc = pollster::block_on(VulkanSwapchain::new(win.clone(), sz.width, sz.height));
                let gpu = Phase5Gpu::new(&sc, self.weather_preset);
                self.window = Some(win);
                self.swapchain = Some(sc);
                self.gpu = Some(gpu);`,
    `                let win = Arc::new(win);
                #[cfg(not(target_arch = "wasm32"))]
                {
                    let sc = pollster::block_on(VulkanSwapchain::new(win.clone(), sz.width, sz.height));
                    let gpu = Phase5Gpu::new(&sc, self.weather_preset);
                    self.window = Some(win);
                    self.swapchain = Some(sc);
                    self.gpu = Some(gpu);
                }
                #[cfg(target_arch = "wasm32")]
                {
                    use winit::platform::web::WindowExtWebSys;
                    if let Some(canvas) = win.canvas() {
                        if let Some(doc) = web_sys::window().and_then(|w| w.document()) {
                            if let Some(host) = doc.get_element_by_id("apexrust-canvas-host") {
                                let _ = host.append_child(&canvas);
                            }
                        }
                    }
                    let slot = Rc::new(RefCell::new(None));
                    let slot_clone = Rc::clone(&slot);
                    let win_clone = win.clone();
                    let preset = self.weather_preset;
                    let w = sz.width.max(1);
                    let h = sz.height.max(1);
                    self.pending_web_init = Some(slot);
                    self.window = Some(win);
                    wasm_bindgen_futures::spawn_local(async move {
                        let sc = VulkanSwapchain::new(win_clone, w, h).await;
                        let gpu = Phase5Gpu::new(&sc, preset);
                        *slot_clone.borrow_mut() = Some((sc, gpu));
                    });
                }`,
  );

export const PHASE7_WEB_FILES: BlueprintFile[] = [
  {
    path: 'Cargo.toml',
    crateGroup: 'Workspace',
    lang: 'toml',
    summary:
      'Root workspace updated for multi-target wgpu 24.0 (Vulkan on native/Android, WebGPU+WebGL2 on wasm32) and browser release profile.',
    content: `[workspace]
resolver = "2"
members = [
    "crates/engine_render",
    "crates/engine_culling",
    "crates/engine_physics",
    "crates/engine_terrain",
    "crates/engine_ai",
    "crates/engine_pursuit",
    "crates/game_career",
    "crates/game_core",
]

[workspace.package]
version = "0.1.0"
edition = "2021"
license = "MIT OR Apache-2.0"

[workspace.dependencies]
glam = { version = "0.29", features = ["bytemuck", "serde"] }
bytemuck = { version = "1.21", features = ["derive"] }
serde = { version = "1.0", features = ["derive"] }
ron = "0.8"
rapier3d = "0.23"
wgpu = { version = "24.0", default-features = false, features = ["wgsl"] }
winit = "0.30"
egui = "0.31"
egui-wgpu = "0.31"
pollster = "0.4"
thiserror = "2.0"
log = "0.4"
env_logger = "0.11"

# Xiaomi Pad 7 (Snapdragon 7+ Gen 3 / Adreno GPU / HyperOS)
[profile.release-android]
inherits = "release"
opt-level = 3
lto = "thin"
codegen-units = 1
panic = "abort"
strip = "symbols"

# Browser preview (wasm32-unknown-unknown / WebGPU + WebGL2 fallback)
[profile.release-web]
inherits = "release"
opt-level = "s"
lto = "thin"

[profile.dev.package.rapier3d]
opt-level = 2

[profile.dev.package.glam]
opt-level = 3

[profile.dev.package.wgpu-core]
opt-level = 2
`,
  },
  {
    path: 'crates/engine_render/Cargo.toml',
    crateGroup: 'engine_render',
    lang: 'toml',
    summary:
      'Renderer manifest enabling wgpu 24.0 Vulkan on native/Android and WebGPU + WebGL2 backends on wasm32.',
    content: `[package]
name = "engine_render"
version.workspace = true
edition.workspace = true
license.workspace = true

[dependencies]
bytemuck.workspace = true
glam.workspace = true
log.workspace = true
pollster.workspace = true
serde.workspace = true
thiserror.workspace = true
winit.workspace = true

[target.'cfg(not(target_arch = "wasm32"))'.dependencies]
wgpu = { workspace = true, features = ["vulkan"] }

[target.'cfg(target_arch = "wasm32")'.dependencies]
wgpu = { workspace = true, features = ["webgpu", "webgl"] }
`,
  },
  {
    path: 'crates/engine_render/src/swapchain.rs',
    crateGroup: 'engine_render',
    lang: 'rust',
    summary:
      'Cross-platform wgpu 24.0 swapchain: Backends::VULKAN on desktop/Android and Backends::BROWSER_WEBGPU | Backends::GL on wasm32.',
    content: `use std::sync::Arc;
use wgpu::{
    rwh, Backends, Device, DeviceDescriptor, Instance, InstanceDescriptor, Limits, PresentMode,
    Queue, Surface, SurfaceConfiguration, TextureUsages,
};

pub struct VulkanSwapchain<'a> {
    pub surface: Surface<'a>,
    pub device: Device,
    pub queue: Queue,
    pub config: SurfaceConfiguration,
}

impl<'a> VulkanSwapchain<'a> {
    #[cfg(not(target_arch = "wasm32"))]
    pub async fn new<W>(window: Arc<W>, width: u32, height: u32) -> Self
    where
        W: rwh::HasWindowHandle + rwh::HasDisplayHandle + Send + Sync + 'a,
    {
        Self::init_internal(window, width, height, Backends::VULKAN).await
    }

    #[cfg(target_arch = "wasm32")]
    pub async fn new<W>(window: Arc<W>, width: u32, height: u32) -> Self
    where
        W: rwh::HasWindowHandle + rwh::HasDisplayHandle + 'a,
    {
        Self::init_internal(window, width, height, Backends::BROWSER_WEBGPU | Backends::GL).await
    }

    async fn init_internal<W>(window: Arc<W>, width: u32, height: u32, backends: Backends) -> Self
    where
        W: rwh::HasWindowHandle + rwh::HasDisplayHandle + 'a,
    {
        let instance = Instance::new(&InstanceDescriptor {
            backends,
            ..Default::default()
        });

        let surface = instance
            .create_surface(window)
            .expect("Failed to create wgpu surface");

        let adapter = instance
            .request_adapter(&wgpu::RequestAdapterOptions {
                power_preference: wgpu::PowerPreference::HighPerformance,
                compatible_surface: Some(&surface),
                force_fallback_adapter: false,
            })
            .await
            .expect("No compatible GPU adapter found (Vulkan / WebGPU / WebGL2)");

        let limits = Limits::downlevel_webgl2_defaults().using_resolution(adapter.limits());

        let (device, queue) = adapter
            .request_device(
                &DeviceDescriptor {
                    label: Some("ApexRust GPU Device"),
                    required_features: wgpu::Features::empty(),
                    required_limits: limits,
                    memory_hints: wgpu::MemoryHints::Performance,
                },
                None,
            )
            .await
            .expect("Failed to create wgpu device");

        let caps = surface.get_capabilities(&adapter);
        let format = caps
            .formats
            .iter()
            .copied()
            .find(|f| f.is_srgb())
            .unwrap_or(caps.formats[0]);

        let config = SurfaceConfiguration {
            usage: TextureUsages::RENDER_ATTACHMENT | TextureUsages::COPY_DST,
            format,
            width: width.max(1),
            height: height.max(1),
            present_mode: PresentMode::AutoVsync,
            alpha_mode: caps.alpha_modes[0],
            view_formats: vec![],
            desired_maximum_frame_latency: 2,
        };

        surface.configure(&device, &config);

        Self {
            surface,
            device,
            queue,
            config,
        }
    }

    pub fn resize(&mut self, width: u32, height: u32) {
        if width > 0 && height > 0 {
            self.config.width = width;
            self.config.height = height;
            self.surface.configure(&self.device, &self.config);
        }
    }

    pub fn begin_frame(&self) -> Result<(wgpu::SurfaceTexture, wgpu::TextureView), wgpu::SurfaceError> {
        let frame = self.surface.get_current_texture()?;
        let view = frame.texture.create_view(&wgpu::TextureViewDescriptor::default());
        Ok((frame, view))
    }
}
`,
  },
  {
    path: 'crates/game_core/Cargo.toml',
    crateGroup: 'game_core',
    lang: 'toml',
    summary:
      'Unified game_core manifest supporting desktop binary, Android cdylib (Pad 7 Vulkan), and wasm32 browser preview (WebGPU/WebGL2 + wasm-bindgen).',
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
game_career = { path = "../game_career" }
glam.workspace = true
log.workspace = true
pollster.workspace = true
winit.workspace = true

[target.'cfg(not(target_arch = "wasm32"))'.dependencies]
env_logger.workspace = true
rapier3d = { workspace = true, features = ["simd-stable"] }
wgpu = { workspace = true, features = ["vulkan"] }

[target.'cfg(target_os = "android")'.dependencies]
android_logger = "0.14"
winit = { version = "0.30", features = ["android-native-activity"] }

[target.'cfg(target_arch = "wasm32")'.dependencies]
console_error_panic_hook = "0.1"
console_log = "1.0"
rapier3d.workspace = true
wasm-bindgen = "0.2"
wasm-bindgen-futures = "0.4"
web-sys = { version = "0.3", features = ["Document", "Element", "HtmlCanvasElement", "Window"] }
web-time = "1.1"
wgpu = { workspace = true, features = ["webgpu", "webgl"] }
`,
  },
  {
    path: 'crates/game_core/src/web_entry.rs',
    crateGroup: 'web_wasm',
    lang: 'rust',
    summary:
      'wasm32-unknown-unknown browser entry mounting winit + wgpu + egui onto the HTML <canvas id="apexrust-canvas"> using wasm-bindgen and web-sys.',
    content: `use wasm_bindgen::prelude::*;
use wasm_bindgen::JsCast;
use web_sys::HtmlCanvasElement;
use winit::event_loop::EventLoop;
use winit::platform::web::{EventLoopExtWebSys, WindowAttributesExtWebSys};
use winit::window::Window;

use crate::GameApp;

/// Browser entrypoint called once by main() on wasm32-unknown-unknown (Trunk).
#[wasm_bindgen]
pub fn run_web() {
    console_error_panic_hook::set_once();
    let _ = console_log::init_with_level(log::Level::Info);

    log::info!("Booting Syndicate Race Web Preview (WebGPU / WebGL2 fallback)");

    let event_loop = EventLoop::new().expect("Failed to create web EventLoop");

    // Pre-attach to <canvas id="apexrust-canvas"> when present in index.html
    let canvas: Option<HtmlCanvasElement> = web_sys::window()
        .and_then(|w| w.document())
        .and_then(|d| d.get_element_by_id("apexrust-canvas"))
        .and_then(|el| el.dyn_into::<HtmlCanvasElement>().ok());

    if let Some(c) = &canvas {
        let _ = c.set_attribute("tabindex", "0");
    }

    let mut attrs = Window::default_attributes().with_title("Syndicate Race — WebGPU Preview");
    if let Some(c) = canvas {
        attrs = attrs.with_canvas(Some(c));
    }

    // Store attributes via spawn_app so winit runs inside requestAnimationFrame
    let app = WebAppShell {
        inner: GameApp::default(),
        initial_attrs: Some(attrs),
    };
    event_loop.spawn_app(app);
}

struct WebAppShell {
    inner: GameApp,
    initial_attrs: Option<winit::window::WindowAttributes>,
}

impl winit::application::ApplicationHandler for WebAppShell {
    fn resumed(&mut self, event_loop: &winit::event_loop::ActiveEventLoop) {
        if self.inner.window.is_none() {
            if let Some(attrs) = self.initial_attrs.take() {
                if let Ok(win) = event_loop.create_window(attrs) {
                    let sz = win.inner_size();
                    let win = std::sync::Arc::new(win);
                    let slot = std::rc::Rc::new(std::cell::RefCell::new(None));
                    let slot_clone = std::rc::Rc::clone(&slot);
                    let win_clone = win.clone();
                    let preset = self.inner.weather_preset;
                    self.inner.pending_web_init = Some(slot);
                    win.request_redraw();
                    self.inner.window = Some(win);
                    wasm_bindgen_futures::spawn_local(async move {
                        let sc = engine_render::VulkanSwapchain::new(
                            win_clone,
                            sz.width.max(1),
                            sz.height.max(1),
                        )
                        .await;
                        let gpu = crate::Phase5Gpu::new(&sc, preset);
                        *slot_clone.borrow_mut() = Some((sc, gpu));
                    });
                    return;
                }
            }
        }
        self.inner.resumed(event_loop);
    }

    fn about_to_wait(&mut self, _event_loop: &winit::event_loop::ActiveEventLoop) {
        if let Some(win) = &self.inner.window {
            win.request_redraw();
        }
    }

    fn window_event(
        &mut self,
        event_loop: &winit::event_loop::ActiveEventLoop,
        id: winit::window::WindowId,
        event: winit::event::WindowEvent,
    ) {
        self.inner.window_event(event_loop, id, event);
    }
}
`,
  },
  {
    path: 'crates/game_core/src/main.rs',
    crateGroup: 'game_core',
    lang: 'rust',
    summary: 'Dual-target binary entry dispatching desktop Vulkan or browser WebGPU/WebGL2.',
    content: `#[cfg(not(target_arch = "wasm32"))]
fn main() {
    game_core::run_desktop();
}

#[cfg(target_arch = "wasm32")]
fn main() {
    game_core::web_entry::run_web();
}
`,
  },
  {
    path: 'crates/game_core/src/lib.rs',
    crateGroup: 'game_core',
    lang: 'rust',
    summary:
      'Unified desktop + Android + wasm32/WebGPU game loop using web_time::Instant and non-blocking async surface init on browsers (wgpu 24.0 aligned).',
    content: webAwareLib
      // Ensure Phase5Gpu, window, weather_preset, and pending_web_init are pub(crate) for web_entry
      .replace('struct Phase5Gpu {', 'pub(crate) struct Phase5Gpu {')
      .replace('    fn new(sc: &VulkanSwapchain<\'_>, preset: WeatherPreset) -> Self {', '    pub(crate) fn new(sc: &VulkanSwapchain<\'_>, preset: WeatherPreset) -> Self {')
      .replace('    window: Option<Arc<Window>>,', '    pub(crate) window: Option<Arc<Window>>,')
      .replace('    weather_preset: WeatherPreset,', '    pub(crate) weather_preset: WeatherPreset,')
      .replace('    pending_web_init: Option<Rc<RefCell<Option<(VulkanSwapchain<\'static>, Phase5Gpu)>>>>,', '    pub(crate) pending_web_init: Option<Rc<RefCell<Option<(VulkanSwapchain<\'static>, Phase5Gpu)>>>>,'),
  },
  {
    path: 'index.html',
    crateGroup: 'web_wasm',
    lang: 'html',
    summary: 'Trunk HTML shell mounting the playable ApexRust WebGPU/WebGL2 canvas preview.',
    content: `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Syndicate Race — ApexRust WebGPU Preview</title>
    <link
      data-trunk
      rel="rust"
      href="crates/game_core/Cargo.toml"
      data-bin="apexrust"
      data-wasm-opt="0"
    />
    <style>
      html, body {
        margin: 0;
        padding: 0;
        width: 100%;
        height: 100%;
        overflow: hidden;
        background: #0b0f14;
        color: #e6edf3;
        font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
      }
      #apexrust-canvas-host {
        position: fixed;
        inset: 0;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      #apexrust-canvas {
        width: 100%;
        height: 100%;
        display: block;
        outline: none;
      }
      .hud-hint {
        position: fixed;
        left: 14px;
        bottom: 12px;
        font-size: 11px;
        letter-spacing: 0.02em;
        color: #93a0b0;
        pointer-events: none;
        background: rgba(11, 15, 20, 0.72);
        padding: 6px 10px;
        border: 1px solid #1f2937;
        border-radius: 6px;
      }
    </style>
  </head>
  <body>
    <div id="apexrust-canvas-host">
      <canvas id="apexrust-canvas"></canvas>
    </div>
    <div class="hud-hint">
      Syndicate Race · WebGPU / WebGL2 Preview · WASD Drive · Space Drift · Tab Career · F1 Weather · F3 Heat
    </div>
  </body>
</html>
`,
  },
  {
    path: 'Trunk.toml',
    crateGroup: 'web_wasm',
    lang: 'toml',
    summary: 'Trunk build configuration targeting index.html and outputting static assets to dist/.',
    content: `[build]
target = "index.html"
dist = "dist"
public_url = "/"

[serve]
addresses = ["127.0.0.1"]
port = 8080
`,
  },
  {
    path: '.github/workflows/apexrust_ci.yml',
    crateGroup: 'ci_android',
    lang: 'yaml',
    summary:
      'Automated GitHub Actions CI running desktop-check, Xiaomi Pad 7 arm64-v8a APK build, and web-wasm-preview deployment to GitHub Pages.',
    content: `name: ApexRust CI, Pad 7 APK & WebGPU Preview

on:
  push:
    branches: [ main ]
  pull_request:
    branches: [ main ]
  workflow_dispatch:

permissions:
  contents: read
  pages: write
  id-token: write

concurrency:
  group: pages
  cancel-in-progress: false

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

  web-wasm-preview:
    name: Build & Deploy WebGPU Preview (GitHub Pages)
    runs-on: ubuntu-latest
    needs: desktop-check
    if: github.ref == 'refs/heads/main' && github.event_name != 'pull_request'
    environment:
      name: github-pages
      url: \${{ steps.deployment.outputs.page_url }}
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Install Rust stable + wasm32-unknown-unknown target
        uses: dtolnay/rust-toolchain@master
        with:
          toolchain: \${{ env.RUST_TOOLCHAIN }}
          targets: wasm32-unknown-unknown

      - name: Cache Cargo dependencies
        uses: Swatinem/rust-cache@v2
        with:
          key: wasm32-webgpu

      - name: Install Trunk
        uses: taiki-e/install-action@v2
        with:
          tool: trunk

      - name: Build browser WebGPU/WebGL2 bundle
        run: |
          trunk build --release --public-url "/\${{ github.event.repository.name }}/"

      - name: Configure GitHub Pages
        uses: actions/configure-pages@v5

      - name: Upload Pages artifact
        uses: actions/upload-pages-artifact@v3
        with:
          path: dist

      - name: Deploy to GitHub Pages
        id: deployment
        uses: actions/deploy-pages@v4
`,
  },
];
