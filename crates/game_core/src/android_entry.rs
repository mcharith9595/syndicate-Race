use winit::event_loop::EventLoop;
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
